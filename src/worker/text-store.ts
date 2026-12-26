/// <reference path="../shared/records.ts" />

/** The text of one message. Facts only; ranking, filters and snippets are made from them when needed. */
type TextRecord = MessageFacts & {
    /** Key of the chat's record. */
    chat: string;
    /** When this message was first and last saved. */
    savedAt: number;
    updatedAt: number;
};

/** The texts of the chats that were opened, in a database of the extension. */
class TextStore {
    private db: Promise<IDBDatabase> | null = null;

    private open(): Promise<IDBDatabase> {
        this.db ||= new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('tagalyst', 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('texts', { keyPath: ['chat', 'key'] }).createIndex('chat', 'chat');
            };
            request.onsuccess = () => {
                // Let a newer version of the extension change the database.
                request.result.onversionchange = () => { request.result.close(); this.db = null; };
                resolve(request.result);
            };
            request.onerror = () => reject(request.error);
        }).catch(err => { this.db = null; throw err; });
        return this.db;
    }

    /** Resolves when everything is on disk, or rejects and leaves nothing behind. */
    private async run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> {
        const transaction = (await this.open()).transaction('texts', mode);
        return new Promise<T>((resolve, reject) => {
            let result: T;
            transaction.oncomplete = () => resolve(result);
            transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('Saving texts failed'));
            action(transaction.objectStore('texts'), value => { result = value; });
        });
    }

    private request<T>(make: (store: IDBObjectStore) => IDBRequest<T>) {
        return this.run<T>('readonly', (store, done) => {
            const request = make(store);
            request.onsuccess = () => done(request.result);
        });
    }

    ofChat(chat: string): Promise<TextRecord[]> {
        return this.request(store => store.index('chat').getAll(chat));
    }

    all(): Promise<TextRecord[]> {
        return this.request(store => store.getAll());
    }

    get(chat: string, key: string): Promise<TextRecord | undefined> {
        return this.request(store => store.get([chat, key]));
    }

    count(): Promise<number> {
        return this.request(store => store.count());
    }

    /** All texts, chat by chat, without holding them all in memory. */
    async each(visit: (texts: TextRecord[]) => void | Promise<void>) {
        const chats = await this.run<string[]>('readonly', (store, done) => {
            const found: string[] = [];
            store.index('chat').openKeyCursor(null, 'nextunique').onsuccess = event => {
                const cursor = (event.target as IDBRequest<IDBCursor | null>).result;
                if (!cursor) return done(found);
                found.push(cursor.key as string);
                cursor.continue();
            };
        });
        for (const chat of chats) await visit(await this.ofChat(chat));
    }

    async save(chat: string, messages: MessageFacts[], now: number) {
        const known = new Map((await this.ofChat(chat)).map(text => [text.key, text]));
        const put: TextRecord[] = [];
        const gone: string[] = [];
        messages.forEach(message => {
            const old = known.get(message.key);
            const next: TextRecord = {
                ...old, ...message, chat,
                savedAt: old?.savedAt ?? now,
                updatedAt: old && old.text === message.text ? old.updatedAt : now,
            };
            if (JSON.stringify(old) !== JSON.stringify(next)) put.push(next);
            if (message.lasting || message.prev === undefined) return;
            // Without an id of its own, a message that has changed looks like a new one in the same place.
            known.forEach(other => {
                if (!other.lasting && other.key !== message.key && other.prev === message.prev && other.role === message.role
                    && !messages.some(({ key }) => key === other.key)) gone.push(other.key);
            });
        });
        await this.write(put, gone.map(key => [chat, key]));
    }

    /** From an exported file: adds what is missing, and keeps the newer of two. */
    async merge(texts: TextRecord[]) {
        const put: TextRecord[] = [];
        for (const chat of new Set(texts.map(text => text.chat))) {
            const known = new Map((await this.ofChat(chat)).map(text => [text.key, text]));
            texts.filter(text => text.chat === chat).forEach(text => {
                const old = known.get(text.key);
                if (!old || old.updatedAt < text.updatedAt) put.push(old ? { ...text, savedAt: Math.min(old.savedAt, text.savedAt) } : text);
                // A history knows when a message was written, the page doesn't.
                else if (text.savedAt < old.savedAt) put.push({ ...old, savedAt: text.savedAt });
            });
        }
        await this.write(put, []);
    }

    clear() {
        return this.run<void>('readwrite', store => { store.clear(); });
    }

    private async write(put: TextRecord[], remove: string[][]) {
        if (!put.length && !remove.length) return;
        await this.run<void>('readwrite', store => {
            remove.forEach(key => store.delete(key));
            put.forEach(text => store.put(text));
        });
    }
} // TextStore

(globalThis as any).TextStore = TextStore;
