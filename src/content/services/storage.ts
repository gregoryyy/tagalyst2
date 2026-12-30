/// <reference path="../../shared/storage.ts" />
/// <reference path="../../shared/records.ts" />
/// <reference path="../../sites/current.ts" />
/// <reference path="../utils.ts" />
/// <reference path="../../types/domain.d.ts" />
/// <reference path="../../types/globals.d.ts" />
/// <reference path="./thread-index.ts" />
/// <reference path="./jump.ts" />

type MessageValue = MarkValue;

/**
 * Reads chats from storage and sends changes to the service worker, which is the only writer.
 */
class StorageService {
    /** What a value was when it was read, to tell later what the user has changed in it. */
    private readonly snapshots = new WeakMap<MessageValue, MessageValue>();

    constructor(private readonly toMarkdown: (adapter: MessageAdapter) => string = adapter => adapter.getText()) { }

    /** Waits until records of older versions are converted. */
    async ready(): Promise<void> {
        await this.send({ type: 'storage.ready' });
    }

    async readConfig(): Promise<Partial<TagalystConfig> | undefined> {
        return (await tagalystStorage.read([TAGALYST_CONFIG_STORAGE_KEY]))[TAGALYST_CONFIG_STORAGE_KEY];
    }

    async writeConfig(config: TagalystConfig): Promise<void> {
        await tagalystStorage.write({ [TAGALYST_CONFIG_STORAGE_KEY]: config });
    }

    async readChat(threadKey: string): Promise<ChatRecord | null> {
        return (await tagalystStorage.read([threadKey]))[threadKey] || null;
    }

    /** What the user attached to a message; empty if nothing. */
    async readMessage(threadKey: string, adapter: MessageAdapter): Promise<MessageValue> {
        return this.valueOf(await this.readChat(threadKey), adapter);
    }

    valueOf(chat: ChatRecord | null, adapter: MessageAdapter): MessageValue {
        const { starred, tags, note, highlights } = Records.findMark(chat, adapter.key)?.[1] || {};
        const copy = () => JSON.parse(JSON.stringify({ starred, tags, note, highlights })) as MessageValue;
        const value = copy();
        this.snapshots.set(value, copy());
        return value;
    }

    /**
     * Saves what differs between `value` and what it was when `readMessage` returned it, so that
     * changes made elsewhere in the meantime stay.
     */
    async writeMessage(threadKey: string, adapter: MessageAdapter, value: MessageValue, before = this.snapshots.get(value) || {}) {
        const change = Records.diff(before, value, Records.MARK_FIELDS);
        if (!change) return;
        await this.sendByUser({ type: 'mark.update', chat: this.chatRef(threadKey), message: this.describe(adapter), change });
        this.snapshots.set(value, JSON.parse(JSON.stringify(value)));
    }

    async updateChat(threadKey: string, change: ValueChange): Promise<ChatRecord> {
        const command = { type: 'chat.update', chat: this.chatRef(threadKey), change };
        return (Records.isByUser(change) ? this.sendByUser(command) : this.send(command)) as Promise<ChatRecord>;
    }

    /** The message to go to, if the library has opened this page for one. */
    async takeJump(threadKey: string): Promise<JumpTarget | null> {
        return await this.send({ type: 'jump.take', chatId: this.chatRef(threadKey).chatId }) as JumpTarget | null;
    }

    /** What the library wants to have asked in this tab. It stays until `questionDone`: a login may come between. */
    async pendingQuestion(): Promise<string | null> {
        return await this.send({ type: 'ask.get' }) as string | null;
    }

    async questionDone() {
        await this.send({ type: 'ask.done' });
    }

    /** What this tab has to do while the library reads the user's chats; null in all other tabs. */
    async readingTask(): Promise<{ list: true } | { chatId: string; pauseMs: number } | null> {
        return await this.send({ type: 'read.task' }) as { list: true } | { chatId: string; pauseMs: number } | null;
    }

    async readingAlive() { await this.send({ type: 'read.alive' }); }
    async readingListed(chats: ListedChat[], last: boolean) { await this.send({ type: 'read.listed', chats, last }); }
    async readingFinished(result: { chatId: string; complete: boolean }) { await this.send({ type: 'read.finished', result }); }
    async readingFailed(chatId: string) { await this.send({ type: 'read.failed', chatId }); }
    async readingProceed() { await this.send({ type: 'read.proceed' }); }

    /** What the library has of this chat. */
    async readTexts(threadKey: string): Promise<TextRecord[]> {
        return (await this.send({ type: 'chat.known', chat: this.chatRef(threadKey) }) as TextRecord[] | null) || [];
    }

    /** `complete`: with these, all of the chat is saved. */
    async saveTexts(threadKey: string, messages: MessageFacts[], complete = false) {
        await this.send({ type: 'chat.texts', chat: this.chatRef(threadKey), messages, ...(complete ? { complete } : {}) });
    }

    /**
     * Finds marks whose message has another name than when it was marked. Only call when the whole
     * chat is known: otherwise the marked message may just not be loaded.
     */
    async relocate(threadKey: string, chat: ChatRecord | null, items: IndexedMessage[]) {
        const present = new Set(items.map(item => item.key));
        const lost = Object.entries(chat?.marks || {}).filter(([, mark]) => !mark.keys.some(key => present.has(key)));
        if (!lost.length) return;
        const free = items.map((item, ordinal) => ({ item, ordinal })).filter(({ item }) => !Records.findMark(chat, item.key));
        for (const [id, mark] of lost) {
            const at = StorageService.matchText(mark, free);
            if (at < 0) continue;
            const [{ item }] = free.splice(at, 1);
            await this.send({ type: 'mark.locate', chat: this.chatRef(threadKey), mark: id, key: item.key });
        }
    }

    /** Index of the message that must be the marked one, or -1. Similar is not enough. */
    private static matchText(mark: Mark, messages: { item: IndexedMessage; ordinal: number }[]) {
        const sameRole = messages.map((message, i) => ({ ...message, i, text: message.item.adapter.getText() }))
            .filter(({ item }) => item.role === mark.role);
        const equal = sameRole.filter(({ text, ordinal }) => !!mark.hash && Utils.hashString(text) === mark.hash
            // "Yes" is often said twice; only its place tells which one it was.
            && (ordinal === mark.ordinal || text.length >= 40));
        if (equal.length) {
            const distance = ({ ordinal }: { ordinal: number }) => Math.abs(ordinal - (mark.ordinal ?? ordinal));
            equal.sort((a, b) => distance(a) - distance(b));
            return equal.length === 1 || distance(equal[0]) < distance(equal[1]) ? equal[0].i : -1;
        }
        // An answer that was marked while it was still being written.
        if (mark.role !== 'assistant' || (mark.prefix?.length || 0) < 40) return -1;
        const grown = sameRole.filter(({ text }) => text.startsWith(mark.prefix!));
        return grown.length === 1 ? grown[0].i : -1;
    }

    describe(adapter: MessageAdapter, place: { ordinal?: number; prev?: string | null; start?: boolean; writtenAt?: number; text?: string; height?: number; width?: number } = {}): MessageFacts {
        const plain = adapter.getText();
        return {
            key: adapter.key,
            lasting: sitePage.hasLastingId(adapter.element, adapter.key),
            role: adapter.role,
            hash: Utils.hashString(plain),
            prefix: plain.slice(0, 120),
            text: this.toMarkdown(adapter),
            ...place,
        };
    }

    private chatRef(threadKey: string) {
        const chatId = threadKey.slice(sitePage.threadKey('').length);
        const project = sitePage.chatId() === chatId ? sitePage.projectId() : null;
        return { chatId, path: sitePage.site.chatPath(chatId), projectId: project || undefined };
    }

    /** The user did this and expects it to last: say so if it didn't. */
    private async sendByUser(command: object) {
        try {
            return await this.send(command);
        } catch (err) {
            Utils.notify(/context invalidated/i.test(String(err))
                ? 'Not saved: Tagalyst was updated. Reload this page and try again.'
                : `Not saved: ${(err as Error)?.message || err}`);
            throw err;
        }
    }

    private async send(command: object): Promise<unknown> {
        for (let attempt = 0; ; attempt++) {
            let answer: any;
            try {
                answer = await chrome.runtime!.sendMessage!(command);
                if (!answer) throw new Error('the extension did not answer');
            } catch (err) {
                // The browser may stop the worker at any time. Commands can be repeated without harm.
                if (attempt >= 2 || /context invalidated/i.test(String(err))) throw err;
                await Utils.sleep(200 * (attempt + 1));
                continue;
            }
            if (!answer.ok) throw new Error(answer.error);
            return answer.value;
        }
    }
} // StorageService

(globalThis as any).StorageService = StorageService;
