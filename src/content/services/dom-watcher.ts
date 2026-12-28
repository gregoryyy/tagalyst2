/// <reference path="../utils.ts" />
/// <reference path="../../types/globals.d.ts" />

type DomWatcherHandlers = {
    onMutations: () => void;
    /** How long to wait at least before the next `onMutations`, in ms. */
    pause?: () => number;
    /** Called at once for every changed node. */
    onChanged?: (node: Node) => void;
    onNav: () => void;
    /** Called on every URL poll that found no navigation. */
    onTick?: () => void;
    onRootChange?: (prev: HTMLElement | null, next: HTMLElement | null) => void;
};

/**
 * Watches the transcript for site changes and the address for SPA navigation.
 */
class DomWatcher {
    private mutationObserver: MutationObserver | null = null;
    private mutationTimer: number | null = null;
    private lastHref: string = location.href;
    private urlTimer: number | null = null;
    private currentRoot: HTMLElement | null = null;
    private readonly checkUrl = () => {
        if (location.href === this.lastHref) return false;
        this.lastHref = location.href;
        this.handlers.onNav();
        return true;
    };

    constructor(private readonly handlers: DomWatcherHandlers, private readonly mutationDelayMs = 150) { }

    /**
     * Begins observing transcript container mutations. Bursts (streaming answers) are
     * reported at most once per delay.
     */
    watchContainer(container: HTMLElement | null) {
        this.stopMutationObserver();
        const prev = this.currentRoot;
        if (prev !== container) {
            this.currentRoot = container;
            this.handlers.onRootChange?.(prev, container);
        }
        if (!container) return;
        this.mutationObserver = new MutationObserver(records => {
            const external = records.filter(Utils.mutationTouchesExternal);
            external.forEach(record => this.handlers.onChanged?.(record.target));
            if (this.mutationTimer !== null || !external.length) return;
            this.mutationTimer = window.setTimeout(() => {
                this.mutationTimer = null;
                this.handlers.onMutations();
            }, Math.max(this.mutationDelayMs, this.handlers.pause?.() ?? 0));
        });
        this.mutationObserver.observe(container, { childList: true, characterData: true, subtree: true });
    }

    /**
     * Starts SPA URL change detection. Content scripts live in an isolated world, so patching
     * history.pushState would not see the page's calls; the Navigation API does. The poll
     * covers browsers without it.
     */
    watchUrl() {
        this.stopUrlWatch();
        this.lastHref = location.href;
        (window as any).navigation?.addEventListener('currententrychange', this.checkUrl);
        window.addEventListener('popstate', this.checkUrl);
        this.urlTimer = window.setInterval(() => {
            if (!this.checkUrl()) this.handlers.onTick?.();
        }, 800);
    }

    stopMutationObserver() {
        this.mutationObserver?.disconnect();
        this.mutationObserver = null;
        if (this.mutationTimer !== null) clearTimeout(this.mutationTimer);
        this.mutationTimer = null;
    }

    stopUrlWatch() {
        if (this.urlTimer !== null) clearInterval(this.urlTimer);
        this.urlTimer = null;
        (window as any).navigation?.removeEventListener('currententrychange', this.checkUrl);
        window.removeEventListener('popstate', this.checkUrl);
    }

    teardown() {
        this.stopMutationObserver();
        this.stopUrlWatch();
    }
} // DomWatcher

(globalThis as any).DomWatcher = DomWatcher;
