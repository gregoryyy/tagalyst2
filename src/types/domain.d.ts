export {};

declare global {
    /**
     * Basic summary of a message block within the ChatGPT transcript.
     */
    interface MessageAdapter {
        readonly key: string;
        readonly role: string;
        readonly element: HTMLElement;
        getText(): string;
        shouldShowCollapse(): boolean;
        storageKey(threadKey: string): string;
    }

    /**
     * Represents a (query, response) pair for navigation/export logic.
     */
    interface PairAdapter {
        readonly index: number;
        readonly query: MessageAdapter | null;
        readonly response: MessageAdapter | null;
        readonly responses: MessageAdapter[];
        getMessages(): MessageAdapter[];
    }

    /**
     * Adapter responsible for discovering threads + observing DOM changes.
     * For the first refactor pass we expose raw DOM nodes; later this can return the richer adapters above.
     */
    interface ThreadAdapter {
        getTranscriptRoot(): HTMLElement | null;
        getMessages(root: HTMLElement): MessageAdapter[];
        getPairs(root: HTMLElement): PairAdapter[];
        getPromptMessages(root: HTMLElement): MessageAdapter[];
        getNavigationMessages(root: HTMLElement): MessageAdapter[];
        getPairAt(root: HTMLElement, index: number): PairAdapter | null;
        observe(root: HTMLElement, callback: MutationCallback): void;
        disconnect(): void;
    }

    interface PageControls {
        root: HTMLElement;
        focusPrev: HTMLButtonElement | null;
        focusNext: HTMLButtonElement | null;
        collapseNonFocus: HTMLButtonElement | null;
        expandFocus: HTMLButtonElement | null;
        exportFocus: HTMLButtonElement | null;
    }
}
