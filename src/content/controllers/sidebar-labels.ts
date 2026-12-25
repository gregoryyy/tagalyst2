/// <reference path="../services/thread-metadata.ts" />
/// <reference path="../services/config.ts" />
/// <reference path="../utils.ts" />

/**
 * Injects badges (star/tags/note/size) into ChatGPT sidebar conversation links.
 * Also the base for other thread lists: subclasses say where links are and how a badge looks.
 */
class SidebarLabelController {
    protected readonly marker: string = 'labels';
    protected readonly linkSelector: string = 'a[href*="/c/"]';
    private root: Element | null = null;
    private observer: MutationObserver | null = null;
    private active = false;
    /** Bumped on stop, so that reads still in flight don't add badges afterwards. */
    private epoch = 0;
    private readonly onVisible = () => { if (document.visibilityState === 'visible') this.refresh(); };

    constructor(private readonly metadata: ThreadMetadataService, private readonly config: ConfigService) { }

    start() {
        if (!this.config.isSidebarLabelsEnabled()) {
            this.stop();
            return;
        }
        const root = this.findRoot();
        if (root && root === this.root) {
            this.refresh();
            return;
        }
        this.stop();
        this.active = true;
        if (!root) return; // checkHealth tries again
        this.root = root;
        this.observer = new MutationObserver(records => {
            if (records.some(Utils.mutationTouchesExternal)) this.refreshSoon();
        });
        this.observer.observe(root, { childList: true, subtree: true });
        document.addEventListener('visibilitychange', this.onVisible);
        this.refresh();
    }

    stop() {
        this.epoch += 1;
        this.root = null;
        this.observer?.disconnect();
        this.observer = null;
        this.active = false;
        document.removeEventListener('visibilitychange', this.onVisible);
        document.querySelectorAll(`[data-ext="${this.marker}"]`).forEach(el => el.remove());
    }

    /** Call regularly: attaches once the list is there, and again when the site has replaced it. */
    checkHealth() {
        if (this.active && (!this.root?.isConnected || this.findRoot() !== this.root)) this.start();
    }

    /** Redraws badges from storage; does nothing while stopped. */
    refresh() {
        if (this.root) this.renderAll(this.root);
    }

    protected findRoot(): Element | null {
        // The page has several navs; the history is the one with chats in it.
        return document.querySelector(`nav ${this.linkSelector}`)?.closest('nav') || null;
    }

    protected renderBadge(badge: HTMLElement, meta: ThreadMetadata) {
        badge.style.cssText = 'margin-left:6px;display:inline-flex;align-items:center;gap:6px;font-size:12px;opacity:.75;';
        const add = (text: string, color?: string) => {
            const span = document.createElement('span');
            span.textContent = text;
            if (color) span.style.color = color;
            badge.appendChild(span);
        };
        if (meta.starred) add('★', '#e3a008');
        if (meta.tags?.length) add(meta.tags.join(', '));
        if (meta.note) add('📝');
        if (meta.length) add(`(${meta.length})`);
    }

    private readonly refreshSoon = Utils.debounce(() => this.refresh(), 150);

    private async renderAll(root: Element) {
        const links = Array.from(root.querySelectorAll<HTMLAnchorElement>(this.linkSelector));
        await Promise.all(links.map(link => this.renderItem(link)));
    }

    private async renderItem(link: HTMLAnchorElement) {
        const epoch = this.epoch;
        const threadId = (link.getAttribute('href') || '').match(/\/c\/([^/?#]+)/)?.[1];
        if (!threadId) return;
        const meta = await this.metadata.read(threadId);
        if (epoch !== this.epoch) return;
        const badge = document.createElement('span');
        badge.dataset.ext = this.marker;
        Utils.markExtNode(badge);
        this.renderBadge(badge, meta);
        const existing = Array.from(link.querySelectorAll<HTMLElement>(`[data-ext="${this.marker}"]`));
        if (existing.length === 1 && existing[0].isEqualNode(badge)) return;
        existing.forEach(node => node.remove());
        if (badge.childNodes.length) link.appendChild(badge);
    }
}

// Expose for tests
(globalThis as any).SidebarLabelController = SidebarLabelController;
