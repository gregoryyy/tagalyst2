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

    /** Call when something inside the message has changed. */
    static invalidate(node: Node) {
        const message = sitePage.closestMessage(node);
        if (message) DomMessageAdapter.cache.delete(message);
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
        const walker = this.element.ownerDocument.createTreeWalker(this.element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
            acceptNode: node => node.nodeType === 1 && ((node as Element).hasAttribute(EXT_ATTR) || (node as Element).localName === 'style')
                ? NodeFilter.FILTER_REJECT
                : NodeFilter.FILTER_ACCEPT,
        });
        let source = '';
        while (walker.nextNode()) {
            if (walker.currentNode.nodeType === 3) source += walker.currentNode.nodeValue;
        }
        this.textCache = Utils.normalizeText(source);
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
