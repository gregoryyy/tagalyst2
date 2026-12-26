/// <reference path="./search.ts" />

type FolderState = 'none' | 'ask' | 'foreign' | 'ready';
/** What was last written for a chat: its state then, and the name of the readable file. */
type WrittenChat = { state: string; readable: string };

/**
 * A copy of the library in a folder the user has chosen. The browser's own storage stays the one
 * that is worked with: only a page that is open may write to a folder, and only while the user
 * allows it. Nothing is ever removed from the folder except a readable file that has got a new name.
 *
 *   chats/<site>/<id>.json      everything about a chat, to read it in again
 *   markdown/<site>/<title>.md  the same to read, search and use with other programs
 */
class LibraryFolder {
    private db: Promise<IDBDatabase> | null = null;
    private handle: any = null;
    private written: Record<string, WrittenChat> = {};
    /** Of the library the folder belongs to. */
    private libraryId = '';

    get name(): string {
        return this.handle?.name || '';
    }

    async load() {
        this.handle = await this.stored('handle') || null;
        this.written = await this.stored('written') || {};
        this.libraryId = await this.stored('libraryId') || '';
    }

    /** `foreign`: the browser's library has been cleared or replaced since; writing could lose what only the folder has. */
    async state(libraryId: string): Promise<FolderState> {
        if (!this.handle) return 'none';
        if (await this.handle.queryPermission({ mode: 'readwrite' }) !== 'granted') return 'ask';
        return libraryId && libraryId === this.libraryId ? 'ready' : 'foreign';
    }

    /** Both need a click of the user. */
    async choose() {
        this.handle = await (window as any).showDirectoryPicker({ id: 'tagalyst', mode: 'readwrite', startIn: 'documents' });
        this.written = {};
        this.libraryId = '';
        await this.store({ handle: this.handle, written: {}, libraryId: '' });
    }

    async allow(): Promise<boolean> {
        return await this.handle?.requestPermission({ mode: 'readwrite' }) === 'granted';
    }

    async forget() {
        this.handle = null;
        await this.store({ handle: null, written: {}, libraryId: '' });
    }

    /** Call after everything in the folder has been read in. */
    async belongsTo(libraryId: string) {
        this.libraryId = libraryId;
        await this.store({ libraryId });
    }

    async* read(): AsyncGenerator<{ key: string; record: unknown; texts: TextRecord[] }> {
        const chats = await this.handle.getDirectoryHandle('chats', { create: false }).catch(() => null);
        if (!chats) return;
        for await (const site of chats.values()) {
            if (site.kind !== 'directory') continue;
            for await (const file of site.values()) {
                if (file.kind !== 'file' || !file.name.endsWith('.json')) continue;
                const { key, record, texts } = await this.parse(file);
                if (typeof key === 'string' && record) yield { key, record, texts };
            }
        }
    }

    private async parse(file: any): Promise<any> {
        try {
            const value = JSON.parse(await (await file.getFile()).text());
            return { ...value, texts: Array.isArray(value?.texts) ? value.texts : [] };
        } catch (err) {
            throw new Error(`${file.name} in the folder can't be read: ${(err as Error).message}`);
        }
    }

    /** Writes the chats that have changed. Returns how many. */
    async write(chats: Record<string, ChatRecord>, texts: TextRecord[], progress: (done: number, all: number) => void): Promise<number> {
        const byChat = new Map<string, TextRecord[]>();
        texts.forEach(text => {
            if (!byChat.has(text.chat)) byChat.set(text.chat, []);
            byChat.get(text.chat)!.push(text);
        });
        const changed = Object.entries(chats).map(([key, record]) => ({ key, record, texts: byChat.get(key) || [], state: '' }));
        changed.forEach(chat => { chat.state = LibraryFolder.stateOf(chat.record, chat.texts); });
        const todo = changed.filter(({ key, state }) => this.written[key]?.state !== state);
        let done = 0;
        for (const chat of todo) {
            await this.writeChat(chat);
            if (++done % 50 === 0) {
                await this.store({ written: this.written });
                progress(done, todo.length);
            }
        }
        if (done) await this.store({ written: this.written });
        return done;
    }

    private static stateOf(record: ChatRecord, texts: TextRecord[]) {
        const source = JSON.stringify(record);
        let hash = 0;
        for (let i = 0; i < source.length; i++) hash = (hash * 31 + source.charCodeAt(i)) | 0;
        const last = texts.reduce((latest, text) => Math.max(latest, text.updatedAt), 0);
        return [hash, source.length, texts.length, last, texts.reduce((sum, text) => sum + text.text.length, 0)].join(':');
    }

    private async writeChat({ key, record, texts, state }: { key: string; record: ChatRecord; texts: TextRecord[]; state: string }) {
        const safe = record.chatId.replace(/[^\w-]/g, '_');
        const folder = await this.directory('chats', record.site);
        const file = await folder.getFileHandle(`${safe}.json`, { create: true });
        // Texts may have been deleted in the browser to save space; the folder keeps them.
        const old = (await file.getFile()).size ? (await this.parse(file)).texts as TextRecord[] : [];
        const here = new Set(texts.map(text => text.key));
        const all = [...texts, ...old.filter(text => !here.has(text.key))];
        await LibraryFolder.save(file, JSON.stringify({ key, record, texts: all }, null, 1));

        const readable = await this.directory('markdown', record.site);
        const title = LibraryDocs.titleOf(record).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '');
        const name = `${title || 'Chat'} (${safe.slice(-12)}).md`;
        const docs = LibraryDocs.build({ [key]: record }, all).map(doc => ({ doc, score: 0 }));
        await LibraryFolder.save(await readable.getFileHandle(name, { create: true }), `${LibrarySearch.toMarkdown(docs)}\n`);
        const before = this.written[key]?.readable;
        if (before && before !== name) await readable.removeEntry(before).catch(() => undefined);
        this.written[key] = { state, readable: name };
    }

    private async directory(...path: string[]) {
        let at = this.handle;
        for (const name of path) at = await at.getDirectoryHandle(name, { create: true });
        return at;
    }

    /** The old file stays until the new one is complete. */
    private static async save(file: any, content: string) {
        const stream = await file.createWritable();
        await stream.write(content);
        await stream.close();
    }

    // The handle can only be kept in IndexedDB; the texts have their own database.

    private open(): Promise<IDBDatabase> {
        this.db ||= new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('tagalyst-folder', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('state');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        return this.db;
    }

    private async stored(name: string): Promise<any> {
        const store = (await this.open()).transaction('state').objectStore('state');
        return new Promise((resolve, reject) => {
            const request = store.get(name);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    private async store(values: Record<string, unknown>) {
        const transaction = (await this.open()).transaction('state', 'readwrite');
        Object.entries(values).forEach(([name, value]) => transaction.objectStore('state').put(value, name));
        return new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = transaction.onabort = () => reject(transaction.error);
        });
    }
} // LibraryFolder

(globalThis as any).LibraryFolder = LibraryFolder;
