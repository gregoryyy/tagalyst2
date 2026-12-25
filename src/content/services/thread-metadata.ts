/// <reference path="../../sites/current.ts" />
/// <reference path="../../shared/records.ts" />
/// <reference path="../../shared/storage.ts" />
/// <reference path="./storage.ts" />
/// <reference path="../utils.ts" />

type ThreadMetadata = {
    name?: string;
    /** The site's own title when the chat was last open. */
    title?: string;
    project?: string;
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
    private queue: Promise<unknown> = Promise.resolve();

    constructor(private readonly storage: Pick<StorageService, 'readChat' | 'updateChat'>) { }

    async read(threadId: string): Promise<ThreadMetadata> {
        if (!threadId) return {};
        return ThreadMetadataService.fromRecord(await this.storage.readChat(sitePage.threadKey(threadId)));
    }

    /**
     * Applies a change to the stored record and returns the result. Updates run one after the
     * other. Only what `change` changed is sent, and nothing when nothing changed.
     */
    update(threadId: string, change: (meta: ThreadMetadata) => void): Promise<ThreadMetadata> {
        const task = this.queue.then(async () => {
            const meta = await this.read(threadId);
            const before = ThreadMetadataService.toRecord(meta);
            change(meta);
            const diff = Records.diff(before, ThreadMetadataService.toRecord(meta), Records.CHAT_FIELDS);
            if (!diff) return meta;
            return ThreadMetadataService.fromRecord(await this.storage.updateChat(sitePage.threadKey(threadId), diff));
        });
        this.queue = task.catch(() => undefined);
        return task;
    }

    /** Chats by the site's title, without titles that several chats have. */
    async byTitle(): Promise<Map<string, ThreadMetadata>> {
        const found = new Map<string, ThreadMetadata | null>();
        Object.entries(await tagalystStorage.readAll()).forEach(([key, record]) => {
            if (!key.startsWith(sitePage.threadKey('')) || !record?.title) return;
            found.set(record.title, found.has(record.title) ? null : ThreadMetadataService.fromRecord(record));
        });
        return new Map(Array.from(found).filter((entry): entry is [string, ThreadMetadata] => !!entry[1]));
    }

    private static fromRecord(record: ChatRecord | null): ThreadMetadata {
        const { name, title, tags, note, starred, promptCount, charCount, project } = record || {};
        return JSON.parse(JSON.stringify({ name, title, tags, note, starred, project, length: promptCount, chars: charCount }));
    }

    private static toRecord({ length, chars, ...rest }: ThreadMetadata) {
        return JSON.parse(JSON.stringify({ ...rest, promptCount: length, charCount: chars }));
    }
}

// Expose for global/script consumers
(globalThis as any).ThreadMetadataService = ThreadMetadataService;
