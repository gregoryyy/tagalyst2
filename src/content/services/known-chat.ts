/// <reference path="./storage.ts" />
/// <reference path="./thread-index.ts" />

/**
 * What the library already has of the open chat. A message's predecessor never changes, so from
 * the first message in the page the stored ones lead back to the start of the chat. Then numbers,
 * overview and copies are right before the site has loaded that part.
 */
class KnownChatService {
    private threadKey = '';
    private texts: Map<string, TextRecord> | null = null;

    constructor(private readonly storage: StorageService, private readonly index: ThreadIndex) { }

    reset() {
        this.threadKey = '';
        this.texts = null;
    }

    /** Call when the index has taken over what is in the page. `onReady`: there is something to fill in now. */
    fill(threadKey: string, chat: ChatRecord | null, onReady: () => void) {
        if (threadKey !== this.threadKey) {
            this.threadKey = threadKey;
            this.texts = null;
            this.storage.readTexts(threadKey).then(texts => {
                if (threadKey !== this.threadKey || !texts.length) return;
                this.texts = new Map(texts.map(text => [text.key, text]));
                onReady();
            }, err => console.warn('[tagalyst] stored texts', err));
        }
        if (!this.texts || this.index.complete) return;
        this.index.gaps().reverse().forEach(key => {
            const path: TextRecord[] = [];
            const seen = new Set([key]);
            let at = this.texts!.get(key);
            while (at?.prev && at.lasting && !seen.has(at.prev)) {
                seen.add(at.prev);
                const before = this.texts!.get(at.prev);
                if (!before) break;
                path.unshift(before);
                at = before;
            }
            // Versions before 0.8.4 could take the first loaded message for the start. A history knows it.
            const toStart = !!at?.lasting && at.prev === null && (!!at.start || !at.hash);
            if (path.length || toStart) this.index.connect(key, path.map(text => this.toItem(text, chat)), toStart);
        });
    }

    private toItem(text: TextRecord, chat: ChatRecord | null): IndexedMessage {
        const plain = Utils.normalizeText(text.text);
        const adapter: MessageAdapter = {
            key: text.key,
            role: text.role,
            element: ThreadIndex.detached,
            getText: () => plain,
            shouldShowCollapse: () => false,
            storageKey: threadKey => `${threadKey}:${text.key}`,
        };
        return {
            key: text.key, role: text.role, adapter, mounted: false, stored: true,
            value: this.storage.valueOf(chat, adapter), pairIndex: 0, offset: null, gapBefore: false, markdown: text.text,
            ...(text.height! > 0 && text.width! > 0 ? { size: { height: text.height!, width: text.width! } } : {}),
        };
    }
} // KnownChatService

(globalThis as any).KnownChatService = KnownChatService;
