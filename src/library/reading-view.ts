/// <reference path="../worker/reader.ts" />

type ReadingPage = {
    send(command: object): Promise<any>;
    chats(): Record<string, ChatRecord>;
};

/** Starts and stops reading the user's chats one by one, and says how far it is. */
class ReadingView {
    private readonly site = document.getElementById('read-site') as HTMLSelectElement;
    private readonly button = document.getElementById('read') as HTMLButtonElement;
    private readonly status = document.getElementById('read-status')!;
    private isRunning = false;

    constructor(private readonly page: ReadingPage) {
        this.site.append(...Object.keys(SITES).map(site => new Option(SITES[site].label, site)));
        this.button.addEventListener('click', () => { this.toggle().catch(err => { this.status.textContent = `That failed: ${err?.message || err}`; }); });
    }

    async start() {
        (globalThis as any).chrome.storage.onChanged.addListener((changed: Record<string, any>, area: string) => {
            if (area === 'session' && changed[ChatReader.KEY]) this.show(changed[ChatReader.KEY].newValue || null);
        });
        this.show(await this.page.send({ type: 'read.state' }));
    }

    private async toggle() {
        if (this.isRunning) {
            await this.page.send({ type: 'read.stop' });
            return;
        }
        const site = this.site.value;
        // First, because Chrome only asks right after a click.
        if (SITES[site].optional && !await (globalThis as any).chrome.permissions.request({ origins: sitePatterns(site) })) {
            this.status.textContent = `Chrome has no access to ${SITES[site].label}, so nothing was opened.`;
            return;
        }
        await this.page.send({ type: 'read.start', site });
    }

    private show(state: ReadingState | null) {
        this.isRunning = !!state && !state.ended;
        this.button.textContent = this.isRunning ? 'Stop reading' : 'Read my chats';
        this.site.disabled = this.isRunning;
        if (!state) return;
        this.site.value = state.site;
        const { label } = SITES[state.site];
        const n = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'chat' : 'chats'}`;
        const { done, partly, failed, queue, current } = state;
        const result = `${n(done)} read${partly ? ` (${partly.toLocaleString()} only in part)` : ''}${failed ? `, ${failed.toLocaleString()} could not be opened` : ''}.`;
        if (!state.ended && state.phase === 'list') {
            this.status.textContent = `Looking for your chats: ${n(queue.length)} found so far.`;
        } else if (!state.ended) {
            const record = current ? this.page.chats()[Records.keyOf({ site: state.site, chatId: current })] : null;
            this.status.textContent = `${result} ${(queue.length + (current ? 1 : 0)).toLocaleString()} to go.${record ? ` Now: ${LibraryDocs.titleOf(record)}` : ''}`;
        } else {
            this.status.textContent = {
                done: done || failed ? `Finished. ${result}` : `Nothing to read: all chats that ${label} lists are here.`,
                stopped: `Stopped. ${result} The next time it goes on from here.`,
                closed: `Its window was closed. ${result} The next time it goes on from here.`,
                failing: `Stopped, because ${label} did not show the chats. ${result} See in its window whether it wants a login or a break.`,
            }[state.ended];
        }
    }
} // ReadingView

(globalThis as any).ReadingView = ReadingView;
