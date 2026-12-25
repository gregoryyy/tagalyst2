/**
 * Shared storage helpers wrapping chrome.storage.local for Tagalyst.
 */
type TagalystStorageRecord = Record<string, any>;
interface TagalystStorageApi {
    read(keys?: string[]): Promise<TagalystStorageRecord>;
    write(record: TagalystStorageRecord): Promise<void>;
    clear(): Promise<void>;
    readAll(): Promise<TagalystStorageRecord>;
    migrate(): Promise<number>;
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

const TAGALYST_SCHEMA_KEY = '__tagalyst_schema__';
const TAGALYST_SCHEMA = 2;

/** Joins what was saved for one message under two keys. Nothing is dropped; `into` comes first. */
function mergeMessageValues(into: TagalystStorageRecord, from: TagalystStorageRecord): TagalystStorageRecord {
    const merged = { ...from, ...into };
    if (into.starred || from.starred) merged.starred = true;
    if (into.tags || from.tags) merged.tags = Array.from(new Set([...(into.tags || []), ...(from.tags || [])]));
    if (into.note && from.note && into.note !== from.note) {
        merged.note = into.note.includes(from.note) ? into.note : `${into.note}\n${from.note}`;
    }
    if (into.highlights && from.highlights) {
        const seen = new Set(into.highlights.map((h: any) => h.id));
        merged.highlights = [...into.highlights, ...from.highlights.filter((h: any) => !seen.has(h.id))]
            .sort((a: any, b: any) => a.start - b.start);
    }
    return merged;
}

/**
 * Until schema 2, message keys contained the whole URL path, so a chat moved into or out of a
 * project lost its marks: "-g-g-p-1-name-c-<chat>:<message>" becomes "-c-<chat>:<message>".
 */
function planKeyMigration(all: TagalystStorageRecord) {
    const set: TagalystStorageRecord = {};
    const remove: string[] = [];
    Object.keys(all).forEach(key => {
        const match = key.match(/^-g-[^:]*(-c-[^:]+:.+)$/);
        if (!match) return;
        const target = match[1];
        set[target] = mergeMessageValues(set[target] || all[target] || {}, all[key] || {});
        remove.push(key);
    });
    return { set, remove };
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

    /** Moves old keys once and returns how many. The old ones go only after the new ones are saved. */
    async migrate(): Promise<number> {
        const version = (await this.read([TAGALYST_SCHEMA_KEY]))[TAGALYST_SCHEMA_KEY];
        if (version >= TAGALYST_SCHEMA) return 0;
        const { set, remove } = planKeyMigration(await this.readAll());
        await this.write({ ...set, [TAGALYST_SCHEMA_KEY]: TAGALYST_SCHEMA });
        if (remove.length) await storageCall<void>(done => chrome.storage.local.remove(remove, () => done()));
        return remove.length;
    },
};

(globalThis as any).tagalystStorage = tagalystStorage;
