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
    export function notify(text: string) {
        shadowHostService.removeById('ext-notice');
        const notice = document.createElement('div');
        notice.id = 'ext-notice';
        notice.setAttribute('role', 'status');
        notice.textContent = text;
        markExtNode(notice);
        shadowHostService.append(notice);
        setTimeout(() => notice.remove(), 6000);
    }

    /**
     * Thread part of the storage keys. A chat keeps its key when it moves between projects.
     */
    export function getThreadKey(): string {
        try {
            const u = new URL(location.href);
            const chat = u.pathname.match(/\/c\/([^/]+)/);
            if (chat) return `/c/${chat[1]}`.replace(/\W+/g, "-");
            if (u.pathname && u.pathname.length > 1) return u.pathname.replace(/\W+/g, "-");
        } catch { /* noop */ }
        return hashString(document.title + location.host);
    }

    /*
     * ChatGPT marks messages in one of two ways. Everything that depends on it is here.
     * - data-message-author-role + data-message-id (until autumn 2026, still served to some)
     * - data-chatgpt-search-unit-key="<turn>:user|assistant", with the message id in
     *   data-chatgpt-search-message-ids or, for answers, data-chatgpt-selection-message-id
     */
    const LEGACY_MESSAGE = '[data-message-author-role]';
    const UNIT_MESSAGE = '[data-chatgpt-search-unit-key$=":user"], [data-chatgpt-search-unit-key$=":assistant"]';

    /** Messages in document order, without those of a previous chat that the site keeps hidden. */
    export function findMessages(root: ParentNode): HTMLElement[] {
        const legacy = root.querySelectorAll<HTMLElement>(LEGACY_MESSAGE);
        const found = legacy.length ? legacy : root.querySelectorAll<HTMLElement>(UNIT_MESSAGE);
        return Array.from(found).filter(el =>
            (el as any).checkVisibility?.() !== false || getComputedStyle(el).display === 'contents');
    }

    export function closestMessage(node: Node | null): HTMLElement | null {
        const el = node instanceof Element ? node : node?.parentElement;
        return el?.closest<HTMLElement>(LEGACY_MESSAGE) || el?.closest<HTMLElement>(UNIT_MESSAGE) || null;
    }

    export function isMessage(el: Element) {
        return el.matches(LEGACY_MESSAGE) || el.matches(UNIT_MESSAGE);
    }

    export function getMessageRole(el: Element) {
        return el.getAttribute('data-message-author-role')
            || el.getAttribute('data-chatgpt-search-unit-key')?.split(':').pop()
            || 'unknown';
    }

    /**
     * Returns the DOM-provided message UUID if available.
     */
    export function getMessageId(el: Element | null): string | null {
        if (!el?.getAttribute) return null;
        const own = el.getAttribute('data-message-id');
        if (own) return own;
        const unit = el.getAttribute('data-chatgpt-search-unit-key');
        if (!unit) return null;
        for (const name of ['data-chatgpt-search-message-ids', 'data-message-id', 'data-chatgpt-selection-message-id']) {
            const value = el.getAttribute(name) || el.querySelector(`[${name}]`)?.getAttribute(name);
            const id = value?.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] || value?.split(/[\s,]+/)[0];
            if (id) return id;
        }
        // "fallback-turn-3" counts from what is loaded and changes with it.
        return unit.startsWith('fallback-') ? null : unit;
    }

    /**
     * Stable-ish per-message key derived from ChatGPT IDs or fallback heuristics.
     */
    export function keyForMessage(el: HTMLElement) {
        const domId = getMessageId(el);
        if (domId) return domId;
        const text = normalizeText(el.innerText).slice(0, 4000); // perf cap
        const place = el.hasAttribute('data-chatgpt-search-unit-key')
            ? getMessageRole(el) // the position changes as the site unloads messages
            : Array.prototype.indexOf.call(el.parentElement?.children || [], el);
        return hashString(text + "|" + place);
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

// Explicitly expose the namespace on globalThis for test side-effects and runtime access.
(globalThis as any).Utils = Utils;
