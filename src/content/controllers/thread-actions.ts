/// <reference path="../../sites/current.ts" />
/// <reference path="../state/message-meta.ts" />
/**
 * Provides DOM mutations for collapsing/expanding message rows.
 */
class ThreadActions {
    /** By message key, also of messages the site has not loaded or has unloaded. */
    private readonly states = new Map<string, boolean>();
    /** What the buttons did, for messages of this thread that were not known then. */
    private rules: Array<{ target: 'all' | 'in' | 'out'; collapsed: boolean }> = [];
    /** The last message at that time. What comes after it is new and stays open. */
    private endKey: string | null = null;
    private threadId = '';

    constructor(
        private readonly threadDom: ThreadDom,
        private readonly registry: MessageMetaRegistry,
        private readonly requestRender: () => void,
    ) { }
    /**
     * Ensures collapse buttons stay visible when a toolbar is injected.
     */
    updateCollapseVisibility(el: HTMLElement) {
        const btn = this.getCollapseButton(el);
        if (!btn) return;
        btn.style.display = '';
    }

    /**
     * Updates collapse button state/labels to match message classes.
     */
    syncCollapseButton(el: HTMLElement) {
        const btn = this.getCollapseButton(el);
        if (!btn) return;
        const collapsed = el.classList.contains('ext-collapsed');
        btn.textContent = collapsed ? '+' : '−';
        btn.setAttribute('title', collapsed ? 'Expand message' : 'Collapse message');
        btn.setAttribute('aria-label', collapsed ? 'Expand message' : 'Collapse message');
        btn.setAttribute('aria-expanded', String(!collapsed));
    }
    
    /**
     * Toggles the collapsed state for one message block (and optionally its pair).
     */
    collapse(el: HTMLElement, yes: boolean, includePair = true) {
        const collapsed = !!yes;
        this.applyCollapse(el, collapsed);
        if (includePair) {
            const meta = this.registry.get(el);
            const pairIdx = meta?.pairIndex;
            if (typeof pairIdx === 'number') {
                this.registry.forEach((otherMeta, otherEl) => {
                    if (otherEl === el) return;
                    if (otherMeta?.pairIndex === pairIdx) {
                        this.applyCollapse(otherEl, collapsed);
                    }
                });
            }
        }
        this.requestRender();
    }

    /** Call with each thread that is shown. */
    startThread(threadId: string) {
        if (threadId === this.threadId) return;
        this.threadId = threadId;
        this.rules = [];
        this.endKey = null;
    }

    /** Gives what the site has rendered, again or for the first time, the state it should have. */
    restoreCollapse(adapter: MessageAdapter) {
        const { element, key } = adapter;
        if (!this.states.has(key)) this.applyRules(key);
        const collapsed = this.states.get(key) || false;
        if (element.classList.contains('ext-collapsed') !== collapsed) this.applyCollapse(element, collapsed);
    }

    private applyRules(key: string) {
        if (!this.rules.length) return;
        const { items } = threadIndex;
        const at = items.findIndex(item => item.key === key);
        if (at < 0) return;
        if (this.endKey) {
            const end = items.findIndex(item => item.key === this.endKey);
            if (end < 0 || at > end) return;
        }
        const focused = items.some(item => item.pairIndex === items[at].pairIndex && focusController.isItemFocused(item));
        this.rules.forEach(({ target, collapsed }) => {
            if (target === 'all' || focused === (target === 'in')) this.states.set(key, collapsed);
        });
    }

    /** For all messages of the thread, known or not. */
    private applyToThread(container: HTMLElement, target: 'all' | 'in' | 'out', collapsed: boolean) {
        const { items } = threadIndex;
        const focused = new Set(items.filter(item => focusController.isItemFocused(item)).map(item => item.pairIndex));
        this.rules = target === 'all' ? [] : this.rules.filter(rule => rule.target !== target);
        this.rules.push({ target, collapsed });
        this.endKey = threadIndex.endSeen ? items[items.length - 1].key : null;
        items.forEach(({ key, pairIndex }) => {
            if (target === 'all' || focused.has(pairIndex) === (target === 'in')) this.states.set(key, collapsed);
        });
        this.keepPlace(container, () => this.threadDom.enumerateMessages(container).forEach(el => {
            const { key } = DomMessageAdapter.for(el);
            if (target === 'all') this.states.set(key, collapsed);
            this.applyCollapse(el, this.states.get(key) || false);
        }));
        this.requestRender();
    }

    private holding = 0;

    /**
     * The message being read stays where it is, although everything above it changes its height.
     * A site that unloads messages fills the free room in several steps, so hold on until it has
     * settled or the user scrolls.
     */
    private keepPlace(container: HTMLElement, change: () => void) {
        const scroll = new ScrollSpace(ScrollSpace.findScroller(container));
        const edge = scroll.isDocument ? 0 : scroll.el.getBoundingClientRect().top;
        const anchor = this.threadDom.enumerateMessages(container).find(el => el.getBoundingClientRect().bottom > edge + 60);
        if (!anchor) {
            change();
            return;
        }
        const { key } = DomMessageAdapter.for(anchor);
        // The start of a long message may be far above; then its start comes into view.
        const wanted = Math.max(anchor.getBoundingClientRect().top, edge + 8);
        change();
        const place = () => {
            const el = anchor.isConnected ? anchor : this.threadDom.enumerateMessages(container).find(other => DomMessageAdapter.for(other).key === key);
            if (el) return el.getBoundingClientRect().top;
            const offset = threadIndex.get(key)?.offset ?? null;
            return offset === null ? null : edge + offset + scroll.origin - scroll.top;
        };
        const run = ++this.holding;
        const stop = (evt: Event) => { if (evt.isTrusted) this.holding += 1; };
        const events = ['wheel', 'keydown', 'mousedown', 'touchstart'];
        const until = performance.now() + 2500;
        let calm = performance.now();
        const step = () => {
            const now = performance.now();
            if (run === this.holding && container.isConnected) {
                const top = place();
                if (top !== null && Math.abs(top - wanted) > 1) {
                    scroll.scrollTo(scroll.top + top - wanted, 'auto');
                    // At either end of the chat it can't get there.
                    const after = place();
                    if (after === null || Math.abs(after - top) > 1) calm = now;
                }
                if (now < until && now - calm < 900) {
                    requestAnimationFrame(step);
                    return;
                }
            }
            events.forEach(type => window.removeEventListener(type, stop, { capture: true }));
        };
        events.forEach(type => window.addEventListener(type, stop, { capture: true, passive: true }));
        step();
    }

    private applyCollapse(el: HTMLElement, collapsed: boolean) {
        const { key } = DomMessageAdapter.for(el);
        this.states.set(key, collapsed);
        el.classList.toggle('ext-collapsed', collapsed);
        this.syncCollapseButton(el);
        this.toggleMessageAttachments(el, collapsed);
    }
    
    /**
     * Applies collapse/expand state to every discovered message.
     */
    toggleAll(container: HTMLElement, yes: boolean) {
        this.applyToThread(container, 'all', !!yes);
    }
    
    /**
     * Applies collapse state to the pairs in or outside the focus set. As in the export, a pair
     * is in focus when any of its messages is.
     */
    collapseByFocus(container: HTMLElement, target: 'in' | 'out', collapseState: boolean) {
        if (!focusController.getMatches().length) {
            Utils.notify('No message is marked. Star some, choose a tag or search first.');
            return;
        }
        this.applyToThread(container, target, collapseState);
    }

    private getCollapseButton(el: HTMLElement) {
        return el.querySelector<HTMLButtonElement>('.ext-toolbar .ext-collapse');
    }

    private toggleMessageAttachments(el: HTMLElement, collapsed: boolean) {
        const parent = el.parentElement;
        if (!parent) return;
        const toggleNode = (node: Element | null) => {
            if (!node) return;
            if (sitePage.isAttachment(node)) {
                node.classList.toggle('ext-hidden-attachment', collapsed);
            }
        };
        let next = el.nextElementSibling;
        while (next && !sitePage.isMessage(next)) {
            toggleNode(next);
            next = next.nextElementSibling;
        }
        let prev = el.previousElementSibling;
        while (prev && !sitePage.isMessage(prev)) {
            toggleNode(prev);
            prev = prev.previousElementSibling;
        }
    }
} // ThreadActions
