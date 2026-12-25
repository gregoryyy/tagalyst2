/// <reference path="../../sites/current.ts" />
/// <reference path="../utils.ts" />
/// <reference path="../constants.ts" />
/// <reference path="../../types/domain.d.ts" />
/// <reference path="../../types/globals.d.ts" />
/// <reference path="./message-adapters.ts" />
/// <reference path="../services/thread-index.ts" />
/**
 * Provides DOM traversal helpers abstracted behind the ThreadAdapter interface.
 */
class ThreadDom {
    constructor(private readonly adapterProvider: () => ThreadAdapter | null = () => null) { }

    /**
     * Locates the main scrollable transcript container.
     */
    findTranscriptRoot(): HTMLElement {
        return this.adapterProvider()?.getTranscriptRoot() ?? ThreadDom.defaultFindTranscriptRoot();
    }

    /**
     * Returns DOM message elements within the provided root.
     */
    enumerateMessages(root: HTMLElement): HTMLElement[] {
        const adapter = this.adapterProvider();
        if (adapter) {
            return adapter.getMessages(root).map(message => message.element);
        }
        return ThreadDom.defaultEnumerateMessages(root);
    }

    /**
     * Builds prompt/response pairs from the current transcript.
     */
    getPairs(root: HTMLElement): TagalystPair[] {
        const adapter = this.adapterProvider();
        if (adapter) return adapter.getPairs(root).map(ThreadDom.toTagalystPair);
        return ThreadDom.defaultGetPairs(root);
    }

    /**
     * Returns nodes considered to be user prompts for navigation.
     */
    getPromptNodes(root: HTMLElement): HTMLElement[] {
        const adapter = this.adapterProvider();
        if (adapter) return adapter.getPromptMessages(root).map(ad => ad.element);
        return ThreadDom.defaultGetPromptNodes(root);
    }

    /**
     * Returns nodes used for focus navigation (prompts or fallback messages).
     */
    getNavigationNodes(root: HTMLElement): HTMLElement[] {
        const adapter = this.adapterProvider();
        if (adapter) return adapter.getNavigationMessages(root).map(ad => ad.element);
        return ThreadDom.defaultGetNavigationNodes(root);
    }

    /**
     * Returns the nth prompt/response pair.
     */
    getPair(root: HTMLElement, idx: number): TagalystPair | null {
        const adapter = this.adapterProvider();
        if (adapter) {
            const pair = adapter.getPairAt(root, idx);
            return pair ? ThreadDom.toTagalystPair(pair) : null;
        }
        return ThreadDom.defaultGetPair(root, idx);
    }

    /**
     * Builds pair adapters from a flat list of MessageAdapters.
     */
    buildPairAdaptersFromMessages(messages: MessageAdapter[]): DomPairAdapter[] {
        return ThreadDom.buildDomPairAdaptersFromMessages(messages);
    }

    /**
     * The scroll container around the messages, or the page's main part while there are none (or no scroller).
     * Must contain every message: ownership checks, observers, and the ruler depend on it.
     */
    static defaultFindTranscriptRoot(): HTMLElement {
        const content = sitePage.contentRoot();
        const message = sitePage.findMessages(content)[0] || sitePage.findMessages(document)[0];
        return ScrollSpace.findScroller(message?.parentElement || null) || content;
    }

    static defaultEnumerateMessages(root: HTMLElement): HTMLElement[] {
        return sitePage.findMessages(root);
    }

    static defaultGetPairs(root: HTMLElement): TagalystPair[] {
        return ThreadDom.buildDomPairAdaptersFromMessages(
            ThreadDom.defaultEnumerateMessages(root).map(el => DomMessageAdapter.for(el)),
        ).map(ThreadDom.toTagalystPair);
    }

    static defaultGetPromptNodes(root: HTMLElement): HTMLElement[] {
        return ThreadDom.defaultGetPairs(root).map(p => p.query).filter(Boolean) as HTMLElement[];
    }

    static defaultGetNavigationNodes(root: HTMLElement): HTMLElement[] {
        const prompts = ThreadDom.defaultGetPromptNodes(root);
        if (prompts.length) return prompts;
        return ThreadDom.defaultEnumerateMessages(root);
    }

    static defaultGetPair(root: HTMLElement, idx: number): TagalystPair | null {
        if (idx < 0) return null;
        return ThreadDom.defaultGetPairs(root)[idx] || null;
    }

    static toTagalystPair(pair: PairAdapter): TagalystPair {
        const queryEl = pair.query?.element || null;
        const responseEl = pair.response?.element || null;
        return {
            query: queryEl,
            response: responseEl,
            responses: pair.responses.map(message => message.element),
            queryId: queryEl ? sitePage.messageId(queryEl) : null,
            responseId: responseEl ? sitePage.messageId(responseEl) : null,
        };
    }

    /** Starts a pair at every user message; whatever follows until the next one answers it. */
    static buildDomPairAdaptersFromMessages(messages: MessageAdapter[]): DomPairAdapter[] {
        const pairs: DomPairAdapter[] = [];
        messages.forEach(message => {
            if (message.role === 'user') {
                pairs.push(new DomPairAdapter(pairs.length, message));
                return;
            }
            if (!pairs.length) pairs.push(new DomPairAdapter(0, null));
            pairs[pairs.length - 1].responses.push(message);
        });
        return pairs;
    }
} // ThreadDom

(globalThis as any).ThreadDom = ThreadDom;
