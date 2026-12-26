/// <reference path="../shared/records.ts" />
/// <reference path="./store.ts" />

/** What a run is doing, for the library to show. Kept by the browser until it is closed. */
type ReadingState = {
    site: string;
    tabId: number;
    windowId: number;
    phase: 'list' | 'chats';
    /** Ids of the chats still to be read; while listing, those the site has shown. */
    queue: string[];
    current: string | null;
    /** Last sign of life of the page. */
    since: number;
    done: number;
    partly: number;
    failed: number;
    failedInRow: number;
    /** Why the run is over; missing while it goes on. */
    ended?: 'done' | 'stopped' | 'closed' | 'failing';
};
/** What a page is to do; null for all other tabs. */
type ReadingTask = { list: true } | { chatId: string; pauseMs: number } | null;
type ReadingResult = { chatId: string; complete: boolean };

/**
 * Opens the chats of a site one after the other in a window of its own, so that the extension
 * there saves them as if the user had opened them. The page keeps the pace and asks for the next
 * one; an alarm goes on if a page does not answer. Everything runs one after the other.
 */
class ChatReader {
    static readonly KEY = 'reading';
    static readonly ALARM = 'reading';
    /** A page that says nothing for this long is given up. */
    private static readonly silentMs = 120000;
    private static readonly maxFailures = 5;
    /** Between two chats, so that the site isn't asked for more than by a user who reads. */
    static pauseMs = [12000, 20000];
    private queue: Promise<unknown> = Promise.resolve();

    constructor(private readonly api: any, private readonly store: Pick<TagalystStore, 'handle'>, private readonly now = () => Date.now()) { }

    start(site: string) {
        return this.enqueue(async () => {
            const info = Object.prototype.hasOwnProperty.call(SITES, site) ? SITES[site] : null;
            if (!info) throw new Error('Unknown site');
            const running = await this.read();
            if (running && !running.ended) throw new Error('Already reading');
            const stored = (await tagalystStorage.read([TAGALYST_CONFIG_STORAGE_KEY]))[TAGALYST_CONFIG_STORAGE_KEY];
            if (!{ ...TAGALYST_DEFAULT_CONFIG, ...(stored || {}) }.keepTexts) throw new Error('Saving the texts of chats is switched off in the settings');
            // Wide enough for the site to show its list of chats beside the chat.
            const window = await this.api.windows.create({ url: this.address(site, info.listPath || '/'), focused: false, width: 1280, height: 800 });
            await this.write({
                site, tabId: window.tabs[0].id, windowId: window.id, phase: 'list', queue: [], current: null,
                since: this.now(), done: 0, partly: 0, failed: 0, failedInRow: 0,
            });
            await this.api.alarms.create(ChatReader.ALARM, { periodInMinutes: 1 });
        });
    }

    stop() {
        return this.enqueue(async () => {
            const state = await this.running();
            if (!state) return;
            await this.end(state, 'stopped');
        });
    }

    state(): Promise<ReadingState | null> {
        return this.enqueue(() => this.read());
    }

    task(tabId: number, site: string): Promise<ReadingTask> {
        return this.enqueue(async () => {
            const state = await this.running(tabId);
            if (!state || state.site !== site) return null;
            if (state.phase === 'list') return { list: true };
            const [least, most] = ChatReader.pauseMs;
            return state.current ? { chatId: state.current, pauseMs: least + Math.random() * (most - least) } : null;
        });
    }

    /** The page is still at work. */
    alive(tabId: number) {
        return this.enqueue(async () => {
            const state = await this.running(tabId);
            if (state) await this.write({ ...state, since: this.now() });
        });
    }

    /** Chats the page has found in the site's list; `last`: that was all. */
    listed(tabId: number, chats: ListedChat[], last: boolean, source: CommandSource) {
        return this.enqueue(async () => {
            const state = await this.running(tabId);
            if (state?.phase !== 'list') return;
            const valid = (Array.isArray(chats) ? chats : []).filter(chat => typeof chat?.chatId === 'string' && chat.chatId);
            if (valid.length) await this.store.handle({ type: 'chat.list', chats: valid }, source);
            state.queue = Array.from(new Set([...state.queue, ...valid.map(({ chatId }) => chatId)]));
            state.since = this.now();
            if (!last) {
                await this.write(state);
                return;
            }
            const known = await this.chats(state.site);
            state.queue = Array.from(new Set([...state.queue, ...known.keys()])).filter(chatId => !known.get(chatId)?.readAt);
            state.phase = 'chats';
            await this.next(state);
        });
    }

    finished(tabId: number, { chatId, complete }: ReadingResult) {
        return this.enqueue(async () => {
            const state = await this.running(tabId);
            if (!state || state.current !== chatId) return;
            state.done += 1;
            if (!complete) state.partly += 1;
            state.failedInRow = 0;
            state.current = null;
            state.since = this.now();
            await this.write(state);
        });
    }

    /** The page could not read its chat: gone, or the site did not show it. */
    failed(tabId: number, chatId: string) {
        return this.enqueue(async () => {
            const state = await this.running(tabId);
            if (state && state.current === chatId) await this.giveUp(state);
        });
    }

    /** The page has waited long enough. */
    proceed(tabId: number) {
        return this.enqueue(async () => {
            const state = await this.running(tabId);
            if (state?.phase === 'chats' && !state.current) await this.next(state);
        });
    }

    onAlarm() {
        return this.enqueue(async () => {
            const state = await this.running();
            if (!state) {
                await this.api.alarms.clear(ChatReader.ALARM);
                return;
            }
            if (this.now() - state.since < ChatReader.silentMs) return;
            if (state.phase === 'list') await this.end(state, 'failing');
            else if (state.current) await this.giveUp(state);
            else await this.next(state);
        });
    }

    onTabRemoved(tabId: number) {
        return this.enqueue(async () => {
            const state = await this.running(tabId);
            if (state) await this.end(state, 'closed');
        });
    }

    private enqueue<T>(action: () => Promise<T>): Promise<T> {
        const task = this.queue.then(action);
        this.queue = task.catch(() => undefined);
        return task;
    }

    private address(site: string, path: string) {
        return `https://${SITES[site].hosts[0]}${path}`;
    }

    private async read(): Promise<ReadingState | null> {
        return (await this.api.storage.session.get(ChatReader.KEY))[ChatReader.KEY] || null;
    }

    private async running(tabId?: number) {
        const state = await this.read();
        return state && !state.ended && (tabId === undefined || state.tabId === tabId) ? state : null;
    }

    private write(state: ReadingState): Promise<void> {
        return this.api.storage.session.set({ [ChatReader.KEY]: state });
    }

    private async chats(site: string): Promise<Map<string, ChatRecord>> {
        const all: ChatRecord[] = Object.entries(await tagalystStorage.readAll())
            .filter(([key]) => key.startsWith(Records.PREFIX)).map(([, record]) => record);
        return new Map(all.filter(record => record.site === site).map(record => [record.chatId, record]));
    }

    private async giveUp(state: ReadingState) {
        state.failed += 1;
        state.failedInRow += 1;
        state.current = null;
        // The site may want a login or a break. Going on would only make it worse.
        if (state.failedInRow >= ChatReader.maxFailures) await this.end(state, 'failing');
        else await this.next(state);
    }

    private async next(state: ReadingState) {
        const known = await this.chats(state.site);
        // The user may have opened some in the meantime.
        while (state.queue.length && known.get(state.queue[0])?.readAt) state.queue.shift();
        const chatId = state.queue.shift();
        if (!chatId) {
            await this.end(state, 'done');
            return;
        }
        state.current = chatId;
        state.since = this.now();
        // First, so that the page finds its task.
        await this.write(state);
        await this.api.tabs.update(state.tabId, { url: known.get(chatId)?.url || this.address(state.site, SITES[state.site].chatPath(chatId)) });
    }

    private async end(state: ReadingState, ended: ReadingState['ended']) {
        await this.write({ ...state, current: null, ended });
        await this.api.alarms.clear(ChatReader.ALARM);
        // It stays open for the user to see what the site says.
        if (ended === 'done' || ended === 'stopped') await this.api.tabs.remove(state.tabId).catch(() => undefined);
    }
} // ChatReader

(globalThis as any).ChatReader = ChatReader;
