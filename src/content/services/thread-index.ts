/// <reference path="../../sites/page-model.ts" />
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
    /** Center of the message, as ScrollSpace.offsetOf gives it; null until it was in the page. */
    offset: number | null;
    /** Messages may be missing between this one and the previous. */
    gapBefore: boolean;
    /** Kept for messages the site may unload, so that they can still be exported. */
    markdown: string | null;
    /** Which message of the chat it is, from 1, where the site says so. */
    place?: number;
    /** Size when it was last in the page, now or on an earlier visit. */
    size?: MessageSize;
    /** Comes from the library and has not been in the page yet. */
    stored?: boolean;
};

type MessageSize = { height: number; width: number };

type MountedMessage = { adapter: MessageAdapter; value: MessageValue; place?: MessagePlace | null };

/**
 * Which messages were written while the page was open, and when. Sites don't tell, and what is merely
 * new to the extension can be years old: a message counts only if it was seen to come about.
 */
class WrittenTimes {
    /** Until a chat has been open for so long, in ms, it may still be loading. */
    private static readonly SETTLE = 3000;
    /** Looks that find an answer longer than before. Opening a folded part makes it grow only once. */
    private static readonly GROWTH = 3;
    private static readonly PAUSE = 5000;
    private readonly times = new Map<string, number>();
    private readonly firstSeen = new Map<string, number>();
    private chatId = '';
    private since = 0;
    private isNew = false;
    private lastKey = '';
    private growing = { key: '', length: 0, count: 0, at: 0 };

    /** `isNew`: the chat has come about from the page for a new one. The site can build the page of an open chat anew; that changes nothing. */
    start(chatId: string, isNew: boolean) {
        if (chatId === this.chatId) return;
        this.chatId = chatId;
        this.times.clear();
        this.firstSeen.clear();
        this.since = Date.now();
        this.isNew = isNew;
        this.lastKey = '';
        this.growing = { key: '', length: 0, count: 0, at: 0 };
    }

    at(key: string) {
        return this.times.get(key);
    }

    /** Call after each look at the page. `endSeen`: before it, the last message known was the last of the chat. */
    look(items: Pick<IndexedMessage, 'key' | 'role' | 'adapter' | 'stored'>[], endSeen: boolean) {
        const now = Date.now();
        const isFirst = !this.firstSeen.size;
        const last = items[items.length - 1];
        if (!last) return;
        let known = items.length;
        while (known > 0 && !this.firstSeen.has(items[known - 1].key) && !items[known - 1].stored) known -= 1;
        const fresh = items.slice(known);
        const isStart = this.isNew && isFirst && items.filter(({ role }) => role === 'user').length <= 1;
        const isAdded = !isFirst && known > 0 && endSeen && (this.isNew || now - this.since > WrittenTimes.SETTLE);
        items.forEach(({ key }) => { if (!this.firstSeen.has(key)) this.firstSeen.set(key, now); });
        // If other messages have gone, the user may only have switched to another version of an answer.
        const isReplaced = !!this.lastKey && !items.some(({ key }) => key === this.lastKey);
        if (isStart || (isAdded && !isReplaced)) fresh.forEach(({ key }) => this.times.set(key, now));
        this.lastKey = last.key;
        this.grow(last.key, last.role, last.adapter.getText().length, items[items.length - 2]);
    }

    /** An answer that gets longer and longer is being written, and its prompt has just been. */
    grow(key: string, role: string, length: number, before?: { key: string; role: string }) {
        const now = Date.now();
        const { growing } = this;
        if (growing.key !== key || now - growing.at > WrittenTimes.PAUSE) this.growing = { key, length, count: 0, at: now };
        else if (length > growing.length) this.growing = { key, length, count: growing.count + 1, at: now };
        if (role !== 'assistant' || this.growing.count < WrittenTimes.GROWTH) return;
        [key, before?.role === 'user' ? before.key : ''].forEach(name => {
            if (name && !this.times.has(name)) this.times.set(name, this.firstSeen.get(name) ?? now);
        });
    }
} // WrittenTimes

/**
 * All messages of the thread seen so far, in order. Sites unload messages far from the
 * viewport in long chats; numbering, counts, the overview, focus navigation and export work
 * on this list instead of the DOM.
 */
class ThreadIndex {
    static readonly detached = document.createElement('div');
    items: IndexedMessage[] = [];
    readonly written = new WrittenTimes();
    private startSeen = false;
    /** How many messages the site counted. */
    private placeCount = 0;
    /** The last known message is the last one of the thread. */
    endSeen = false;

    constructor(private readonly toMarkdown: (adapter: MessageAdapter) => string = () => '') { }

    reset() {
        this.items = [];
        this.measured = [];
        this.placeCount = 0;
        this.startSeen = false;
        this.endSeen = false;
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
     * Takes over the messages now in the page. Where the site numbers them they can be several parts
     * of the thread, such as the one in view and the end; otherwise they are one contiguous part.
     */
    mergeAll(messages: MountedMessage[], atStart: boolean, atEnd: boolean) {
        const { endSeen } = this;
        this.join(messages, atStart, atEnd);
        this.written.look(this.items, endSeen);
    }

    private join(messages: MountedMessage[], atStart: boolean, atEnd: boolean) {
        if (!messages.length || !messages.every(({ place }) => place)) {
            this.merge(messages, atStart, atEnd);
            return;
        }
        const { of } = messages[messages.length - 1].place!;
        this.renumber(messages, of);
        const keyAt = new Map(messages.map(({ adapter, place }) => [place!.at, adapter.key]));
        // Another message in a known place: a prompt was edited or an answer made anew, and what followed is gone.
        const replaced = Math.min(...this.items.filter(({ key, place }) => place && keyAt.has(place) && keyAt.get(place) !== key).map(({ place }) => place!));
        const keys = new Set(keyAt.values());
        this.items = this.items.filter(({ key, place }) => keys.has(key) || !place || (place < replaced && place <= of));
        const parts: MountedMessage[][] = [];
        messages.forEach((message, i) => {
            if (i && message.place!.at === messages[i - 1].place!.at + 1) parts[parts.length - 1].push(message);
            else parts.push([message]);
        });
        parts.forEach(part => this.merge(part, atStart && part[0].place!.at === 1, part[part.length - 1].place!.at === of, keys));
        this.items.forEach((item, i) => {
            const before = this.items[i - 1]?.place;
            if (item.place && before && item.place === before + 1) item.gapBefore = false;
        });
    }

    /** The site may count from the first message it has fetched. Then all numbers move when older ones arrive. */
    private renumber(messages: MountedMessage[], of: number) {
        const known = new Map(this.items.map(item => [item.key, item.place]));
        const same = messages.find(({ adapter }) => known.get(adapter.key));
        const shift = same ? same.place!.at - known.get(same.adapter.key)! : 0;
        const lost = !same && this.placeCount !== of;
        if (shift || lost) this.items.forEach(item => { if (item.place) item.place = lost ? undefined : item.place + shift; });
        this.placeCount = of;
    }

    /**
     * Takes over messages that are a contiguous part of the thread. `inPage`: others that are there, too.
     * `atStart` and `atEnd` say whether that part reaches the ends of the thread.
     */
    merge(messages: MountedMessage[], atStart: boolean, atEnd: boolean, inPage = new Set<string>()) {
        if (!messages.length) return;
        const known = new Map(this.items.map(item => [item.key, item]));
        const scroll = new ScrollSpace(ScrollSpace.findScroller(messages[0].adapter.element));
        const mounted = messages.map(({ adapter, value, place }, i): IndexedMessage => {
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
                place: place?.at ?? old?.place,
                size: ThreadIndex.measure(adapter.element) || old?.size,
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
            // There is more before what looked like the start.
            if (!before.length && !known.has(mounted[0].key)) this.startSeen = false;
            // Something else now follows a message whose successor was known: an edited prompt
            // or a regenerated answer started a new branch, and the old tail is gone.
            const newTail = mounted[mounted.length - 1].key !== this.items[last].key;
            if (newTail && after.length && !after[0].gapBefore) after = [];
        } else if (this.items.length) {
            // Jumped to a part of the thread not seen before.
            const at = this.findInsertion(scroll.offsetOf(messages[0].adapter.element), mounted[0].place);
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
        if (atEnd) {
            after = [];
            this.endSeen = true;
        }
        const rest = (item: IndexedMessage) => (inPage.has(item.key) ? item : ThreadIndex.unmount(item));
        this.items = [...before.map(rest), ...mounted, ...after.map(rest)];
        this.number();
    }

    private number() {
        let pair = -1;
        this.items.forEach(item => {
            if (item.role === 'user' || pair < 0) pair += 1;
            item.pairIndex = pair;
        });
    }

    /** The last message has got longer; nothing else has changed. */
    grow(adapter: MessageAdapter) {
        const item = this.items[this.items.length - 1];
        item.adapter = adapter;
        this.written.grow(item.key, item.role, adapter.getText().length, this.items[this.items.length - 2]);
        if (!sitePage.removesMessages) return;
        // It can be gone before the next look at the whole page.
        item.size = ThreadIndex.measure(adapter.element) || item.size;
        item.markdown = this.toMarkdown(adapter);
    }

    /** Null for what is not laid out, or not as the site shows it. */
    private static measure(el: HTMLElement): MessageSize | null {
        if (el.classList.contains('ext-collapsed') || el.closest('.ext-collapsed') || el.querySelector('.ext-collapsed')) return null;
        const { height, width } = el.getBoundingClientRect();
        return height > 0 && width > 0 ? { height: Math.round(height), width: Math.round(width) } : null;
    }

    /**
     * How high each message is at the present width, whether it is in the page or not. Text that was
     * seen in a wider column gets higher in a narrow one. What was never seen is judged by its length.
     */
    heights(): number[] {
        const byLength = (item: IndexedMessage) => 110 + 0.4 * item.adapter.getText().length;
        const now = new Map<string, number>();
        this.items.forEach(({ role, mounted, size }) => { if (mounted && size) now.set(role, size.width); });
        const seen = this.items.map(({ role, size }) => {
            if (!size) return null;
            // Prompts are as wide as their text, so only the columns of answers tell the width.
            const width = role === 'user' ? size.width : now.get(role) || size.width;
            return size.height * Math.min(3, Math.max(1 / 3, size.width / width));
        });
        let known = 0;
        let judged = 0;
        seen.forEach((height, i) => { if (height !== null) { known += height; judged += byLength(this.items[i]); } });
        const scale = judged ? known / judged : 1;
        return seen.map((height, i) => height ?? byLength(this.items[i]) * scale);
    }

    /** The messages before which others may be missing. */
    gaps(): string[] {
        return this.items.filter((item, i) => (i === 0 ? !this.startSeen : item.gapBefore)).map(({ key }) => key);
    }

    /** Puts what is known to come before a message there. `toStart`: that is all there is before it. */
    connect(key: string, path: IndexedMessage[], toStart: boolean) {
        const at = this.items.findIndex(item => item.key === key);
        if (at < 0) return;
        const known = new Map(this.items.map(item => [item.key, item]));
        const onPath = new Set(path.map(item => item.key));
        const between = path.map(item => ({ ...(known.get(item.key) || item), gapBefore: false }));
        const before = toStart ? [] : this.items.slice(0, at).filter(item => !onPath.has(item.key));
        const rest = this.items.slice(at).filter(item => !onPath.has(item.key));
        if (between.length || toStart) rest[0].gapBefore = false;
        const overlap = path.length ? known.get(path[0].key) : undefined;
        if (between.length && !toStart) between[0].gapBefore = overlap ? overlap.gapBefore : before.length > 0;
        this.items = [...before, ...between, ...rest];
        if (toStart) this.startSeen = true;
        this.number();
    }

    /** Call where messages get unloaded: afterwards their formatting is out of reach. */
    keepMarkdown() {
        this.items.forEach(item => {
            if (item.mounted) item.markdown = this.toMarkdown(item.adapter);
        });
    }

    /** Where the messages in the page were when each was measured. */
    private measured: Array<{ el: HTMLElement; key: string; offset: number }> = [];

    /**
     * Offsets of the messages in the page. If the last one has only got longer, as while an answer is
     * written, the others have kept their distances. Then the first and the last of them tell for all.
     */
    measureOffsets(scroll: ScrollSpace): Map<string, number> {
        const mounted = this.items.filter(item => item.mounted && item.adapter.element.isConnected)
            .map(({ key, adapter }) => ({ key, el: adapter.element }));
        const known = this.measured;
        const end = mounted.length - 1;
        if (end > 2 && known.length === mounted.length && known.every(({ el, key }, i) => el === mounted[i].el && key === mounted[i].key)) {
            const shift = (i: number) => scroll.offsetOf(known[i].el) - known[i].offset;
            const by = shift(0);
            if (Math.abs(by - shift(end - 1)) < 0.5) {
                return new Map(known.map(({ el, key, offset }, i) => [key, i === end ? scroll.offsetOf(el) : offset + by]));
            }
        }
        this.measured = mounted.map(({ key, el }) => ({ key, el, offset: scroll.offsetOf(el) }));
        return new Map(this.measured.map(({ key, offset }) => [key, offset]));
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
            const { offset } = this.items[i];
            if (offset !== null) limit = this.items[i].offset = Math.min(offset, limit);
        }
        limit = this.items[first].offset!;
        for (let i = first + 1; i < this.items.length; i++) {
            const { offset } = this.items[i];
            if (offset !== null) limit = this.items[i].offset = Math.max(offset, limit);
        }
    }

    private findInsertion(offset: number, place?: number) {
        if (place && this.items.some(item => item.place)) {
            const next = this.items.findIndex(item => (item.place ?? 0) > place);
            return next < 0 ? this.items.length : next;
        }
        const at = this.items.findIndex(item => item.offset !== null && item.offset > offset);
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
(globalThis as any).WrittenTimes = WrittenTimes;
(globalThis as any).ScrollSpace = ScrollSpace;
