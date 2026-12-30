/// <reference path="../../sites/current.ts" />
/// <reference path="../utils.ts" />
/// <reference path="../dom/thread-dom.ts" />
/// <reference path="../dom/message-adapters.ts" />
/// <reference path="../../types/domain.d.ts" />
/// <reference path="../../types/globals.d.ts" />
/// <reference path="./render-scheduler.ts" />
/// <reference path="./thread-metadata.ts" />
/// <reference path="./transcript.ts" />
/// <reference path="./thread-index.ts" />
/// <reference path="./chat-texts.ts" />
/// <reference path="./known-chat.ts" />
/// <reference path="../state/message-meta.ts" />
/// <reference path="../controllers/toolbar.ts" />
/// <reference path="../controllers/overview-ruler.ts" />
/// <reference path="../controllers/thread-metadata.ts" />
/// <reference path="./config.ts" />
/// <reference path="../state/focus.ts" />

/**
 * Central render loop for thread UI. Coalesces refreshes through a single scheduler
 * and owns render-time state (counts, metadata sync, toolbar injection).
 */
class ThreadRenderService {
    private container: HTMLElement | null = null;
    private threadId: string | null = null;
    private threadKey: string | null = null;
    private threadAdapter: ThreadAdapter | null = null;
    private running = false;
    private queued = false;
    private generation = 0;
    private failures = 0;
    /** For what follows from changes of the page; what the user does is shown at once. */
    readonly pace = new Pace(0.05);
    /** Messages with changes since the last pass; null for changes outside of messages. */
    private readonly changed = new Set<HTMLElement | null>();
    /** The index says what is in the page, apart from `changed`. */
    private upToDate = false;
    private quietTimer: number | null = null;
    /** An answer that hasn't grown for this long is taken as finished. */
    private static readonly QUIET_MS = 1000;
    /** However little changes, the browser draws the page once more, which takes long in a long chat. */
    private static readonly FOLLOW_MS = 1000;
    private followed = -Infinity;
    private static readonly SEARCH_HIGHLIGHT = 'tagalyst-search';

    constructor(
        private readonly scheduler: RenderScheduler,
        private readonly threadDom: ThreadDom,
        private readonly transcriptService: TranscriptService,
        private readonly toolbar: ToolbarController,
        private readonly highlightController: any,
        private readonly overviewRulerController: any,
        private readonly topPanelController: any,
        private readonly focusController: any,
        private readonly focusService: FocusService,
        private readonly configService: ConfigService,
        private readonly storageService: StorageService,
        private readonly messageMetaRegistry: MessageMetaRegistry,
        private readonly threadMetadataService: ThreadMetadataService,
        private readonly threadMetadataController: ThreadMetadataController,
        private readonly threadIndex: ThreadIndex = new ThreadIndex(),
        private readonly chatTexts: ChatTextService | null = null,
        private readonly knownChat: KnownChatService | null = null,
    ) { }

    /**
    * Establishes the current render context and primes the scheduler.
    */
    attach(ctx: { container: HTMLElement; threadId: string; threadKey: string; adapter: ThreadAdapter | null }) {
        this.generation += 1;
        this.container = ctx.container;
        this.threadId = ctx.threadId;
        this.threadKey = ctx.threadKey;
        this.threadAdapter = ctx.adapter;
        this.failures = 0;
        this.upToDate = false;
        this.changed.clear();
        const token = this.generation;
        this.scheduler.setRenderer(() => this.runRender(token));
    }

    /**
     * Clears the current context and any pending work.
     */
    reset() {
        this.generation += 1;
        this.container = null;
        this.threadId = null;
        this.threadKey = null;
        this.threadAdapter = null;
        this.queued = false;
        this.upToDate = false;
        this.changed.clear();
        this.stopQuietTimer();
        this.chatTexts?.reset();
        this.knownChat?.reset();
        this.startCandidate.key = '';
        this.threadIndex.reset();
        this.paintSearch([]);
    }

    noteChange(message: HTMLElement | null) {
        this.changed.add(message);
    }

    /**
     * Call after changes in the page. While an answer is written, only the last message changes, many
     * times a second. Then only what depends on its text is done, once a second, and the whole pass once
     * it is quiet.
     * Returns false if the whole pass is needed now.
     */
    followAnswer(): boolean {
        const [element] = this.changed;
        const { items } = this.threadIndex;
        const last = items[items.length - 1];
        if (!this.upToDate || this.running || this.changed.size !== 1 || !element || !last?.mounted || last.adapter.element !== element) return false;
        // These are places in the text.
        if (this.focusService.getSearchQuery() || last.value.highlights?.length) return false;
        if (this.configService.isNavToolbarEnabled() && !element.querySelector('.ext-toolbar-row')) return false;
        this.stopQuietTimer();
        this.quietTimer = window.setTimeout(() => this.requestRender(), ThreadRenderService.QUIET_MS);
        const start = performance.now();
        if (start - this.followed < ThreadRenderService.FOLLOW_MS) return true;
        const adapter = DomMessageAdapter.for(element);
        // Without an id of the site, the key comes from the text.
        if (adapter.key !== last.key || adapter.role !== last.role) return false;
        this.followed = start;
        this.changed.clear();
        this.threadIndex.grow(adapter);
        this.messageMetaRegistry.update(element, { adapter });
        this.toolbar.updateMessageLength(adapter);
        this.chatTexts?.postpone();
        this.overviewRulerController.follow();
        if (!sitePage.removesMessages) this.pace.add(performance.now() - start);
        return true;
    }

    private stopQuietTimer() {
        if (this.quietTimer !== null) clearTimeout(this.quietTimer);
        this.quietTimer = null;
    }

    /**
     * Queues a render pass via the scheduler.
     */
    requestRender() {
        if (!this.container) return;
        const token = this.generation;
        this.scheduler.request(() => this.runRender(token));
    }

    /**
     * Executes a render immediately (bypassing RAF).
     */
    async renderNow() {
        try {
            await this.runRender(this.generation);
        } catch (err) {
            this.reportRenderError(err, 'renderNow');
        }
    }

    private async runRender(token: number) {
        if (token !== this.generation) return;
        if (!this.container || !this.threadKey) return;
        if (this.running) {
            this.queued = true;
            return;
        }
        this.running = true;
        try {
            do {
                this.queued = false;
                // A new thread may have been attached while this pass was waiting for storage.
                await this.renderOnce(this.generation);
            } while (this.queued);
        } catch (err) {
            this.reportRenderError(err, 'runRender');
            this.queued = false;
        } finally {
            this.running = false;
        }
    }

    private async renderOnce(token: number) {
        if (token !== this.generation) return;
        if (!this.container || !this.threadKey) return;
        let start = performance.now();
        this.stopQuietTimer();
        this.changed.clear();
        this.upToDate = false;
        // Where the site removes messages, none may be missed. There are only a few at a time.
        const count = () => { if (!sitePage.removesMessages) this.pace.add(performance.now() - start); };
        try {
            const transcript = this.transcriptService.buildTranscript(this.container, this.threadAdapter);
            const searchQuery = this.focusService.getSearchQuery();
            const entries = transcript.messages.map(message => ({
                adapter: message.adapter,
                el: message.adapter.element,
                key: message.adapter.storageKey(this.threadKey!),
            }));
            if (!entries.length) return;
            count();
            const chat = await this.storageService.readChat(this.threadKey);
            start = performance.now();
            if (token !== this.generation) return;
            const store: Record<string, MessageValue> = {};
            entries.forEach(({ adapter, key }) => { store[key] = this.storageService.valueOf(chat, adapter); });
            this.updateIndex(entries.map(({ adapter, key }) => ({ adapter, value: store[key] || {} })));
            this.knownChat?.fill(this.threadKey, chat, () => this.requestRender());
            // Without the start of the thread, numbers would be wrong and change on scrolling up.
            const numbered = this.threadIndex.complete;
            const pairIndexes = new Map(this.threadIndex.items.map(item => [item.key, item.pairIndex]));
            const searchRanges: Range[] = [];
            const tagCounts = new Map<string, number>();
            this.messageMetaRegistry.clear();
            const navEnabled = this.configService.isNavToolbarEnabled ? this.configService.isNavToolbarEnabled() : true;
            for (const { adapter: messageAdapter, el, key } of entries) {
                const pairIndex = pairIndexes.get(messageAdapter.key) ?? null;
                if (navEnabled) {
                    this.toolbar.injectToolbar(el, this.threadKey!);
                    this.toolbar.updatePairNumber(messageAdapter, numbered ? pairIndex : null);
                    this.toolbar.updateMessageLength(messageAdapter);
                    this.toolbar.restoreCollapse?.(messageAdapter);
                }
                const value = store[key] || {};
                const meta = { key, value, pairIndex, adapter: messageAdapter };
                this.messageMetaRegistry.update(el, meta);
                const isSearchHit = !!searchQuery && this.focusService.isSearchHit(meta as any, el);
                el.classList.toggle('ext-search-hit', isSearchHit);
                if (isSearchHit) searchRanges.push(...this.findText(el, searchQuery));
                this.toolbar.updateBadges(el, this.threadKey!, value, messageAdapter);
            }
            if (navEnabled) this.toolbar.watch?.(entries.map(({ el }) => el));
            this.threadIndex.items.forEach(({ value }) => value.tags?.forEach(tag => {
                if (tag) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
            }));
            const sortedTags = Array.from(tagCounts.entries())
                .map(([tag, count]) => ({ tag, count }))
                .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
            this.paintSearch(searchRanges);
            if (this.configService.isSearchEnabled() || this.configService.areTagsEnabled()) {
                this.topPanelController.updateTagList(sortedTags);
            }
            this.focusController.refreshButtons();
            this.overviewRulerController.setExpandable(this.configService.doesOverviewExpand());
            if (this.configService.isOverviewEnabled() && entries.length) {
                this.overviewRulerController.update(this.container);
            } else {
                this.overviewRulerController.reset();
            }
            this.topPanelController.updateSearchResultCount();
            this.failures = 0;
            this.upToDate = true;
            this.chatTexts?.schedule(this.threadKey, chat, this.configService.keepsTexts());
            if (this.threadIndex.complete) {
                // Not awaited: what is found shows up with the change in storage.
                this.storageService.relocate(this.threadKey, chat, this.threadIndex.items)
                    .catch(err => console.error('[tagalyst] finding marks failed', err));
            }
            count();
            await this.syncThreadMetadata();
        } catch (err) {
            this.reportRenderError(err, 'renderOnce');
            this.queued = false;
            this.scheduleRetry();
        }
    }

    /** The first message, and since when nothing has come before it. */
    private startCandidate = { key: '', since: 0, timer: 0 };
    private static readonly START_MS = 2000;

    /**
     * A site can fetch older messages only when the user gets to the top. So the top is the start
     * of the chat once nothing more has arrived for a while.
     */
    private isStart(key: string): boolean {
        const known = this.threadIndex.items[0]?.key === key && !this.threadIndex.gaps().includes(key);
        if (known) return true;
        const candidate = this.startCandidate;
        if (candidate.key !== key) {
            clearTimeout(candidate.timer);
            this.startCandidate = {
                key, since: performance.now(),
                timer: window.setTimeout(() => this.requestRender(), ThreadRenderService.START_MS + 50),
            };
            return false;
        }
        return performance.now() - candidate.since >= ThreadRenderService.START_MS;
    }

    /** Tells the index which part of the thread is in the page. */
    private updateIndex(messages: MountedMessage[]) {
        const scroll = new ScrollSpace(ScrollSpace.findScroller(this.container));
        const virtual = sitePage.unloadsMessages(scroll.el);
        // Known to unload messages: demand the edge itself. Otherwise allow for headers and padding.
        const slack = virtual ? 200 : window.innerHeight;
        const first = messages[0].adapter.element.getBoundingClientRect();
        const last = messages[messages.length - 1].adapter.element.getBoundingClientRect();
        const nearTop = scroll.toOffset(first.top) <= slack;
        if (!nearTop) this.startCandidate.key = '';
        this.threadIndex.mergeAll(
            messages.map(message => ({ ...message, place: sitePage.messagePlace(message.adapter.element) })),
            nearTop && (!virtual || this.isStart(messages[0].adapter.key)),
            sitePage.hasMoreBelow(scroll.el) === null ? scroll.height - scroll.toOffset(last.bottom) <= slack : !sitePage.hasMoreBelow(scroll.el),
        );
        if (virtual) this.threadIndex.keepMarkdown();
    }

    private async syncThreadMetadata() {
        if (!this.threadId) return;
        const threadId = this.threadId;
        const { promptCount, charCount } = this.threadIndex;
        const complete = this.threadIndex.complete && this.threadIndex.endSeen;
        const meta = await this.threadMetadataService.update(threadId, stored => {
            // A partly loaded thread only proves a minimum.
            stored.length = complete ? promptCount : Math.max(stored.length || 0, promptCount);
            stored.chars = complete ? charCount : Math.max(stored.chars || 0, charCount);
        });
        if (this.threadId !== threadId) return;
        this.threadMetadataController.render(threadId, meta, complete);
    }

    /**
     * Finds the query in a message, also across inline elements. Returns ranges and leaves the
     * site's nodes alone: replacing text nodes breaks the framework that owns them.
     */
    private findText(el: HTMLElement, query: string): Range[] {
        const nodes: Array<{ node: Text; start: number }> = [];
        let text = '';
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode as Text;
            if (Utils.isExtensionNode(node)) continue;
            nodes.push({ node, start: text.length });
            text += node.data;
        }
        const words = query.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const regex = new RegExp(words.join('\\s+'), 'gi');
        const ranges: Range[] = [];
        let i = 0;
        for (const match of text.matchAll(regex)) {
            const start = match.index!;
            const end = start + match[0].length;
            while (i + 1 < nodes.length && nodes[i + 1].start <= start) i++;
            let j = i;
            while (j + 1 < nodes.length && nodes[j + 1].start < end) j++;
            const range = document.createRange();
            range.setStart(nodes[i].node, start - nodes[i].start);
            range.setEnd(nodes[j].node, end - nodes[j].start);
            ranges.push(range);
        }
        return ranges;
    }

    private paintSearch(ranges: Range[]) {
        const registry = typeof CSS !== 'undefined' ? (CSS as any).highlights : null;
        if (!registry) return;
        if (ranges.length) registry.set(ThreadRenderService.SEARCH_HIGHLIGHT, new (window as any).Highlight(...ranges));
        else registry.delete(ThreadRenderService.SEARCH_HIGHLIGHT);
    }

    /**
     * Reports render-time failures with thread context.
     */
    private reportRenderError(err: any, phase: string) {
        const payload = {
            phase,
            threadId: this.threadId,
            threadKey: this.threadKey,
            message: (err as any)?.message || String(err),
            stack: (err as any)?.stack,
        };
        console.error('[tagalyst][render] error', payload);
    }

    /**
     * Retries once after a failed render. A second failure waits for the next change.
     */
    private scheduleRetry() {
        this.failures += 1;
        if (this.failures > 1) return;
        setTimeout(() => this.requestRender(), 200);
    }
} // ThreadRenderService

(globalThis as any).ThreadRenderService = ThreadRenderService;
/// <reference path="../controllers/toolbar.ts" />
/// <reference path="../controllers/overview-ruler.ts" />
/// <reference path="../state/message-meta.ts" />
/// <reference path="../controllers/thread-metadata.ts" />
/// <reference path="./config.ts" />
