/// <reference path="../../sites/current.ts" />
/// <reference path="./storage.ts" />
/// <reference path="./chat-texts.ts" />
/// <reference path="./thread-index.ts" />
/// <reference path="../utils.ts" />

type ReadablePage = {
    /** The chat on the page, once its messages are there. */
    mountedChat(): string | null;
    /** Scrolls through the chat until every message was in the page. */
    loadAll(progress: () => void): Promise<void>;
};

/**
 * The page's part when the library reads the user's chats one by one: does what the worker wants
 * from this tab, slowly, and nothing in any other tab.
 */
class ReadingService {
    private static readonly openMs = 45000;
    private static readonly listStepMs = 1200;
    private static readonly listMs = 20 * 60000;

    constructor(
        private readonly storage: StorageService,
        private readonly index: ThreadIndex,
        private readonly texts: ChatTextService,
        private readonly page: ReadablePage,
    ) { }

    async start() {
        const task = await this.storage.readingTask();
        if (!task) return;
        if ('list' in task) await this.list();
        else await this.read(task);
    }

    private async read({ chatId, pauseMs }: { chatId: string; pauseMs: number }) {
        Utils.notify('Tagalyst is indexing your chats one by one in this window. Close it to stop.');
        const opened = await this.until(() => this.page.mountedChat() === chatId && this.index.items.length > 0, ReadingService.openMs);
        if (opened) {
            await this.page.loadAll(() => { this.storage.readingAlive().catch(() => undefined); });
            await Utils.sleep(500);
            await this.until(() => this.texts.isIdle, 60000);
            await this.storage.readingFinished({ chatId, complete: this.index.complete && this.index.endSeen });
        }
        await Utils.sleep(pauseMs);
        if (opened) await this.storage.readingProceed();
        else await this.storage.readingFailed(chatId);
    }

    /** Scrolls the site's list of chats until nothing new comes. */
    private async list() {
        Utils.notify('Tagalyst is looking for your chats in this window. Close it to stop.');
        const sent = new Set<string>();
        const end = performance.now() + ReadingService.listMs;
        let quiet = 0;
        // The first ones can take a while.
        while (quiet < (sent.size ? 6 : 25) && performance.now() < end) {
            const rows = sitePage.listedChats();
            const fresh = rows.filter(({ chatId }) => !sent.has(chatId)).map(({ chatId, path, title }) => ({ chatId, path, title }));
            fresh.forEach(({ chatId }) => sent.add(chatId));
            for (let at = 0; at < fresh.length; at += 100) await this.storage.readingListed(fresh.slice(at, at + 100), false);
            quiet = fresh.length ? 0 : quiet + 1;
            new Set(rows.map(({ el }) => ScrollSpace.findScroller(el))).forEach(el => {
                const scroller = el || document.scrollingElement;
                if (scroller) scroller.scrollTop = scroller.scrollHeight;
            });
            await Utils.sleep(ReadingService.listStepMs);
        }
        await this.storage.readingListed([], true);
    }

    private async until(isTrue: () => boolean, ms: number) {
        const end = performance.now() + ms;
        while (!isTrue()) {
            if (performance.now() > end) return false;
            await Utils.sleep(250);
        }
        return true;
    }
} // ReadingService

(globalThis as any).ReadingService = ReadingService;
