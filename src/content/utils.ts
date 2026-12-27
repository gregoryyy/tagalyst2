/// <reference path="./constants.ts" />
/// <reference path="./services/shadow-host.ts" />
/**
 * Grab bag of DOM-safe utilities used throughout the content script.
 */
namespace Utils {
    
    /**
     * Small helper for delaying async flows without blocking the UI thread.
     */
    export function sleep(ms: number) {
        return new Promise<void>(resolve => setTimeout(resolve, ms));
    }

    /**
     * Produces a deterministic 32-bit FNV-1a hash for lightweight keys.
     */
    export function hashString(s: string) {
        let h = 0x811c9dc5;
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
        }
        return ("0000000" + h.toString(16)).slice(-8);
    }

    export function normalizeText(t: string) {
        return (t || "")
            .replace(/\s+/g, " ")
            .replace(/[\u200B-\u200D\uFEFF]/g, "")
            .trim();
    }

    export function placeCaretAtEnd(el: HTMLElement) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        if (!sel) return;
        sel.removeAllRanges();
        sel.addRange(range);
    }

    /**
     * The element an event really came from. Outside the overlay's shadow root, evt.target is
     * only the overlay host.
     */
    export function eventOrigin(evt: Event): Element | null {
        const origin = evt.composedPath?.()[0] ?? evt.target;
        return origin instanceof Element ? origin : null;
    }

    export function mountFloatingEditor(editor: HTMLElement, anchor: HTMLElement): () => void {
        editor.classList.add('ext-floating-editor');
        markExtNode(editor);
        const host = (globalThis as any).shadowHostService;
        if (host && typeof host.append === 'function') {
            host.append(editor);
        } else {
            document.body.appendChild(editor);
        }

        const clamp = (val: number, min: number, max: number) => Math.min(Math.max(val, min), max);

        const update = () => {
            const rect = anchor.getBoundingClientRect();
            const width = Math.min(420, window.innerWidth - 32);
            editor.style.width = `${width}px`;
            const baseTop = rect.top + 16;
            const maxTop = window.innerHeight - editor.offsetHeight - 16;
            const top = clamp(baseTop, 16, maxTop);
            const baseLeft = rect.right - width;
            const left = clamp(baseLeft, 16, window.innerWidth - width - 16);
            editor.style.top = `${top}px`;
            editor.style.left = `${left}px`;
        };

        const onScroll = () => update();
        const onResize = () => update();

        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onResize);
        update();

        return () => {
            window.removeEventListener('scroll', onScroll, true);
            window.removeEventListener('resize', onResize);
            editor.classList.remove('ext-floating-editor');
        };
    }

    /** Shows a short message over the page. */
    export function notify(text: string, action?: { label: string; run(): void }) {
        shadowHostService.removeById('ext-notice');
        const notice = document.createElement('div');
        notice.id = 'ext-notice';
        notice.setAttribute('role', 'status');
        notice.textContent = text;
        markExtNode(notice);
        shadowHostService.append(notice);
        if (action) {
            const button = document.createElement('button');
            button.textContent = action.label;
            button.addEventListener('click', () => { notice.remove(); action.run(); });
            notice.append(button);
        }
        setTimeout(() => notice.remove(), action ? 120000 : 6000);
    }

    /**
     * Flags a DOM node as extension-managed so MutationObservers can ignore it.
     */
    export function markExtNode(el: Element | null) {
        if (el?.setAttribute) {
            el.setAttribute(EXT_ATTR, '1');
        }
    }

    /**
     * Walks up from the provided node to see if any ancestor belongs to the extension.
     */
    export function closestExtNode(node: Node | null) {
        if (!node) return null;
        if (node.nodeType === Node.ELEMENT_NODE && typeof (node as Element).closest === 'function') {
            return (node as Element).closest(`[${EXT_ATTR}]`);
        }
        const parent = node.parentElement;
        if (parent && typeof parent.closest === 'function') {
            return parent.closest(`[${EXT_ATTR}]`);
        }
        return null;
    }

    /**
     * Returns true when the supplied node is part of extension-owned UI.
     */
    export function isExtensionNode(node: Node | null) {
        return !!closestExtNode(node);
    }

    /**
     * Determines whether a mutation record affects host content rather than extension nodes.
     */
    export function mutationTouchesExternal(record: MutationRecord) {
        if (isExtensionNode(record.target)) return false;
        // Our own insertions into site nodes don't count; the site removing our nodes does.
        const added = Array.from(record.addedNodes);
        return !added.length || record.removedNodes.length > 0 || !added.every(isExtensionNode);
    }

    /**
     * Simple debounce helper.
     */
    export function debounce<T extends (...args: any[]) => void>(fn: T, wait = 100): T {
        let t: number | undefined;
        const wrapped = ((...args: any[]) => {
            if (t) clearTimeout(t);
            t = window.setTimeout(() => fn(...args), wait);
        }) as T;
        return wrapped;
    }
} // Utils

/**
 * Keeps work that comes again and again to a share of the time: what takes long, as in a long chat,
 * is done less often. It only counts; the caller decides what to do with the wait.
 */
class Pace {
    private free = 0;
    /** Nothing waits longer than this, in ms. */
    private static readonly MOST = 2000;

    /** `share`: 0.1 for a tenth of the time. */
    constructor(private readonly share: number) { }

    /** How many ms until the next time. */
    get wait() {
        return Math.max(0, this.free - performance.now());
    }

    run<T>(work: () => T): T {
        const start = performance.now();
        try {
            return work();
        } finally {
            this.add(performance.now() - start);
        }
    }

    add(ms: number) {
        const now = performance.now();
        this.free = Math.min(Math.max(this.free, now) + ms * (1 / this.share - 1), now + Pace.MOST);
    }
} // Pace

// Explicitly expose the namespace on globalThis for test side-effects and runtime access.
(globalThis as any).Utils = Utils;
(globalThis as any).Pace = Pace;
