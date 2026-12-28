/// <reference path="./folder.ts" />
/// <reference path="./history-import.ts" />

type LibraryContent = { chats: Record<string, ChatRecord>; texts: TextRecord[] };
type SourcesPage = {
    send(command: object): Promise<any>;
    content(): LibraryContent;
    reload(): Promise<void>;
};

/** Reading in a site's history, and the copy in a folder. */
class LibrarySources {
    private readonly folder = new LibraryFolder();
    private busy = false;
    /** Reading in: the page need not follow every step. */
    isJoining = false;
    private again = false;
    private timer = 0;

    constructor(private readonly page: SourcesPage) { }

    async start() {
        const input = this.byId<HTMLInputElement>('history-file');
        this.byId('add-history').addEventListener('click', () => { input.value = ''; input.click(); });
        input.addEventListener('change', () => this.run('history-status', () => this.addHistory(Array.from(input.files || []))));
        this.byId('folder').addEventListener('click', () => this.run('folder-status', () => this.onFolder()));
        this.byId('forget-folder').addEventListener('click', () => this.run('folder-status', async () => {
            await this.folder.forget();
            await this.show();
            return 'The folder stays as it is. Nothing more is written to it.';
        }));
        this.byId('folder-paused').querySelector('button')!.addEventListener('click', () => this.byId('chats-start').click());
        await this.folder.load();
        await this.show();
        this.contentChanged();
    }

    /** Call when chats, marks or texts have changed. */
    contentChanged() {
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.copy().catch(err => this.say('folder-status', LibrarySources.explain(err))), 1500);
    }

    private byId<T extends HTMLElement = HTMLElement>(id: string) {
        return document.getElementById(id) as T;
    }

    private say(id: string, text: string) {
        this.byId(id).textContent = text;
    }

    private static explain(err: unknown) {
        console.error('[tagalyst]', err);
        return `That failed: ${(err as Error)?.message || err}`;
    }

    private async run(status: string, action: () => Promise<string>) {
        if (this.busy) return;
        this.busy = true;
        try {
            this.say(status, await action());
        } catch (err) {
            this.say(status, (err as Error)?.name === 'AbortError' ? '' : LibrarySources.explain(err));
        } finally {
            this.busy = false;
            if (this.again) this.contentChanged();
            this.again = false;
        }
    }

    // Joining what comes from outside, in parts, so that the page shows progress

    private async join(source: AsyncIterable<{ key: string; record: unknown; texts: TextRecord[] } | null>, status: string) {
        const total = { chats: 0, messages: 0, skipped: 0 };
        let records: Record<string, unknown> = {};
        let texts: TextRecord[] = [];
        const flush = async () => {
            if (Object.keys(records).length) {
                await this.page.send({ type: 'storage.import', data: { [Records.SCHEMA_KEY]: Records.SCHEMA, ...records }, replace: false });
            }
            for (let at = 0; at < texts.length; at += 500) {
                await this.page.send({ type: 'texts.import', texts: texts.slice(at, at + 500), replace: false });
            }
            records = {};
            texts = [];
            this.say(status, `${total.chats.toLocaleString()} chats…`);
        };
        this.isJoining = true;
        try {
            for await (const chat of source) {
                if (!chat) {
                    total.skipped += 1;
                    continue;
                }
                records[chat.key] = chat.record;
                texts.push(...chat.texts);
                total.chats += 1;
                total.messages += chat.texts.length;
                if (Object.keys(records).length >= 100 || texts.length >= 1000) await flush();
            }
            await flush();
        } finally {
            this.isJoining = false;
            await this.page.reload();
        }
        return total;
    }

    /** A history has all of a chat, so it need not be opened to be read. */
    private static async* asWhole(chats: AsyncIterable<ImportedChat | null>) {
        for await (const chat of chats) yield chat && (chat.inPart ? chat : { ...chat, record: { ...chat.record, readAt: Date.now() } });
    }

    /** An answer by its letters, which are the same however it was saved. Short ones are no proof. */
    private static fingerprint(text: string) {
        const letters = text.slice(0, 600).replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase().slice(0, 100);
        return letters.length >= 40 ? letters : null;
    }

    /** Google's list has other ids than the page, so answers that are here already are known by their text. */
    private async* withoutKnown(chats: AsyncIterable<ImportedChat | null>, total: { known: number }) {
        const isListed = (key: string) => key.startsWith(HistoryForm.LISTED);
        let known: Set<string | null> | null = null;
        const isKnown = (print: string, { site }: ChatRecord) => {
            known ||= new Set(this.page.content().texts
                .filter(({ chat, key, role }) => role === 'assistant' && !isListed(key) && chat.startsWith(`${Records.PREFIX}${site}:`))
                .map(({ text }) => LibrarySources.fingerprint(text)));
            return known.has(print);
        };
        for await (const chat of chats) {
            const answer = chat?.texts.find(({ key, role }) => role === 'assistant' && isListed(key));
            const print = answer && LibrarySources.fingerprint(answer.text);
            if (print && isKnown(print, chat!.record)) total.known += 1;
            else yield chat;
        }
    }

    private async addHistory(files: File[]): Promise<string> {
        const total = { chats: 0, messages: 0, skipped: 0, known: 0 };
        for (const file of files) {
            const part = await this.join(LibrarySources.asWhole(this.withoutKnown(HistoryImport.read(file), total)), 'history-status');
            total.chats += part.chats;
            total.messages += part.messages;
            total.skipped += part.skipped;
        }
        const known = total.known ? ` ${total.known.toLocaleString()} were here already.` : '';
        if (!total.chats && known) return `Nothing new.${known}`;
        if (!total.chats) throw new Error('No chats were found in this file');
        return `Added ${total.chats.toLocaleString()} chats with ${total.messages.toLocaleString()} messages.`
            + (total.skipped ? ` ${total.skipped.toLocaleString()} were empty or could not be read.` : '') + known;
    }

    // Folder

    private async libraryId(create = false): Promise<string> {
        const stored = (await tagalystStorage.read([Records.ID_KEY]))[Records.ID_KEY];
        if (stored || !create) return stored || '';
        const id = Records.makeId('l');
        await tagalystStorage.write({ [Records.ID_KEY]: id });
        return id;
    }

    private async show(): Promise<FolderState> {
        const state = await this.folder.state(await this.libraryId());
        const { name } = this.folder;
        this.byId('folder').textContent = {
            none: 'Keep a copy in a folder…',
            ask: `Allow writing to “${name}”`,
            foreign: `Join with “${name}”`,
            ready: 'Update the folder now',
        }[state];
        this.byId('forget-folder').hidden = state === 'none';
        // Also where the search is: a backup that has stopped must not go unnoticed.
        const paused = this.byId('folder-paused');
        paused.hidden = state !== 'ask' && state !== 'foreign';
        paused.querySelector('span')!.textContent = `The copy in the folder “${name}” is paused.`;
        this.say('folder-status', {
            none: '',
            ask: 'The browser wants to know again whether Tagalyst may use the folder. Until then nothing is copied.',
            foreign: 'The library in this browser was emptied or replaced. Joining reads the folder in first, then goes on copying.',
            ready: `Copied to “${name}” while this page is open.`,
        }[state]);
        return state;
    }

    private async onFolder(): Promise<string> {
        let state = await this.folder.state(await this.libraryId());
        if (state === 'none') {
            await this.folder.choose();
            state = 'foreign';
        } else if (state === 'ask') {
            if (!await this.folder.allow()) return 'Not allowed. Nothing is copied.';
            state = await this.folder.state(await this.libraryId());
        }
        let joined = '';
        if (state === 'foreign') {
            const { chats } = await this.join(this.folder.read(), 'folder-status');
            await this.folder.belongsTo(await this.libraryId(true));
            if (chats) joined = `Read ${chats.toLocaleString()} chats from the folder. `;
        }
        await this.show();
        return joined + await this.write();
    }

    private async write(): Promise<string> {
        const { chats, texts } = this.page.content();
        const n = await this.folder.write(chats, texts, (done, all) => this.say('folder-status', `Copying ${done.toLocaleString()} of ${all.toLocaleString()} chats…`));
        return `“${this.folder.name}” is up to date${n ? ` (${n.toLocaleString()} ${n === 1 ? 'chat' : 'chats'} written)` : ''}.`;
    }

    /** In the background. Does nothing if the folder is missing or not allowed. */
    private async copy() {
        if (this.busy) {
            this.again = true;
            return;
        }
        if (await this.show() !== 'ready') return;
        await this.run('folder-status', () => this.write());
    }
} // LibrarySources

(globalThis as any).LibrarySources = LibrarySources;
