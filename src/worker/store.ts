/// <reference path="../shared/records.ts" />
/// <reference path="../shared/snippets.ts" />
/// <reference path="./text-store.ts" />

/** From a page: the chat's id there. From the library: the key of its record. */
type ChatRef = { chatId?: string; path?: string; projectId?: string; key?: string };
type ChatPlace = { key: string; site: string; chatId: string; url?: string; projectId?: string; mustExist?: boolean };

type StoreCommand =
    | { type: 'storage.ready' }
    | { type: 'mark.update'; chat: ChatRef; message: MessageFacts | { key: string }; change: ValueChange }
    | { type: 'mark.locate'; chat: ChatRef; mark: string; key: string }
    | { type: 'chat.update'; chat: ChatRef; change: ValueChange }
    | { type: 'chat.texts'; chat: ChatRef; messages: MessageFacts[]; /** With these, all of the chat is saved. */ complete?: boolean }
    | { type: 'chat.list'; chats: ListedChat[] }
    /** `order`: all chats of the list, the last used first. `changed`: those that have gone on. */
    | { type: 'chat.order'; site: string; order: string[]; changed: string[] }
    | { type: 'chat.known'; chat: ChatRef }
    | { type: 'storage.import'; data: unknown; replace: boolean }
    | { type: 'texts.import'; texts: TextRecord[]; replace: boolean }
    | { type: 'doc.update'; label: string; value: { title?: string; order?: string[] } }
    | { type: 'storage.clear' }
    | { type: 'texts.clear' };

/** Where a command comes from: a page of the extension, or a tab with a known site. */
type CommandSource = { own: true } | { own: false; site: string; origin: string };

/**
 * The only writer of chats, marks and texts. Commands run one after the other, so tabs and
 * library can't overwrite each other's changes. Every command can be repeated without harm.
 */
class TagalystStore {
    private queue: Promise<unknown> = Promise.resolve();

    constructor(private readonly texts: Pick<TextStore, 'save' | 'merge' | 'get' | 'ofChat' | 'clear'>, private readonly now = () => Date.now(),
        /** Deletes what was made of the texts. */
        private readonly forget: () => Promise<void> = async () => undefined,
        /** Says which chats have other texts now; null for all. */
        private readonly tell: (chats: string[] | null) => Promise<void> = async () => undefined) { }

    handle(command: StoreCommand, source: CommandSource): Promise<unknown> {
        const task = this.queue.then(async () => {
            // Never write next to records of an older version that could not be converted.
            await this.convert();
            return this.run(command, source);
        });
        this.queue = task.catch(() => undefined);
        return task;
    }

    /** Snippets are made from the stored texts. Call when the setting has changed. */
    refreshSnippets(): Promise<unknown> {
        const task = this.queue.then(async () => {
            const config = await this.config();
            const changed: Record<string, ChatRecord> = {};
            for (const [key, record] of Object.entries(await tagalystStorage.readAll())) {
                if (!key.startsWith(Records.PREFIX)) continue;
                for (const mark of Object.values((record as ChatRecord).marks)) {
                    if (mark.snippet?.by === snippetMethod(config)) continue;
                    const found = (await Promise.all(mark.keys.map(name => this.texts.get(key, name)))).find(Boolean);
                    if (found && await this.setSnippet(mark, found.text, config)) changed[key] = record;
                }
            }
            await tagalystStorage.write(changed);
        });
        this.queue = task.catch(() => undefined);
        return task;
    }

    private async run(command: StoreCommand, source: CommandSource): Promise<unknown> {
        switch (command.type) {
            case 'storage.ready': return null;
            case 'mark.update': return this.updateMark(this.locate(command.chat, source), command.message, command.change);
            case 'mark.locate': return this.locateMark(this.locate(command.chat, source), command.mark, command.key);
            case 'chat.update': return this.updateChat(this.locate(command.chat, source), command.change);
            case 'chat.known': return this.texts.ofChat(this.locate(command.chat, source).key);
            case 'chat.texts': return this.saveTexts(this.locate(command.chat, source), command.messages, command.complete === true);
            case 'chat.list': return this.listChats(command.chats, source);
        }
        if (!source.own) throw new Error(`${(command as any).type} is not allowed here`);
        switch (command.type) {
            case 'storage.import': return this.importChats(command.data, command.replace);
            case 'texts.import': return this.importTexts(command.texts, command.replace);
            case 'chat.order': return this.saveOrder(command.site, command.order, command.changed);
            case 'doc.update': return this.updateDocument(command.label, command.value);
            case 'storage.clear':
                await this.clearTexts();
                return tagalystStorage.replace({ [Records.SCHEMA_KEY]: Records.SCHEMA });
            case 'texts.clear':
                await this.clearTexts();
                return this.forgetReading();
            default: throw new Error('Unknown command');
        }
    }

    private async clearTexts() {
        await this.texts.clear();
        await this.forget();
        await this.tell(null);
    }

    /** Without their texts, chats have to be read again. */
    private async forgetReading() {
        const read = Object.entries<ChatRecord>(await tagalystStorage.readAll()).filter(([key, record]) => key.startsWith(Records.PREFIX) && record.readAt);
        await tagalystStorage.write(Object.fromEntries(read.map(([key, { readAt, changedAt, ...record }]) => [key, record])));
        return null;
    }

    private async config(): Promise<TagalystConfig> {
        const stored = (await tagalystStorage.read([TAGALYST_CONFIG_STORAGE_KEY]))[TAGALYST_CONFIG_STORAGE_KEY];
        return { ...TAGALYST_DEFAULT_CONFIG, ...(stored || {}) };
    }

    /** The old keys stay for one version, so that going back to the previous one is possible. */
    private async convert() {
        const version = (await tagalystStorage.read([Records.SCHEMA_KEY]))[Records.SCHEMA_KEY];
        if (version >= Records.SCHEMA) return;
        const all = await tagalystStorage.readAll();
        const chats = Records.convert(all);
        Object.keys(chats).forEach(key => { chats[key] = Records.mergeChats(all[key], chats[key]); });
        await tagalystStorage.write({ ...chats, [Records.SCHEMA_KEY]: Records.SCHEMA });
    }

    private locate(chat: ChatRef, source: CommandSource): ChatPlace {
        if (source.own === true) {
            const [, site, chatId] = String(chat?.key).match(/^chat:([^:]+):(.+)$/) || [];
            if (!site) throw new Error('Unknown chat');
            return { key: chat.key!, site, chatId, mustExist: true };
        }
        if (!chat?.chatId || typeof chat.chatId !== 'string') throw new Error('Chat id is missing');
        const { site, origin } = source;
        let url: string | undefined;
        if (chat.path) {
            const target = new URL(chat.path, origin);
            if (target.origin === origin) url = target.href;
        }
        return { key: Records.keyOf({ site, chatId: chat.chatId }), site, chatId: chat.chatId, url,
            projectId: typeof chat.projectId === 'string' ? chat.projectId : undefined };
    }

    /** Reads a chat, lets `change` work on it, and saves it if it is different. */
    private async edit(chat: ChatPlace, change: (record: ChatRecord) => unknown) {
        const stored = (await tagalystStorage.read([chat.key]))[chat.key];
        const record: ChatRecord = stored || { site: chat.site, chatId: chat.chatId, marks: {} };
        if (!stored && chat.mustExist) throw new Error('This chat is not stored any more');
        const before = JSON.stringify(stored);
        if (chat.url) record.url = chat.url;
        if (chat.projectId) record.projectId = chat.projectId;
        await change(record);
        if (JSON.stringify(record) !== before) await tagalystStorage.write({ [chat.key]: record });
        return record;
    }

    private updateMark(chat: ChatPlace, message: MessageFacts | { key: string }, change: ValueChange) {
        return this.edit(chat, async record => {
            const now = this.now();
            const [id, mark] = Records.findMark(record, message.key) || [Records.makeId('m'), { keys: [message.key], createdAt: now } as Mark];
            Records.apply(mark, change, Records.MARK_FIELDS);
            if (Records.isEmpty(mark)) {
                delete record.marks[id];
                return;
            }
            mark.updatedAt = now;
            if ('text' in message) await this.describe(mark, message);
            record.marks[id] = mark;
        });
    }

    private locateMark(chat: ChatPlace, id: string, key: string) {
        return this.edit(chat, record => {
            const mark = record.marks[id];
            if (mark && !Records.findMark(record, key)) mark.keys.push(key);
        });
    }

    private updateChat(chat: ChatPlace, change: ValueChange) {
        return this.edit(chat, record => {
            Records.apply(record, change, Records.CHAT_FIELDS);
            if (Records.isByUser(change, record.title)) record.updatedAt = this.now();
        });
    }

    private async saveTexts(chat: ChatPlace, messages: MessageFacts[], complete: boolean) {
        await this.edit(chat, async record => {
            for (const message of messages) {
                const found = Records.findMark(record, message.key);
                if (found) await this.describe(found[1], message);
            }
        });
        if (!(await this.config()).keepTexts) return null;
        const now = this.now();
        messages.forEach(message => {
            const { writtenAt } = message;
            if (writtenAt !== undefined && !(writtenAt <= now && writtenAt > now - 7 * 86400000)) delete message.writtenAt;
        });
        await this.texts.save(chat.key, messages, now);
        await this.tell([chat.key]);
        if (complete) await this.edit(chat, record => { record.readAt = this.now(); });
        return null;
    }

    /** From the site's list of chats: known by title, before they were ever opened. */
    private async listChats(chats: ListedChat[], source: CommandSource) {
        for (const { chatId, path, title } of chats) {
            await this.edit(this.locate({ chatId, path }, source), record => {
                if (!record.title && typeof title === 'string' && title) record.title = title.slice(0, 300);
            });
        }
        return null;
    }

    /** Both at once: without its marks, the order would hide what has gone on. */
    private async saveOrder(site: string, order: string[], changed: string[]) {
        const stored = await tagalystStorage.read(changed.map(chatId => Records.keyOf({ site, chatId })));
        const records = Object.entries<ChatRecord>(stored).filter(([, record]) => record)
            .map(([key, record]) => [key, { ...record, changedAt: this.now() }]);
        await tagalystStorage.write({ ...Object.fromEntries(records), [Records.ORDER_PREFIX + site]: order });
        return null;
    }

    /** What the library shows of a message, and what finds it again when its id is gone. */
    private async describe(mark: Mark, message: MessageFacts) {
        mark.role = message.role;
        mark.hash = message.hash;
        mark.prefix = message.prefix;
        if (message.ordinal !== undefined) mark.ordinal = message.ordinal;
        await this.setSnippet(mark, message.text, await this.config());
    }

    private async setSnippet(mark: Mark, text: string, config: TagalystConfig) {
        const [first] = await splitSnippets(text, config);
        // A drawing can be one very long piece.
        const snippet = { text: first ? text.slice(first.start, Math.min(first.end, first.start + 4000)) : '', by: snippetMethod(config) };
        if (JSON.stringify(snippet) === JSON.stringify(mark.snippet)) return false;
        mark.snippet = snippet;
        return true;
    }

    private async importChats(data: unknown, replace: boolean) {
        const { chats, other } = Records.readExport(data);
        if (replace) {
            await tagalystStorage.replace({ ...other, ...chats, [Records.SCHEMA_KEY]: Records.SCHEMA });
        } else {
            const stored = await tagalystStorage.read(Object.keys(chats));
            const merged: Record<string, any> = {};
            Object.entries(chats).forEach(([key, chat]) => { merged[key] = Records.mergeChats(stored[key], chat); });
            // Documents: what is here stays.
            const documents = Object.keys(other).filter(key => key.startsWith('doc:'));
            const here = await tagalystStorage.read(documents);
            documents.filter(key => !here[key]).forEach(key => { merged[key] = other[key]; });
            await tagalystStorage.write(merged);
        }
        return { chats: Object.keys(chats).length };
    }

    /** Marks from older versions have nothing but an id until their text is known. */
    private async describeMarks(texts: TextRecord[]) {
        const config = await this.config();
        const records = await tagalystStorage.read(Array.from(new Set(texts.map(text => text.chat))));
        const changed: Record<string, ChatRecord> = {};
        for (const text of texts) {
            const [, mark] = Records.findMark(records[text.chat], text.key) || [];
            if (!mark || mark.snippet) continue;
            mark.role ??= text.role;
            mark.ordinal ??= text.ordinal;
            if (text.hash) Object.assign(mark, { hash: text.hash, prefix: text.prefix });
            await this.setSnippet(mark, text.text, config);
            changed[text.chat] = records[text.chat];
        }
        await tagalystStorage.write(changed);
    }

    private async updateDocument(label: unknown, { title, order }: { title?: unknown; order?: unknown }) {
        if (typeof label !== 'string' || !label) throw new Error('The label is missing');
        await tagalystStorage.write({
            [`doc:${label}`]: {
                ...(typeof title === 'string' && title ? { title } : {}),
                ...(Array.isArray(order) ? { order: order.filter(id => typeof id === 'string') } : {}),
            },
        });
        return null;
    }

    private async importTexts(texts: TextRecord[], replace: boolean) {
        const strings: Array<keyof TextRecord> = ['chat', 'key', 'role', 'hash', 'prefix', 'text'];
        const valid = texts.filter(text => text && strings.every(field => typeof text[field] === 'string')
            && text.chat.startsWith(Records.PREFIX) && Number.isFinite(text.savedAt) && Number.isFinite(text.updatedAt));
        valid.forEach(text => { if (!Number.isFinite(text.writtenAt)) delete text.writtenAt; });
        if (replace) await this.clearTexts();
        await this.texts.merge(valid);
        await this.tell(Array.from(new Set(valid.map(text => text.chat))));
        await this.describeMarks(valid);
        return { texts: valid.length };
    }
} // TagalystStore

(globalThis as any).TagalystStore = TagalystStore;
