/// <reference path="../../sites/current.ts" />
/// <reference path="../utils.ts" />
/// <reference path="../constants.ts" />
/// <reference path="../../types/domain.d.ts" />
/**
 * Default MessageAdapter implementation built around the site's DOM nodes.
 */
class DomMessageAdapter implements MessageAdapter {
    readonly key: string;
    readonly role: string;
    private textCache: string | null = null;

    private static readonly cache = new WeakMap<HTMLElement, DomMessageAdapter>();

    /** Reuses the adapter, and with it the extracted text, until `invalidate` is called. */
    static for(element: HTMLElement): DomMessageAdapter {
        const cached = DomMessageAdapter.cache.get(element);
        const id = sitePage.messageId(element);
        if (cached && (!id || cached.key === id)) return cached;
        const adapter = new DomMessageAdapter(element);
        DomMessageAdapter.cache.set(element, adapter);
        return adapter;
    }

    /** Call when something has changed. Returns the message it is in, if it is in one. */
    static invalidate(node: Node): HTMLElement | null {
        const message = sitePage.closestMessage(node);
        if (message) DomMessageAdapter.cache.delete(message);
        return message;
    }

    constructor(readonly element: HTMLElement) {
        this.key = sitePage.messageKey(element);
        this.role = sitePage.messageRole(element);
    }

    /**
     * Returns normalized text content without extension UI nodes.
     */
    getText(): string {
        if (this.textCache !== null) return this.textCache;
        const isText = (el: Element) => !el.hasAttribute(EXT_ATTR) && el.localName !== 'style' && !sitePage.isSkipped(el);
        const sources = sitePage.textRoots(this.element).map(root => {
            const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
                acceptNode: node => (node.nodeType === 1 && !isText(node as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
            });
            let source = '';
            while (walker.nextNode()) {
                if (walker.currentNode.nodeType === 3) source += walker.currentNode.nodeValue;
            }
            return source;
        });
        this.textCache = Utils.normalizeText(sources.join(' '));
        return this.textCache;
    }

    /**
     * Indicates whether collapse controls should render for this message.
     */
    shouldShowCollapse(): boolean {
        return true;
    }

    /**
     * Builds the storage key for this message instance.
     */
    storageKey(threadKey: string): string {
        return `${threadKey}:${this.key}`;
    }
} // DomMessageAdapter

/**
 * One user prompt with everything that answers it. An answer can span several messages
 * (reasoning or tool steps before the final one).
 */
class DomPairAdapter implements PairAdapter {
    constructor(
        readonly index: number,
        readonly query: MessageAdapter | null,
        readonly responses: MessageAdapter[] = [],
    ) { }

    /** First answering message, for callers that expect a plain (query, response) pair. */
    get response(): MessageAdapter | null {
        return this.responses[0] || null;
    }

    /**
     * Returns the defined messages, filtering out nulls.
     */
    getMessages(): MessageAdapter[] {
        return this.query ? [this.query, ...this.responses] : [...this.responses];
    }
} // DomPairAdapter

(globalThis as any).DomMessageAdapter = DomMessageAdapter;
(globalThis as any).DomPairAdapter = DomPairAdapter;
