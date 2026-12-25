/// <reference path="../services/shadow-host.ts" />
/// <reference path="../services/thread-index.ts" />

/**
 * Miniature of the thread beside the transcript: prompts, stars, tags, search hits and
 * highlights at their place in the scrollable content. Click, drag or wheel to scroll.
 *
 * Works for chats of any length: marks are thinned out to what fits the bar, scrolling only
 * moves the viewport box, and messages the site has unloaded stay at their last position.
 */
class OverviewRulerController {
    private static readonly MIN_TICK_GAP = 4;
    private static readonly MIN_LABEL_GAP = 12;
    private static readonly MIN_GLYPH_GAP = 8;
    private static readonly MIN_VIEWPORT = 14;
    private static readonly SNAP = 6;

    private root: HTMLElement | null = null;
    private viewportEl: HTMLElement | null = null;
    private layers: Record<'message' | 'highlight' | 'focus', HTMLElement> | null = null;
    private container: HTMLElement | null = null;
    private scroll: ScrollSpace | null = null;
    private scrollTarget: EventTarget | null = null;
    private resizeObserver: ResizeObserver | null = null;
    private expandable = true;
    private layoutFrame: number | null = null;
    private scrollFrame: number | null = null;
    private dragging = false;
    private dragged = false;
    /** Marked messages as laid out, for snapping clicks. */
    private targets: Array<{ y: number; offset: number }> = [];

    constructor(private readonly index: ThreadIndex) { }

    private readonly requestLayout = () => {
        if (this.layoutFrame !== null) return;
        this.layoutFrame = requestAnimationFrame(() => {
            this.layoutFrame = null;
            this.layout();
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

    /** Call after the thread index has changed. */
    update(container: HTMLElement) {
        this.ensure(container);
    }

    reset() {
        this.detach();
        this.endDrag();
        [this.layoutFrame, this.scrollFrame].forEach(id => { if (id !== null) cancelAnimationFrame(id); });
        this.layoutFrame = this.scrollFrame = null;
        this.root?.remove();
        this.root = this.viewportEl = this.layers = null;
        this.targets = [];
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
        } else if (offset !== null) {
            this.scrollToOffset(offset, 'smooth');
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

    private attach(container: HTMLElement) {
        this.detach();
        this.container = container;
        this.scroll = new ScrollSpace(ScrollSpace.findScroller(container));
        this.scrollTarget = this.scroll.isDocument ? window : this.scroll.el;
        this.scrollTarget.addEventListener('scroll', this.onScroll, { passive: true });
        window.addEventListener('resize', this.requestLayout);
        if (typeof ResizeObserver !== 'undefined') {
            // The children catch content that grows without DOM changes, such as images.
            this.resizeObserver = new ResizeObserver(this.requestLayout);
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
        // A reversed scroller grows at the top, so distances from the bottom stay valid.
        const contentHeight = scroll.height;
        const origin = scroll.reversed ? contentHeight : 0;
        const measured = new Map<string, number>();
        for (const item of this.index.items) {
            if (!item.mounted || !item.adapter.element.isConnected) continue;
            const rect = item.adapter.element.getBoundingClientRect();
            measured.set(item.key, scroll.toOffset(rect.top + rect.height / 2) - origin);
        }
        this.index.place(measured);
        const yOf = (offset: number) => Math.min(1, Math.max(0, (offset + origin) / contentHeight)) * trackHeight;

        const highlights = this.highlightMarks(origin);
        root.style.top = `${bounds.top}px`;
        root.style.left = `${container.getBoundingClientRect().left + 8}px`;
        root.style.height = `${trackHeight}px`;
        this.draw(layers.message, this.promptMarks(yOf, trackHeight), 'message');
        this.draw(layers.highlight, OverviewRulerController.thin(highlights.map(mark => ({ ...mark, y: yOf(mark.offset) })), 3), 'highlight');
        this.draw(layers.focus, this.focusMarks(offset => Math.min(trackHeight - 6, Math.max(6, yOf(offset)))), 'focus');
        this.updateViewport();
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
        const track = root.clientHeight;
        const height = Math.max(OverviewRulerController.MIN_VIEWPORT, track * visible / total);
        const ratio = Math.min(1, Math.max(0, scroll.top / (total - visible)));
        viewportEl.style.display = 'block';
        viewportEl.style.height = `${height}px`;
        viewportEl.style.top = `${ratio * (track - height)}px`;
    }

    /** A tick per prompt with its number, as far as the bar has room for them. */
    private promptMarks(yOf: (offset: number) => number, trackHeight: number) {
        const prompts = this.index.items.filter((item, i, all) =>
            item.offset !== null && (i === 0 || all[i - 1].pairIndex !== item.pairIndex));
        const step = OverviewRulerController.labelStep(prompts.length, trackHeight);
        const numbered = this.index.complete;
        const marks: Array<{ y: number; label: string | null }> = [];
        let lastTick = -Infinity;
        let lastLabel = -Infinity;
        for (const item of prompts) {
            const y = yOf(item.offset!);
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

    private focusMarks(yOf: (offset: number) => number) {
        const query = configService.isSearchEnabled() ? focusService.getSearchQuery() : '';
        const selected = new Set(focusService.getTags().map(tag => tag.toLowerCase()));
        const marks: Array<{ y: number; kind: string; offset: number }> = [];
        for (const { value, adapter, offset, key, pairIndex } of this.index.items) {
            if (offset === null) continue;
            const add = (kind: string) => marks.push({ y: yOf(offset), kind, offset });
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
            marker.style.top = `${mark.y}px`;
            marker.dataset.kind = mark.kind || name;
            if (mark.label) marker.dataset.label = mark.label;
            else delete marker.dataset.label;
            if (mark.annotated) marker.dataset.annotated = 'true';
            else delete marker.dataset.annotated;
        });
    }

    /** From below the page header to the end of the composer, always inside the window. */
    private computeBounds(container: HTMLElement) {
        const rect = container.getBoundingClientRect();
        const header = Array.from(document.querySelectorAll<HTMLElement>('#page-header, main header'))
            .find(el => !Utils.closestMessage(el));
        const composer = document.querySelector<HTMLElement>('#prompt-textarea, main form textarea, main form [contenteditable="true"]');
        const headerRect = header?.getBoundingClientRect();
        const composerRect = (composer?.closest('form') || composer)?.getBoundingClientRect();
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
        const target = this.targets.reduce<{ y: number; offset: number } | null>(
            (best, item) => (distance(item) <= OverviewRulerController.SNAP && (!best || distance(item) < distance(best)) ? item : best), null);
        if (target) this.scrollToOffset(target.offset, 'smooth');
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
        this.scroll.scrollTo(ratio * this.scroll.height - this.scroll.viewport / 2, behavior);
    }

    private scrollToOffset(offset: number, behavior: ScrollBehavior) {
        if (!this.scroll) return;
        const origin = this.scroll.reversed ? this.scroll.height : 0;
        this.scroll.scrollTo(offset + origin - this.scroll.viewport / 2, behavior);
    }
} // OverviewRulerController

(globalThis as any).OverviewRulerController = OverviewRulerController;
