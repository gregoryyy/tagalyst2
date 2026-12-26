/// <reference path="./storage.ts" />
/// <reference path="../../types/domain.d.ts" />
/// <reference path="../../types/globals.d.ts" />

type IndexedMessage = {
    key: string;
    role: string;
    /** Live adapter while mounted, otherwise a stand-in that keeps the text but not the DOM. */
    adapter: MessageAdapter;
    mounted: boolean;
    value: MessageValue;
    pairIndex: number;
    /** Center of the message, as ScrollSpace.offsetOf gives it; null until measured. */
    offset: number | null;
    /** Messages may be missing between this one and the previous. */
    gapBefore: boolean;
    /** Kept for messages the site may unload, so that they can still be exported. */
    markdown: string | null;
};

type MountedMessage = { adapter: MessageAdapter; value: MessageValue };

/**
 * All messages of the thread seen so far, in order. Sites unload messages far from the
 * viewport in long chats; numbering, counts, the overview, focus navigation and export work
 * on this list instead of the DOM.
 */
class ThreadIndex {
    private static readonly detached = document.createElement('div');
    items: IndexedMessage[] = [];
    private startSeen = false;

    constructor(private readonly toMarkdown: (adapter: MessageAdapter) => string = () => '') { }

    reset() {
        this.items = [];
        this.startSeen = false;
    }

    /** True when no message can be missing before or between the known ones. */
    get complete() {
        return this.startSeen && !this.items.some((item, i) => i > 0 && item.gapBefore);
    }

    get promptCount() {
        return this.items.length ? this.items[this.items.length - 1].pairIndex + 1 : 0;
    }

    get charCount() {
        return this.items.reduce((sum, item) => sum + item.adapter.getText().length, 0);
    }

    get(key: string) {
        return this.items.find(item => item.key === key) || null;
    }

    /**
     * Takes over the messages now in the page, which are a contiguous part of the thread.
     * `atStart` and `atEnd` say whether that part reaches the ends of the thread.
     */
    merge(messages: MountedMessage[], atStart: boolean, atEnd: boolean) {
        if (!messages.length) return;
        const known = new Map(this.items.map(item => [item.key, item]));
        const scroll = new ScrollSpace(ScrollSpace.findScroller(messages[0].adapter.element));
        const mounted = messages.map(({ adapter, value }, i): IndexedMessage => {
            const old = known.get(adapter.key);
            return {
                key: adapter.key,
                role: adapter.role,
                adapter,
                mounted: true,
                value,
                pairIndex: 0,
                offset: old?.offset ?? scroll.offsetOf(adapter.element),
                gapBefore: i === 0 && !!old?.gapBefore,
                markdown: old?.markdown ?? null,
            };
        });
        const keys = new Set(mounted.map(item => item.key));
        const hits = this.items.map((item, i) => (keys.has(item.key) ? i : -1)).filter(i => i >= 0);
        let before: IndexedMessage[] = [];
        let after: IndexedMessage[] = [];
        if (hits.length) {
            const last = hits[hits.length - 1];
            before = this.items.slice(0, hits[0]);
            after = this.items.slice(last + 1);
            // New messages in front of a gap: it is now before the first of them.
            if (before.length && !known.has(mounted[0].key)) mounted[0].gapBefore = this.items[hits[0]].gapBefore;
            // Something else now follows a message whose successor was known: an edited prompt
            // or a regenerated answer started a new branch, and the old tail is gone.
            const newTail = mounted[mounted.length - 1].key !== this.items[last].key;
            if (newTail && after.length && !after[0].gapBefore) after = [];
        } else if (this.items.length) {
            // Jumped to a part of the thread not seen before.
            const at = this.findInsertion(scroll.offsetOf(messages[0].adapter.element));
            before = this.items.slice(0, at);
            after = this.items.slice(at);
            mounted[0].gapBefore = before.length > 0;
            if (after.length) after[0].gapBefore = true;
        }
        if (atStart) {
            before = [];
            mounted[0].gapBefore = false;
            this.startSeen = true;
        }
        if (atEnd) after = [];
        this.items = [...before.map(ThreadIndex.unmount), ...mounted, ...after.map(ThreadIndex.unmount)];
        let pair = -1;
        this.items.forEach(item => {
            if (item.role === 'user' || pair < 0) pair += 1;
            item.pairIndex = pair;
        });
    }

    /** Call where messages get unloaded: afterwards their formatting is out of reach. */
    keepMarkdown() {
        this.items.forEach(item => {
            if (item.mounted) item.markdown = this.toMarkdown(item.adapter);
        });
    }

    /**
     * Stores measured positions. Unloaded messages keep their last one, limited to the side of
     * the mounted messages they belong to.
     */
    place(offsets: Map<string, number>) {
        this.items.forEach(item => {
            const offset = offsets.get(item.key);
            if (offset !== undefined) item.offset = offset;
        });
        const first = this.items.findIndex(item => offsets.has(item.key));
        if (first < 0) return;
        let limit = this.items[first].offset!;
        for (let i = first - 1; i >= 0; i--) {
            limit = this.items[i].offset = Math.min(this.items[i].offset ?? limit, limit);
        }
        limit = this.items[first].offset!;
        for (let i = first + 1; i < this.items.length; i++) {
            limit = this.items[i].offset = Math.max(this.items[i].offset ?? limit, limit);
        }
    }

    private findInsertion(offset: number) {
        const at = this.items.findIndex(item => (item.offset ?? 0) > offset);
        return at < 0 ? this.items.length : at;
    }

    private static unmount(item: IndexedMessage): IndexedMessage {
        if (!item.mounted) return item;
        const { key, role } = item;
        const text = item.adapter.getText();
        const adapter: MessageAdapter = {
            key,
            role,
            element: ThreadIndex.detached,
            getText: () => text,
            shouldShowCollapse: () => false,
            storageKey: threadKey => `${threadKey}:${key}`,
        };
        return { ...item, adapter, mounted: false };
    }
} // ThreadIndex

/**
 * Scroll positions of the transcript in px from the top of its content, whichever way the
 * scroller runs. With `column-reverse`, scrollTop is 0 at the bottom and negative above.
 */
class ScrollSpace {
    readonly el: HTMLElement;
    readonly reversed: boolean;

    constructor(scroller: HTMLElement | null) {
        this.el = scroller || (document.scrollingElement as HTMLElement) || document.documentElement;
        this.reversed = getComputedStyle(this.el).flexDirection === 'column-reverse';
    }

    /** Nearest ancestor that scrolls vertically; null when the document does. */
    static findScroller(from: HTMLElement | null): HTMLElement | null {
        for (let el = from; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
            const { overflowY } = getComputedStyle(el);
            if (overflowY === 'auto' || overflowY === 'scroll') return el;
        }
        return null;
    }

    get isDocument() {
        return this.el === document.scrollingElement || this.el === document.documentElement;
    }

    get height() { return Math.max(1, this.el.scrollHeight); }
    get viewport() { return this.el.clientHeight; }
    get top() { return this.reversed ? this.height - this.viewport + this.el.scrollTop : this.el.scrollTop; }

    /**
     * Where positions count from. A reversed scroller grows at the top, so there it is the end:
     * distances from it stay valid while more is loaded.
     */
    get origin() { return this.reversed ? this.height : 0; }

    /** Center of an element, from `origin`. */
    offsetOf(el: Element) {
        const rect = el.getBoundingClientRect();
        return this.toOffset(rect.top + rect.height / 2) - this.origin;
    }

    /** Converts a viewport y (as in getBoundingClientRect) to a content position. */
    toOffset(clientY: number) {
        return this.top + clientY - (this.isDocument ? 0 : this.el.getBoundingClientRect().top);
    }

    scrollTo(top: number, behavior: ScrollBehavior) {
        this.el.scrollTo({ top: this.reversed ? top - (this.height - this.viewport) : top, behavior });
    }
} // ScrollSpace

(globalThis as any).ThreadIndex = ThreadIndex;
(globalThis as any).ScrollSpace = ScrollSpace;
