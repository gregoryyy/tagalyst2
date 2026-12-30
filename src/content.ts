/// <reference path="./types/domain.d.ts" />
/// <reference path="./types/globals.d.ts" />
/// <reference path="./content/markdown.ts" />
/// <reference path="./content/state/message-meta.ts" />
/// <reference path="./content/state/focus.ts" />
/// <reference path="./content/dom/message-adapters.ts" />
/// <reference path="./content/dom/thread-dom.ts" />
/// <reference path="./content/controllers/keyboard.ts" />
/// <reference path="./content/services/thread-metadata.ts" />
/// <reference path="./content/controllers/thread-metadata.ts" />
/// <reference path="./content/controllers/sidebar-labels.ts" />
/// <reference path="./content/controllers/project-list-labels.ts" />
/// <reference path="./content/services/thread-renderer.ts" />
/// <reference path="./content/services/transcript.ts" />
/// <reference path="./content/services/thread-index.ts" />
/// <reference path="./sites/current.ts" />
/// <reference path="./content/services/dom-watcher.ts" />
/// <reference path="./content/services/page-health.ts" />
/// <reference path="./content/services/appearance.ts" />
/// <reference path="./content/services/ask.ts" />
/// <reference path="./content/services/reading.ts" />

/**
 * Tagalyst 2 — content script (MV3)
 * - Defensive discovery with MutationObserver
 * - Non-destructive overlays (no reparenting site nodes)
 * - Local persistence via chrome.storage
 */
shadowHostService.boot();
const storageService = new StorageService(adapter => exportController.messageMarkdown(adapter));

const messageMetaRegistry = new MessageMetaRegistry();

type ActiveEditor = {
    message: HTMLElement;
    cleanup: () => void;
};

const renderScheduler = new RenderScheduler();
const configService = new ConfigService(storageService, renderScheduler);
const focusService = new FocusService(configService);
const exportController = new ExportController();
const threadIndex = new ThreadIndex(adapter => exportController.messageMarkdown(adapter));
const focusController = new FocusController(focusService, messageMetaRegistry, threadIndex);

let threadRenderServiceRef: ThreadRenderService | null = null;
const requestRender = () => { threadRenderServiceRef?.requestRender(); };

const topPanelController = new TopPanelController(focusService, configService, focusController, requestRender);
const overviewRulerController = new OverviewRulerController(threadIndex, () => chatTextService.whenWhole());
focusController.attachSelectionSync(() => {
    topPanelController.syncSelectionUI();
    topPanelController.updateSearchResultCount();
    requestRender();
});

const editorController = new EditorController(storageService);
const threadMetadataService = new ThreadMetadataService(storageService);
const threadMetadataController = new ThreadMetadataController(threadMetadataService, editorController);
const sidebarLabelController = new SidebarLabelController(threadMetadataService, configService);
const projectListLabelController = new ProjectListLabelController(threadMetadataService, configService);
const threadDom = new ThreadDom();
const highlightController = new HighlightController(storageService);
const threadActions = new ThreadActions(threadDom, messageMetaRegistry, requestRender);
const transcriptService = new TranscriptService(threadDom);

const toolbarController = new ToolbarController({
    focusService,
    focusController,
    storageService,
    editorController,
    threadDom,
    threadActions,
    highlightController,
    overviewRulerController,
});
const keyboardController = new KeyboardController({
    threadDom,
    focusService,
    focusController,
    threadActions,
    exportController,
    storageService,
    messageMetaRegistry,
    topPanelController,
    requestRender,
    scrollToMessage: adapter => overviewRulerController.scrollToMessage(adapter),
});
const chatTextService = new ChatTextService(storageService, threadIndex);
const threadRenderService = new ThreadRenderService(
    renderScheduler,
    threadDom,
    transcriptService,
    toolbarController,
    highlightController,
    overviewRulerController,
    topPanelController,
    focusController,
    focusService,
    configService,
    storageService,
    messageMetaRegistry,
    threadMetadataService,
    threadMetadataController,
    threadIndex,
    chatTextService,
    new KnownChatService(storageService, threadIndex),
);
threadRenderServiceRef = threadRenderService;

/**
 * Owns the thread UI for the current URL. There is one way in (mount) and one way out
 * (unmount); every URL change or loss of the transcript goes through both.
 */
class PageController {
    private container: HTMLElement | null = null;
    private threadId = '';
    private threadKey = '';
    /** First message of the last mounted thread, to recognise content left over after a route change. */
    private firstMessageId: string | null = null;
    private run = 0;
    private readonly pollMs = 100;
    private readonly healthPace = new Pace(0.005, 10000);
    /** Routes can change while the content stays (thread moved to a project); accept it after this. */
    private readonly staleLimitMs = 3000;

    async sync(): Promise<void> {
        const run = ++this.run;
        const previousId = this.threadId;
        const linked = this.linkedElsewhere;
        this.linkedElsewhere = null;
        this.unmount();
        sitePage.reset();
        pageHealthService.restart();
        await configService.load();
        if (run !== this.run) return;

        const kind = sitePage.kind();
        sidebarLabelController.start();
        if (kind === 'project') projectListLabelController.start();
        else projectListLabelController.stop();
        if (kind !== 'chat') {
            this.threadId = '';
            this.firstMessageId = null;
            this.noteLinks();
            return;
        }

        const threadId = sitePage.chatId()!;
        const container = await this.waitForMessages(run, threadId !== previousId);
        if (!container) return;
        this.mount(container, threadId);
        // From the start page to a chat it had no link to: that chat has just been started there.
        threadIndex.written.start(threadId, !!linked && !linked.has(threadId));
        await threadRenderService.renderNow();
        const target = await storageService.takeJump(sitePage.threadKey(threadId));
        if (target && run === this.run) this.jumpTo(target);
    }

    /** Shows or removes each optional surface according to the config. */
    applySurfaces() {
        const container = this.container;
        if (!container) return;
        if (configService.isSearchEnabled() || configService.areTagsEnabled()) {
            topPanelController.ensurePanels();
            topPanelController.updateConfigUI();
        } else {
            topPanelController.getElement()?.remove();
            topPanelController.reset();
        }
        if (configService.isOverviewEnabled()) {
            overviewRulerController.ensure(container);
            overviewRulerController.setExpandable(configService.doesOverviewExpand());
        } else {
            overviewRulerController.reset();
        }
        if (configService.isNavToolbarEnabled()) {
            toolbarController.ensurePageControls(container, this.threadKey);
        } else {
            toolbarController.removeAll();
        }
        this.ensureMetadataHeader();
        panelRoom.update();
        requestRender();
    }

    onContentChange() {
        if (threadRenderService.followAnswer()) return;
        this.ensureMetadataHeader();
        requestRender();
    }

    jumpTo(target: JumpTarget) {
        if (!this.container) return;
        jumpService.goTo(target, this.container).catch(err => console.error('[tagalyst] jump failed', err));
    }

    /** Its messages are there and the extension works on them. */
    get mountedChat() {
        return this.container ? this.threadId : null;
    }

    async loadAll(progress: () => void) {
        if (this.container) await jumpService.loadAll(this.container, progress);
    }

    get isMounted() {
        return !!this.container;
    }

    /** Chats the page has links to, while no chat is open. */
    private linkedElsewhere: Set<string> | null = null;

    private noteLinks() {
        const linked = this.linkedElsewhere ||= new Set();
        sitePage.listedChats().forEach(({ chatId }) => linked.add(chatId));
    }

    /** Runs with the URL poll: recovers from the site replacing the transcript or its header. */
    checkHealth() {
        if (!this.healthPace.wait) this.healthPace.run(() => pageHealthService.check());
        if (sitePage.kind() !== 'chat') this.noteLinks();
        if (!this.container) return;
        if (!this.container.isConnected || threadDom.findTranscriptRoot() !== this.container) {
            this.sync();
            return;
        }
        this.ensureMetadataHeader();
    }

    private async waitForMessages(run: number, routeChanged: boolean): Promise<HTMLElement | null> {
        const staleId = routeChanged ? this.firstMessageId : null;
        const staleUntil = performance.now() + this.staleLimitMs;
        for (;;) {
            const root = ThreadDom.defaultFindTranscriptRoot();
            const first = ThreadDom.defaultEnumerateMessages(root)[0];
            const stale = !!staleId && sitePage.messageId(first || null) === staleId && performance.now() < staleUntil;
            if (first && !stale) return root;
            await Utils.sleep(this.pollMs);
            if (run !== this.run) return null;
        }
    }

    private mount(container: HTMLElement, threadId: string) {
        this.container = container;
        this.threadId = threadId;
        this.threadKey = sitePage.threadKey();
        threadActions.startThread(threadId);
        this.firstMessageId = sitePage.messageId(ThreadDom.defaultEnumerateMessages(container)[0] || null);
        threadRenderService.attach({
            container,
            threadId,
            threadKey: this.threadKey,
            adapter: null,
        });
        highlightController.init();
        keyboardController.attach(container);
        panelRoom.watch(container);
        this.applySurfaces();
        domWatcher.watchContainer(container);
    }

    private unmount() {
        this.container = null;
        jumpService.stop();
        panelRoom.reset();
        domWatcher.watchContainer(null);
        threadRenderService.reset();
        editorController.teardown();
        keyboardController.detach();
        toolbarController.removeAll();
        threadMetadataController.remove();
        topPanelController.getElement()?.remove();
        topPanelController.reset();
        overviewRulerController.reset();
        highlightController.resetAll();
        focusController.reset();
        document.querySelectorAll('.ext-search-hit').forEach(el => el.classList.remove('ext-search-hit'));
    }

    private ensureMetadataHeader() {
        if (!this.container) return;
        shadowHostService.setLowPanels(sitePage.hasHeaderActions());
        if (!configService.isMetaToolbarEnabled()) {
            threadMetadataController.remove();
            return;
        }
        if (threadMetadataController.isMounted(this.threadId)) {
            threadMetadataController.place(this.container);
            return;
        }
        const threadId = this.threadId;
        threadMetadataController.ensure(this.container, threadId);
        threadMetadataService.read(threadId).then(meta => threadMetadataController.render(threadId, meta, threadIndex.complete));
    }
} // PageController

const panelRoom = new PanelRoom();
shadowHostService.onStyled = () => panelRoom.update();
new ThemeService(() => sitePage.chatArea()).start();
const jumpService = new JumpService(threadIndex);
chrome.runtime?.onMessage?.addListener((message, _sender, respond) => {
    if (message?.type !== 'tagalyst.jump') return;
    if (message.target) pageController.jumpTo(message.target);
    respond(true);
});
const pageHealthService = new PageHealthService(() => pageController.isMounted);
pageHealthService.listen();
const pageController = new PageController();
const domWatcher = new DomWatcher({
    onChanged: node => threadRenderService.noteChange(DomMessageAdapter.invalidate(node)),
    onMutations: () => pageController.onContentChange(),
    pause: () => threadRenderService.pace.wait,
    onNav: () => { pageController.sync(); },
    onTick: () => {
        pageController.checkHealth();
        sidebarLabelController.checkHealth();
        projectListLabelController.checkHealth();
    },
});

configService.onChange(cfg => {
    if (!cfg.searchEnabled) {
        focusService.setSearchQuery('');
        topPanelController.clearSearchInput();
    }
    if (!cfg.tagsEnabled) focusService.clearTags();
    if (!cfg.searchEnabled || !cfg.tagsEnabled) focusController.syncMode();
    if (cfg.sidebarLabelsEnabled === false) {
        sidebarLabelController.stop();
        projectListLabelController.stop();
    } else {
        sidebarLabelController.start();
        if (sitePage.kind() === 'project') projectListLabelController.start();
    }
    pageController.applySurfaces();
});

// Pairing API for the extension's own console context and other content code.
window.__tagalyst = Object.assign(window.__tagalyst || {}, {
    getThreadPairs: (): TagalystPair[] => threadDom.getPairs(threadDom.findTranscriptRoot()),
    getThreadPair: (idx: number): TagalystPair | null => threadDom.getPair(threadDom.findTranscriptRoot(), idx),
}) as TagalystApi;

if (chrome?.storage?.onChanged) {
    const refreshLabels = Utils.debounce(() => {
        sidebarLabelController.refresh();
        projectListLabelController.refresh();
    }, 150);
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        const change = changes[CONTENT_CONFIG_STORAGE_KEY];
        if (change) configService.apply(change.newValue as Partial<TagalystConfig>);
        // Tags, stars, notes and highlights, saved here or in another tab.
        const chat = changes[sitePage.threadKey()];
        if (chat && Records.visible(chat.oldValue as ChatRecord) !== Records.visible(chat.newValue as ChatRecord)) requestRender();
        if (Object.keys(changes).some(key => key.startsWith(sitePage.threadKey('')))) refreshLabels();
    });
}

domWatcher.watchUrl();
storageService.ready()
    // Old marks stay where they are, and the next page load tries again.
    .catch(err => {
        console.error('[tagalyst] storage is not ready', err);
        Utils.notify('Tagalyst could not open its storage. Your marks are not shown and nothing is saved. Reload the page to try again.');
    })
    .then(() => {
        new AskService(storageService).start().catch(err => console.warn('[tagalyst] question', err));
        new ReadingService(storageService, threadIndex, chatTextService, {
            mountedChat: () => pageController.mountedChat,
            loadAll: progress => pageController.loadAll(progress),
        }).start().catch(err => console.warn('[tagalyst] reading', err));
        return pageController.sync();
    })
    .catch(err => console.error('[tagalyst] start failed', err));
