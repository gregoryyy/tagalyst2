/// <reference path="../../sites/current.ts" />
/// <reference path="../services/shadow-host.ts" />
/// <reference path="../services/thread-index.ts" />

/**
 * Miniature of the thread beside the transcript: prompts, stars, tags, search hits and
 * highlights at their place in the scrollable content. Click, drag or wheel to scroll.
 *
 * Works for chats of any length: marks are thinned out to what fits the bar, and scrolling only
 * moves the viewport box. A site that loads parts of a chat keeps changing its idea of the
 * chat's height, so there each message gets a place on the bar once and keeps it. Between
 * places and pixels it converts with the messages that are in the page.
 */
class OverviewRulerController {
    private static readonly MIN_TICK_GAP = 4;
    private static readonly MIN_LABEL_GAP = 12;
    private static readonly MIN_GLYPH_GAP = 8;
    private static readonly MIN_VIEWPORT = 14;
    private static readonly SNAP = 6;
    /** What sites leave free between two messages, roughly, in px. */
    private static readonly MESSAGE_GAP = 40;

    private root: HTMLElement | null = null;
    private viewportEl: HTMLElement | null = null;
    private layers: Record<'message' | 'highlight' | 'focus', HTMLElement> | null = null;
    private container: HTMLElement | null = null;
    private scroll: ScrollSpace | null = null;
    private scrollTarget: EventTarget | null = null;
    private resizeObserver: ResizeObserver | null = null;
    private expandable = true;
    /** Height of the bar inside, in px. */
    private track = 0;
    private layoutFrame: number | null = null;
    private scrollFrame: number | null = null;
    private dragging = false;
    private dragged = false;
    /** Marked messages as laid out, for snapping clicks. */
    private targets: Array<{ y: number; adapter: MessageAdapter }> = [];
    /** By message key, 0 to 1. Empty while the whole chat is in the page: then pixels are exact. */
    private places = new Map<string, number>();
    /** Rises in both: height in the content, 0 to 1 on the bar. */
    private anchors: Array<{ px: number; at: number }> = [];
    /** How far a place may be off before all are set anew. */
    private static readonly TOLERANCE = 0.15;

    /** `whenKept`: resolves when all that was loaded is saved; false if it isn't. */
    constructor(private readonly index: ThreadIndex, private readonly whenKept: () => Promise<boolean> = async () => false) { }

    /** For when the page changes its height, which it does with every line of an answer. */
    private readonly pace = new Pace(0.05);
    private layoutTimer: number | null = null;
    private readonly onResize = () => {
        if (this.layoutFrame !== null || this.layoutTimer !== null) return;
        // Where messages are removed there are few, and their places must be known before they go.
        const wait = sitePage.removesMessages ? 0 : this.pace.wait;
        if (wait > 0) this.layoutTimer = window.setTimeout(this.requestLayout, wait);
        else this.requestLayout();
    };
    private readonly requestLayout = () => {
        if (this.layoutTimer !== null) clearTimeout(this.layoutTimer);
        this.layoutTimer = null;
        this.layoutFrame ??= requestAnimationFrame(() => {
            this.layoutFrame = null;
            this.pace.run(() => this.layout());
        });
    };
    private readonly onScroll = () => {
        if (this.scrollFrame !== null) return;
        this.scrollFrame = requestAnimationFrame(() => {
            this.scrollFrame = null;
            this.updateViewport();
        });
    };
    private readonly onMouseMove = (evt: MouseEvent) => {
        if (!this.dragging) return;
        this.dragged = true;
        this.scrollToRatio(this.ratioAt(evt), 'auto');
    };
    private readonly onMouseUp = () => this.endDrag();

    ensure(container: HTMLElement) {
        if (!this.root?.isConnected) this.build();
        if (this.container !== container) this.attach(container);
        this.requestLayout();
        return this.root!;
    }

    /** Call when a message has got longer. */
    follow() {
        if (this.root?.isConnected) this.requestLayout();
    }

    /** Call after the thread index has changed. */
    update(container: HTMLElement) {
        this.ensure(container);
    }

    reset() {
        this.detach();
        this.endDrag();
        [this.layoutFrame, this.scrollFrame].forEach(id => { if (id !== null) cancelAnimationFrame(id); });
        if (this.layoutTimer !== null) clearTimeout(this.layoutTimer);
        this.layoutFrame = this.scrollFrame = this.layoutTimer = null;
        this.root?.remove();
        this.root = this.viewportEl = this.layers = null;
        this.track = 0;
        this.targets = [];
        this.places.clear();
        this.anchors = [];
    }

    setExpandable(enabled: boolean) {
        this.expandable = enabled;
        this.root?.classList.toggle('ext-overview-expandable', enabled);
    }

    /** Scrolls to a message, also when the site has unloaded it. */
    scrollToMessage(adapter: MessageAdapter) {
        const el = adapter.element;
        const offset = this.index.get(adapter.key)?.offset ?? null;
        if (el.isConnected) {
            const row = el.querySelector<HTMLElement>('.ext-toolbar-row');
            (row || el).scrollIntoView({ behavior: 'smooth', block: row ? 'start' : 'center' });
        } else if (offset !== null && !this.places.size) {
            this.scrollToOffset(offset, 'smooth');
        } else if (this.container) {
            const at = this.index.items.findIndex(item => item.key === adapter.key);
            const ranks = Object.fromEntries(this.index.items.map((item, i) => [item.key, i - at]));
            jumpService.goTo({ keys: [adapter.key], ranks }, this.container).catch(err => console.error('[tagalyst] jump failed', err));
        }
    }

    private build() {
        this.root?.remove();
        const make = (className: string, parent: HTMLElement) => {
            const el = document.createElement('div');
            el.className = className;
            parent.appendChild(el);
            return el;
        };
        const root = document.createElement('div');
        root.id = 'ext-overview-ruler';
        const track = make('ext-overview-ruler-track', root);
        const lanes = make('ext-overview-lanes', track);
        const load = document.createElement('button');
        load.className = 'ext-overview-load';
        load.textContent = '#';
        load.title = 'Load the whole chat once to number its prompts';
        load.setAttribute('aria-label', load.title);
        ['mousedown', 'click'].forEach(type => load.addEventListener(type, evt => evt.stopPropagation()));
        load.addEventListener('click', () => this.loadAll());
        root.appendChild(load);
        ['message', 'star', 'tag', 'search'].forEach(kind => make(`ext-overview-lane ext-overview-lane--${kind}`, lanes));
        this.layers = {
            message: make('ext-overview-marker-layer ext-overview-marker-layer--messages', track),
            highlight: make('ext-overview-marker-layer ext-overview-marker-layer--highlights', track),
            focus: make('ext-overview-marker-layer ext-overview-marker-layer--focus', track),
        };
        this.viewportEl = make('ext-ruler-viewport', track);
        root.addEventListener('click', evt => this.onClick(evt));
        root.addEventListener('mousedown', evt => this.onMouseDown(evt));
        root.addEventListener('wheel', evt => this.onWheel(evt), { passive: false });
        Utils.markExtNode(root);
        shadowHostService.append(root);
        this.root = root;
        this.setExpandable(this.expandable);
    }

    private async loadAll() {
        if (!this.container) return;
        const say = (count: number) => Utils.notify(`Loading the whole chat… ${count} messages. Scroll or press a key to stop.`);
        say(this.index.items.length);
        await jumpService.loadAll(this.container, say);
        if (!this.index.complete) {
            Utils.notify('Stopped before the start of the chat, so the prompts have no numbers yet.');
            return;
        }
        const all = `The chat has ${this.index.promptCount} prompts.`;
        Utils.notify(all);
        // Say so only when it is true: a tab closed before that would lose the numbers.
        if (await this.whenKept()) Utils.notify(`${all} Their numbers are kept for the next visit.`);
    }

    private attach(container: HTMLElement) {
        this.detach();
        this.container = container;
        this.scroll = new ScrollSpace(ScrollSpace.findScroller(container));
        this.scrollTarget = this.scroll.isDocument ? window : this.scroll.el;
        this.scrollTarget.addEventListener('scroll', this.onScroll, { passive: true });
        window.addEventListener('resize', this.requestLayout);
        if (typeof ResizeObserver !== 'undefined') {
            // The children catch content that grows without DOM changes, such as images.
            this.resizeObserver = new ResizeObserver(this.onResize);
            [container, ...Array.from(container.children)].forEach(el => this.resizeObserver!.observe(el));
        }
    }

    private detach() {
        this.scrollTarget?.removeEventListener('scroll', this.onScroll);
        window.removeEventListener('resize', this.requestLayout);
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
        this.scrollTarget = null;
        this.scroll = null;
        this.container = null;
    }

    private layout() {
        const { root, container, scroll, layers } = this;
        if (!root || !container?.isConnected || !scroll || !layers) return;

        const bounds = this.computeBounds(container);
        const trackHeight = bounds.bottom - bounds.top;
        const contentHeight = scroll.height;
        const { origin } = scroll;
        this.index.place(this.index.measureOffsets(scroll));
        this.arrange(contentHeight, origin);
        const yOf = (item: IndexedMessage) => (this.places.get(item.key) ?? this.toBar(item.offset! + origin)) * trackHeight;
        root.classList.toggle('ext-overview-unnumbered', !this.index.complete);

        const highlights = this.highlightMarks(origin);
        const box = { top: bounds.top, left: container.getBoundingClientRect().left + 8, height: trackHeight };
        let moved = !this.track;
        Object.entries(box).forEach(([name, value]) => {
            const wanted = OverviewRulerController.px(value);
            if (root.style.getPropertyValue(name) === wanted) return;
            root.style.setProperty(name, wanted);
            moved = true;
        });
        // Each question for a size after a change makes the browser lay out the whole chat, so all come first.
        if (moved) this.track = root.clientHeight;
        this.updateViewport();
        this.draw(layers.message, this.promptMarks(yOf, trackHeight), 'message');
        this.draw(layers.highlight, OverviewRulerController.thin(highlights.map(mark => ({ ...mark, y: this.toBar(mark.offset + origin) * trackHeight })), 3), 'highlight');
        this.draw(layers.focus, this.focusMarks(item => Math.min(trackHeight - 6, Math.max(6, yOf(item)))), 'focus');
    }

    /** Gives new messages a place, and prepares the conversion between content and bar. */
    private arrange(height: number, origin: number) {
        const { items, complete } = this.index;
        const clamp = (value: number) => Math.min(1, Math.max(0, value));
        if (complete && items.every(item => item.mounted)) {
            this.places.clear();
            this.anchors = [{ px: 0, at: 0 }, { px: height, at: 1 }];
            return;
        }
        const ideal = this.idealPlaces(height, origin);
        const old = this.places;
        const places = new Map<string, number>();
        let previous = { ideal: 0, at: 0 };
        for (let i = 0; i < items.length; i++) {
            const known = old.get(items[i].key);
            if (known !== undefined) {
                places.set(items[i].key, known);
                previous = { ideal: ideal[i], at: known };
                continue;
            }
            // New ones share the room between their neighbours; those keep their places.
            let j = i;
            while (j < items.length && !old.has(items[j].key)) j++;
            const next = j < items.length ? { ideal: ideal[j], at: old.get(items[j].key)! } : { ideal: 1, at: 1 };
            const span = next.ideal - previous.ideal;
            for (let k = i; k < j; k++) {
                const part = span > 0 ? clamp((ideal[k] - previous.ideal) / span) : (k - i + 1) / (j - i + 1);
                places.set(items[k].key, previous.at + part * (next.at - previous.at));
            }
            i = j - 1;
        }
        let last = 0;
        const off = items.reduce((most, { key }, i) => {
            const at = places.get(key)!;
            const wrong = at < last ? 1 : Math.abs(at - ideal[i]);
            last = at;
            return Math.max(most, wrong);
        }, 0);
        this.places = off > OverviewRulerController.TOLERANCE ? new Map(items.map(({ key }, i) => [key, ideal[i]])) : places;

        this.anchors = [{ px: 0, at: 0 }];
        items.forEach(({ key, offset }) => {
            if (offset === null) return;
            const before = this.anchors[this.anchors.length - 1];
            const px = offset + origin;
            const at = this.places.get(key)!;
            if (px > before.px && at > before.at && px < height && at < 1) this.anchors.push({ px, at });
        });
        this.anchors.push({ px: height, at: 1 });
    }

    /**
     * If all messages are known, by their heights, which the library keeps from earlier visits and
     * which do not depend on what is in the page. Otherwise by the site's idea of the height.
     */
    private idealPlaces(height: number, origin: number): number[] {
        const { items, complete } = this.index;
        if (!complete) {
            let last = 0;
            return items.map(({ offset }) => (last = offset === null ? last : Math.max(last, Math.min(1, (offset + origin) / height))));
        }
        const weights = this.index.heights().map(height => height + OverviewRulerController.MESSAGE_GAP);
        const all = weights.reduce((sum, weight) => sum + weight, 0);
        let sum = 0;
        return weights.map(weight => { sum += weight; return (sum - weight / 2) / all; });
    }

    private convert(value: number, from: 'px' | 'at', to: 'px' | 'at') {
        const i = Math.max(1, this.anchors.findIndex(anchor => anchor[from] >= value));
        const [a, b] = [this.anchors[i - 1], this.anchors[i]];
        if (!a || !b) return 0;
        return a[to] + Math.min(1, Math.max(0, (value - a[from]) / Math.max(1e-9, b[from] - a[from]))) * (b[to] - a[to]);
    }

    private toBar(px: number) {
        return this.convert(Math.min(px, this.anchors[this.anchors.length - 1]?.px ?? px), 'px', 'at');
    }

    private updateViewport() {
        const { viewportEl, scroll, root } = this;
        if (!viewportEl || !scroll || !root) return;
        const total = scroll.height;
        const visible = scroll.viewport;
        if (visible >= total - 1) {
            viewportEl.style.display = 'none';
            return;
        }
        const { track } = this;
        const from = this.toBar(scroll.top) * track;
        const to = this.toBar(scroll.top + visible) * track;
        const height = Math.max(OverviewRulerController.MIN_VIEWPORT, to - from);
        const room = track - (to - from);
        const ratio = room > 0 ? Math.min(1, Math.max(0, from / room)) : 0;
        viewportEl.style.display = 'block';
        const wanted = `${Math.round(height)}px`;
        if (viewportEl.style.height !== wanted) viewportEl.style.height = wanted;
        // Not `top`: with that, each step of scrolling makes the browser lay out and paint the page again.
        viewportEl.style.transform = `translateY(${OverviewRulerController.px(ratio * (track - height))})`;
    }

    /** A tick per prompt with its number, as far as the bar has room for them. */
    private promptMarks(yOf: (item: IndexedMessage) => number, trackHeight: number) {
        const prompts = this.index.items.filter((item, i, all) =>
            (item.offset !== null || this.places.size) && (i === 0 || all[i - 1].pairIndex !== item.pairIndex));
        const step = OverviewRulerController.labelStep(prompts.length, trackHeight);
        const numbered = this.index.complete;
        const marks: Array<{ y: number; label: string | null }> = [];
        let lastTick = -Infinity;
        let lastLabel = -Infinity;
        for (const item of prompts) {
            const y = yOf(item);
            const number = item.pairIndex + 1;
            const label = numbered && number % step === 0 && y - lastLabel >= OverviewRulerController.MIN_LABEL_GAP;
            if (!label && y - lastTick < OverviewRulerController.MIN_TICK_GAP) continue;
            marks.push({ y, label: label ? String(number) : null });
            lastTick = y;
            if (label) lastLabel = y;
        }
        return marks;
    }

    private static labelStep(count: number, trackHeight: number) {
        const fits = Math.max(1, Math.floor(trackHeight / OverviewRulerController.MIN_LABEL_GAP));
        for (let unit = 1; ; unit *= 10) {
            for (const step of [unit, 2 * unit, 5 * unit]) {
                if (count / step <= fits) return step;
            }
        }
    }

    private focusMarks(yOf: (item: IndexedMessage) => number) {
        const query = configService.isSearchEnabled() ? focusService.getSearchQuery() : '';
        const selected = new Set(focusService.getTags().map(tag => tag.toLowerCase()));
        const marks: Array<{ y: number; kind: string; adapter: MessageAdapter }> = [];
        for (const item of this.index.items) {
            const { value, adapter, offset, key, pairIndex } = item;
            if (offset === null && !this.places.size) continue;
            const add = (kind: string) => marks.push({ y: yOf(item), kind, adapter });
            if (value.starred) add('star');
            if (value.tags?.some(tag => selected.has(tag.toLowerCase()))) add('tag');
            if (query && focusService.isSearchHit({ key, value, adapter, pairIndex }, adapter.element)) add('search');
        }
        this.targets = marks;
        return ['star', 'tag', 'search'].flatMap(kind =>
            OverviewRulerController.thin(marks.filter(mark => mark.kind === kind), OverviewRulerController.MIN_GLYPH_GAP));
    }

    private highlightMarks(origin: number) {
        const marks: Array<{ offset: number; annotated: boolean }> = [];
        for (const { value, adapter, mounted, offset } of this.index.items) {
            if (!value.highlights?.length) continue;
            const ranges = mounted ? highlightController.getRanges(adapter) : [];
            if (ranges.length) {
                ranges.forEach(({ range, annotation }) => {
                    const rect = range.getBoundingClientRect();
                    marks.push({ offset: this.scroll!.toOffset(rect.top + rect.height / 2) - origin, annotated: !!annotation });
                });
            } else if (offset !== null) {
                marks.push({ offset, annotated: value.highlights.some(entry => !!entry.annotation) });
            }
        }
        return marks;
    }

    /** As the browser writes it, so that it can be compared. */
    private static px(value: number) {
        return `${Math.round(value * 10) / 10}px`;
    }

    /** Drops marks that would overlap the one before. */
    private static thin<T extends { y: number }>(marks: T[], gap: number): T[] {
        let last = -Infinity;
        return marks.sort((a, b) => a.y - b.y).filter(mark => {
            if (mark.y - last < gap) return false;
            last = mark.y;
            return true;
        });
    }

    private draw(layer: HTMLElement, marks: Array<{ y: number; label?: string | null; kind?: string; annotated?: boolean }>, name: string) {
        while (layer.children.length > marks.length) layer.lastElementChild!.remove();
        while (layer.children.length < marks.length) {
            const marker = document.createElement('div');
            marker.className = `ext-overview-marker ext-overview-marker--${name}`;
            layer.appendChild(marker);
        }
        marks.forEach((mark, i) => {
            const marker = layer.children[i] as HTMLElement;
            // In a long chat an answer moves the marks by less than can be seen.
            if (!(Math.abs(parseFloat(marker.style.top) - mark.y) < 0.5)) marker.style.top = OverviewRulerController.px(mark.y);
            const facts = { kind: mark.kind || name, label: mark.label || undefined, annotated: mark.annotated ? 'true' : undefined };
            Object.entries(facts).forEach(([name, value]) => {
                if (marker.dataset[name] === value) return;
                if (value === undefined) delete marker.dataset[name];
                else marker.dataset[name] = value;
            });
        });
    }

    /** From below the page header to the end of the composer, always inside the window. */
    private computeBounds(container: HTMLElement) {
        const rect = container.getBoundingClientRect();
        const headerRect = sitePage.pageHeader()?.getBoundingClientRect();
        const composerRect = sitePage.composer()?.getBoundingClientRect();
        const top = Math.max(rect.top, headerRect?.height ? headerRect.bottom : 0, 0) + 4;
        const bottom = Math.min(composerRect?.height ? composerRect.bottom : rect.bottom, window.innerHeight) - 4;
        return { top, bottom: Math.max(bottom, top + 24) };
    }

    private onClick(evt: MouseEvent) {
        if (this.dragged) {
            this.dragged = false;
            return;
        }
        // On a long chat a pixel is several screens, so a click near a mark means the mark.
        const y = evt.clientY - this.root!.getBoundingClientRect().top;
        const distance = (target: { y: number }) => Math.abs(target.y - y);
        const target = this.targets.reduce<{ y: number; adapter: MessageAdapter } | null>(
            (best, item) => (distance(item) <= OverviewRulerController.SNAP && (!best || distance(item) < distance(best)) ? item : best), null);
        if (target) this.scrollToMessage(target.adapter);
        else this.scrollToRatio(this.ratioAt(evt), 'smooth');
    }

    private onMouseDown(evt: MouseEvent) {
        if (evt.button !== 0) return;
        evt.preventDefault();
        evt.stopPropagation();
        this.dragging = true;
        this.dragged = false;
        document.addEventListener('mousemove', this.onMouseMove, true);
        document.addEventListener('mouseup', this.onMouseUp, true);
    }

    private endDrag() {
        this.dragging = false;
        document.removeEventListener('mousemove', this.onMouseMove, true);
        document.removeEventListener('mouseup', this.onMouseUp, true);
    }

    private onWheel(evt: WheelEvent) {
        if (!this.scroll) return;
        evt.preventDefault();
        evt.stopPropagation();
        const unit = evt.deltaMode === 2 ? window.innerHeight : evt.deltaMode === 1 ? 16 : 1;
        this.scroll.el.scrollBy({ top: evt.deltaY * unit, behavior: 'auto' });
    }

    private ratioAt(evt: MouseEvent) {
        const rect = this.root!.getBoundingClientRect();
        return Math.min(1, Math.max(0, (evt.clientY - rect.top) / Math.max(1, rect.height)));
    }

    /** Centers the point of the thread that the bar shows at this height. */
    private scrollToRatio(ratio: number, behavior: ScrollBehavior) {
        if (!this.scroll) return;
        this.scroll.scrollTo(this.convert(ratio, 'at', 'px') - this.scroll.viewport / 2, behavior);
    }

    private scrollToOffset(offset: number, behavior: ScrollBehavior) {
        if (!this.scroll) return;
        this.scroll.scrollTo(offset + this.scroll.origin - this.scroll.viewport / 2, behavior);
    }
} // OverviewRulerController

(globalThis as any).OverviewRulerController = OverviewRulerController;
