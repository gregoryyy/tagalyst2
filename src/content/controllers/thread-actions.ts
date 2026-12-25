/// <reference path="../state/message-meta.ts" />
/**
 * Provides DOM mutations for collapsing/expanding message rows.
 */
class ThreadActions {
    private readonly collapsedKeys = new Set<string>();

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

    /** Collapses again what the site has rendered anew. */
    restoreCollapse(adapter: MessageAdapter) {
        const { element, key } = adapter;
        if (this.collapsedKeys.has(key) && !element.classList.contains('ext-collapsed')) this.applyCollapse(element, true);
    }

    private applyCollapse(el: HTMLElement, collapsed: boolean) {
        const { key } = DomMessageAdapter.for(el);
        if (collapsed) this.collapsedKeys.add(key);
        else this.collapsedKeys.delete(key);
        el.classList.toggle('ext-collapsed', collapsed);
        this.syncCollapseButton(el);
        this.toggleMessageAttachments(el, collapsed);
    }
    
    /**
     * Applies collapse/expand state to every discovered message.
     */
    toggleAll(container: HTMLElement, yes: boolean) {
        const msgs = this.threadDom.enumerateMessages(container);
        for (const m of msgs) this.applyCollapse(m, !!yes);
        this.requestRender();
    }
    
    /**
     * Applies collapse state to the pairs in or outside the focus set. As in the export, a pair
     * is in focus when any of its messages is.
     */
    collapseByFocus(container: HTMLElement, target: 'in' | 'out', collapseState: boolean) {
        if (!focusController.getMatches().length) return;
        for (const pair of this.threadDom.getPairs(container)) {
            if (focusController.isPairFocused(pair) !== (target === 'in')) continue;
            if (pair.query) this.applyCollapse(pair.query, collapseState);
            pair.responses.forEach(el => this.applyCollapse(el, collapseState));
        }
        this.requestRender();
    }

    private getCollapseButton(el: HTMLElement) {
        return el.querySelector<HTMLButtonElement>('.ext-toolbar .ext-collapse');
    }

    private toggleMessageAttachments(el: HTMLElement, collapsed: boolean) {
        const parent = el.parentElement;
        if (!parent) return;
        const toggleNode = (node: Element | null) => {
            if (!node) return;
            if (this.isAttachmentNode(node)) {
                node.classList.toggle('ext-hidden-attachment', collapsed);
            }
        };
        let next = el.nextElementSibling;
        while (next && !Utils.isMessage(next)) {
            toggleNode(next);
            next = next.nextElementSibling;
        }
        let prev = el.previousElementSibling;
        while (prev && !Utils.isMessage(prev)) {
            toggleNode(prev);
            prev = prev.previousElementSibling;
        }
    }

    private isAttachmentNode(node: Element) {
        if (node.querySelector('canvas')) return true;
        const id = node.id || '';
        if (id.startsWith('textdoc-message') || id === 'codemirror') return true;
        if (node.classList?.contains('textdoc-message')) return true;
        if (node.querySelector('.cm-editor')) return true;
        return false;
    }
} // ThreadActions
