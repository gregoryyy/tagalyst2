/** What a message is about, as numbers: one row of `dims` per piece of its text. */
type MeaningRecord = {
    /** As in the library: chat key and message key. */
    id: string;
    /** `updatedAt` of the text it was made from, and the model that made it. */
    of: number;
    model: string;
    /** Tells whether title or prompt have changed since. */
    about: number;
    /** Start and end of each piece in the text. */
    spans: number[];
    rows: Int8Array;
};

/**
 * The language model and what it made of the messages. All of it can be thrown away and made
 * again, so it is not in the database of the texts, and the library page writes it itself.
 */
class MeaningStore {
    static readonly NAME = 'tagalyst-meaning';
    private db: Promise<IDBDatabase> | null = null;

    private open(): Promise<IDBDatabase> {
        this.db ||= new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(MeaningStore.NAME, 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('files');
                request.result.createObjectStore('pieces', { keyPath: 'id' });
            };
            request.onsuccess = () => {
                request.result.onversionchange = () => { request.result.close(); this.db = null; };
                resolve(request.result);
            };
            request.onerror = () => reject(request.error);
        }).catch(err => { this.db = null; throw err; });
        return this.db;
    }

    private async run<T>(name: 'files' | 'pieces', mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
        const transaction = (await this.open()).transaction(name, mode);
        return new Promise<T>((resolve, reject) => {
            const request = action(transaction.objectStore(name));
            transaction.oncomplete = () => resolve(request ? request.result : undefined as any);
            transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('Saving failed'));
        });
    }

    file(name: string): Promise<Blob | undefined> {
        return this.run('files', 'readonly', store => store.get(name));
    }

    /** All or none. */
    putFiles(files: Record<string, Blob>) {
        return this.run<void>('files', 'readwrite', store => { Object.entries(files).forEach(([name, blob]) => store.put(blob, name)); });
    }

    /** Removes the files of an earlier model, and what it made. */
    async keepOnly(names: string[]) {
        const old = (await this.run<IDBValidKey[]>('files', 'readonly', store => store.getAllKeys())).filter(key => !names.includes(String(key)));
        if (!old.length) return;
        await this.run<void>('files', 'readwrite', store => { old.forEach(key => store.delete(key)); });
        await this.clearPieces();
    }

    pieces(): Promise<MeaningRecord[]> {
        return this.run('pieces', 'readonly', store => store.getAll());
    }

    change(put: MeaningRecord[], remove: string[] = []) {
        return this.run<void>('pieces', 'readwrite', store => {
            remove.forEach(id => store.delete(id));
            put.forEach(record => store.put(record));
        });
    }

    clearPieces() {
        return this.run<void>('pieces', 'readwrite', store => { store.clear(); });
    }

    async clear() {
        await this.clearPieces();
        await this.run<void>('files', 'readwrite', store => { store.clear(); });
    }
} // MeaningStore

(globalThis as any).MeaningStore = MeaningStore;
