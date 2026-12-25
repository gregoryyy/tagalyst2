/// <reference path="../../shared/storage.ts" />
/// <reference path="./storage.ts" />
/// <reference path="../utils.ts" />

type ThreadMetadata = {
    name?: string;
    /** ChatGPT's own title when the chat was last open. */
    title?: string;
    tags?: string[];
    note?: string;
    length?: number;
    chars?: number;
    starred?: boolean;
};

/**
 * Stores and retrieves per-thread metadata (name, tags, note, star, counts).
 */
class ThreadMetadataService {
    static readonly PREFIX = '__tagalyst_thread__';
    private queue: Promise<unknown> = Promise.resolve();

    constructor(private readonly storage: StorageService) { }

    async read(threadId: string): Promise<ThreadMetadata> {
        if (!threadId) return {};
        const key = this.buildKey(threadId);
        const record = await this.storage.read([key]);
        return (record && record[key]) || {};
    }

    async write(threadId: string, meta: ThreadMetadata): Promise<void> {
        if (!threadId) return;
        const key = this.buildKey(threadId);
        await this.storage.write({ [key]: meta || {} });
    }

    /**
     * Applies a change to the stored record and returns the result. Updates run one after the
     * other, so that the render loop's counts cannot overwrite a star or tag saved meanwhile.
     * Nothing is written when nothing changed.
     */
    update(threadId: string, change: (meta: ThreadMetadata) => void): Promise<ThreadMetadata> {
        const task = this.queue.then(async () => {
            const meta = await this.read(threadId);
            const before = JSON.stringify(meta);
            change(meta);
            if (JSON.stringify(meta) !== before) await this.write(threadId, meta);
            return meta;
        });
        this.queue = task.catch(() => undefined);
        return task;
    }

    /** Chats by ChatGPT's title, without titles that several chats have. */
    async byTitle(): Promise<Map<string, ThreadMetadata>> {
        const found = new Map<string, ThreadMetadata | null>();
        Object.entries(await tagalystStorage.readAll()).forEach(([key, meta]) => {
            if (!key.startsWith(ThreadMetadataService.PREFIX) || !meta?.title) return;
            found.set(meta.title, found.has(meta.title) ? null : meta);
        });
        return new Map(Array.from(found).filter((entry): entry is [string, ThreadMetadata] => !!entry[1]));
    }

    private buildKey(threadId: string) {
        return `${ThreadMetadataService.PREFIX}${threadId}`;
    }
}

/**
 * Derives a stable thread identifier from the URL or falls back to Utils.getThreadKey().
 */
function deriveThreadId(): string {
    const path = location.pathname || '';
    const match = path.match(/\/c\/([^/?#]+)/);
    if (match && match[1]) return match[1];
    return Utils.getThreadKey();
}

// Expose for global/script consumers
(globalThis as any).ThreadMetadataService = ThreadMetadataService;
(globalThis as any).deriveThreadId = deriveThreadId;
