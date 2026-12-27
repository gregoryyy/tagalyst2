/// <reference path="../worker/reader.ts" />

type ReadingPage = {
    send(command: object): Promise<any>;
    chats(): Record<string, ChatRecord>;
    docs(): LibraryDoc[];
};

/** Per site, what of it is in the index; starts and stops indexing the rest, and says how far it is. */
class ReadingView {
    private readonly rows = document.querySelector('#index-sites tbody')!;
    private readonly status = document.getElementById('read-status')!;
    private readonly buttons = new Map<string, HTMLButtonElement>();
    private readonly counts = new Map<string, HTMLElement[]>();
    /** The site that is being read. */
    private running: string | null = null;

    constructor(private readonly page: ReadingPage) {
        Object.keys(SITES).forEach(site => {
            const row = document.createElement('tr');
            row.dataset.site = site;
            const cells = Array.from({ length: 5 }, () => document.createElement('td'));
            cells[0].textContent = SITES[site].label;
            const button = document.createElement('button');
            button.type = 'button';
            button.addEventListener('click', () => { this.toggle(site).catch(err => { this.status.textContent = `That failed: ${err?.message || err}`; }); });
            cells[4].append(button);
            row.append(...cells);
            this.rows.append(row);
            this.buttons.set(site, button);
            this.counts.set(site, cells.slice(1, 4));
        });
    }

    async start() {
        (globalThis as any).chrome.storage.onChanged.addListener((changed: Record<string, any>, area: string) => {
            if (area === 'session' && changed[ChatReader.KEY]) this.show(changed[ChatReader.KEY].newValue || null);
        });
        this.show(await this.page.send({ type: 'read.state' }));
    }

    /** Chats by how much of them is here. Call when the library has changed. */
    count(): { whole: number; partly: number; titles: number } {
        const sites = new Map(Object.keys(SITES).map(site => [site, [0, 0, 0]]));
        const docs = this.page.docs();
        const withTexts = new Set(docs.filter(({ text }) => text).map(({ chatKey }) => chatKey));
        docs.filter(({ kind }) => kind === 'chat').forEach(({ chat, chatKey }) => {
            const counts = sites.get(chat.site);
            if (counts) counts[!withTexts.has(chatKey) ? 2 : Records.isWhole(chat) ? 0 : 1] += 1;
        });
        const all = [0, 0, 0];
        sites.forEach((counts, site) => counts.forEach((n, i) => {
            this.counts.get(site)![i].textContent = n.toLocaleString();
            all[i] += n;
        }));
        return { whole: all[0], partly: all[1], titles: all[2] };
    }

    private async toggle(site: string) {
        if (this.running) {
            await this.page.send({ type: 'read.stop' });
            return;
        }
        // First, because Chrome only asks right after a click.
        if (SITES[site].optional && !await (globalThis as any).chrome.permissions.request({ origins: sitePatterns(site) })) {
            this.status.textContent = `Chrome has no access to ${SITES[site].label}, so nothing was opened.`;
            return;
        }
        await this.page.send({ type: 'read.start', site });
    }

    private show(state: ReadingState | null) {
        this.running = state && !state.ended ? state.site : null;
        this.buttons.forEach((button, site) => {
            button.textContent = this.running === site ? 'Stop' : `Index all ${SITES[site].label} chats`;
            button.disabled = !!this.running && this.running !== site;
        });
        if (!state) return;
        const { label } = SITES[state.site];
        const n = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'chat' : 'chats'}`;
        const { done, partly, failed, queue, current, again } = state;
        const parts = [again ? `${again.toLocaleString()} read again` : '', partly ? `${partly.toLocaleString()} only in part` : ''].filter(Boolean).join(', ');
        const result = `${n(done)} indexed${parts ? ` (${parts})` : ''}${failed ? `, ${failed.toLocaleString()} could not be opened` : ''}.`;
        if (!state.ended && state.phase === 'list') {
            this.status.textContent = `${label}: looking for your chats, ${n(queue.length)} found so far.`;
        } else if (!state.ended) {
            const record = current ? this.page.chats()[Records.keyOf({ site: state.site, chatId: current })] : null;
            this.status.textContent = `${label}: ${result} ${(queue.length + (current ? 1 : 0)).toLocaleString()} to go.${record ? ` Now: ${LibraryDocs.titleOf(record)}` : ''}`;
        } else {
            this.status.textContent = {
                done: done || failed ? `${label} is finished. ${result}` : `Nothing to do: all chats that ${label} lists are in the index.`,
                stopped: `Stopped. ${result} The next time it goes on from here.`,
                closed: `Its window was closed. ${result} The next time it goes on from here.`,
                failing: `Stopped, because ${label} did not show the chats. ${result} See in its window whether it wants a login or a break.`,
            }[state.ended];
        }
    }
} // ReadingView

(globalThis as any).ReadingView = ReadingView;
