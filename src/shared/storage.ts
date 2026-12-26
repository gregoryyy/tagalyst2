/**
 * Shared storage helpers wrapping chrome.storage.local for Tagalyst.
 */
type TagalystStorageRecord = Record<string, any>;
interface TagalystStorageApi {
    read(keys?: string[]): Promise<TagalystStorageRecord>;
    write(record: TagalystStorageRecord): Promise<void>;
    clear(): Promise<void>;
    readAll(): Promise<TagalystStorageRecord>;
    replace(record: TagalystStorageRecord): Promise<void>;
}

/**
 * Turns a chrome.storage callback into a promise that rejects on runtime.lastError
 * (quota exceeded, extension reloaded) instead of losing the failure.
 */
function storageCall<T>(run: (done: (value?: T) => void) => void): Promise<T> {
    return new Promise<T>((resolve, reject) => run(value => {
        const error = (chrome as any).runtime?.lastError;
        if (error) reject(new Error(error.message || 'chrome.storage failed'));
        else resolve(value as T);
    }));
}

const tagalystStorage: TagalystStorageApi = {
    async read(keys?: string[]): Promise<TagalystStorageRecord> {
        if (Array.isArray(keys) && !keys.length) return {};
        return storageCall(done => chrome.storage.local.get(keys || null, done));
    },

    async write(record: TagalystStorageRecord): Promise<void> {
        if (!record || !Object.keys(record).length) return;
        await storageCall<void>(done => chrome.storage.local.set(record, () => done()));
    },

    async clear(): Promise<void> {
        await storageCall<void>(done => chrome.storage.local.clear(() => done()));
    },

    async readAll(): Promise<TagalystStorageRecord> {
        return this.read();
    },

    /** Makes `record` the whole content. The old one goes only after the new one is saved. */
    async replace(record: TagalystStorageRecord): Promise<void> {
        const gone = Object.keys(await this.readAll()).filter(key => !(key in record));
        await this.write(record);
        if (gone.length) await storageCall<void>(done => chrome.storage.local.remove(gone, () => done()));
    },
};

(globalThis as any).tagalystStorage = tagalystStorage;
