/// <reference path="./ask.ts" />
/// <reference path="./markdown-view.ts" />

type AskPage = {
    send(command: object): Promise<any>;
    docs(): LibraryDoc[];
    open(doc: LibraryDoc): Promise<void>;
    /** Applies the filters beside. */
    filter(hits: LibraryHit[]): LibraryHit[];
    showFilters(hits: LibraryHit[]): void;
    fail(err: unknown): void;
};

/** A question to the user's own account at an AI site, with excerpts from the library. */
class AskView {
    /** The site a question can go to; there is one so far. */
    static readonly site = Object.keys(SITES).find(site => SITES[site].newChatPath) || '';
    private readonly root = document.getElementById('ask')!;
    private readonly question = document.getElementById('ask-question') as HTMLTextAreaElement;
    private readonly size = document.getElementById('ask-size') as HTMLSelectElement;
    private readonly list = document.getElementById('ask-sources')!;
    private readonly status = document.getElementById('ask-status')!;
    private readonly withChats = document.getElementById('ask-chats') as HTMLInputElement;
    private chats: LibraryAsk.ChatList = { lines: [], all: 0 };
    private sources: AskSource[] = [];
    private chosen = new Set<string>();
    /** What the user has checked or unchecked for this question. */
    private readonly byUser = new Map<string, boolean>();
    private asked = '';
    private shown = '';
    private run = 0;

    constructor(private readonly page: AskPage, private readonly onShown: (shown: boolean) => void) {
        const { label } = SITES[AskView.site];
        const start = document.getElementById('ask-start')!;
        start.textContent = `Ask ${label}`;
        document.getElementById('ask-open')!.textContent = `Ask in ${label}`;
        document.getElementById('ask-note')!.textContent = `${label} opens with your question and what is checked below. You press send there; nothing is sent before.`;
        let timer = 0;
        this.question.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => this.refresh(), 200); });
        this.question.addEventListener('keydown', evt => {
            if (evt.key !== 'Enter' || evt.shiftKey || evt.isComposing) return;
            evt.preventDefault();
            document.getElementById('ask-open')!.click();
        });
        this.size.addEventListener('change', () => this.refresh());
        this.withChats.addEventListener('change', () => this.refresh());
        const on = (id: string, action: () => unknown) => document.getElementById(id)!.addEventListener('click', async () => {
            try { await action(); } catch (err) { this.page.fail(err); }
        });
        on('ask-close', () => this.close());
        on('ask-open', async () => {
            if (!this.question.value.trim()) return this.question.focus();
            return this.page.send({ type: 'ask.open', site: AskView.site, text: await this.message() });
        });
        on('ask-copy', async () => {
            await navigator.clipboard.writeText(await this.message());
            this.status.textContent = 'Copied. Paste it into any AI chat.';
        });
    }

    get isOpen() {
        return !this.root.hidden;
    }

    show(question: string) {
        if (question.trim()) this.question.value = question.trim();
        this.root.hidden = false;
        this.onShown(true);
        this.refresh().then(() => this.question.focus());
    }

    close() {
        if (!this.isOpen) return;
        this.root.hidden = true;
        this.onShown(false);
    }

    /** Call when the question, the filters or the library have changed. */
    async refresh() {
        if (!this.isOpen) return;
        const run = ++this.run;
        try {
            const question = this.question.value.trim();
            const found = LibraryAsk.find(this.page.docs(), question, Date.now());
            this.page.showFilters(found);
            const hits = this.page.filter(found);
            const sources = await LibraryAsk.sources(this.page.docs(), hits, question);
            if (run !== this.run) return; // a later question was faster
            if (question !== this.asked) this.byUser.clear();
            this.asked = question;
            this.sources = sources;
            let room = Number(this.size.value);
            this.chats = LibraryAsk.listChats(this.page.filter(this.page.docs().map(doc => ({ doc, score: 0 }))).map(({ doc }) => doc), hits, room / 2);
            if (this.withChats.checked) room -= this.chats.lines.join('\n').length;
            this.chosen = LibraryAsk.preselect(sources, room);
            this.byUser.forEach((checked, id) => { if (checked) this.chosen.add(id); else this.chosen.delete(id); });
            const state = JSON.stringify([question, sources.map(({ doc, text, prompt }) => [doc.id, LibraryDocs.titleOf(doc.chat), text, prompt])]);
            if (state !== this.shown) this.list.replaceChildren(...sources.map(source => this.entry(source)));
            this.shown = state;
            this.list.querySelectorAll<HTMLInputElement>('input').forEach(box => { box.checked = this.chosen.has(box.value); });
            this.summary();
        } catch (err) {
            this.page.fail(err);
        }
    }

    /** With the question as it is now, not as it was at the last pause in typing. */
    private async message() {
        await this.refresh();
        return this.text();
    }

    private text() {
        return LibraryAsk.message(this.asked, this.sources.filter(({ doc }) => this.chosen.has(doc.id)), this.withChats.checked ? this.chats : null);
    }

    private summary() {
        const n = this.sources.filter(({ doc }) => this.chosen.has(doc.id)).length;
        (document.getElementById('ask-copy') as HTMLButtonElement).disabled = !this.asked;
        const { lines, all } = this.chats;
        const { label } = SITES[AskView.site];
        const count = lines.length < all ? `${lines.length.toLocaleString()} of ${all.toLocaleString()}` : all.toLocaleString();
        document.getElementById('ask-chats-label')!.textContent = `The list of my chats (${count}: title, month, start of the first prompt), `
            + `so that ${label} also finds those that use other words`;
        this.status.textContent = !this.asked ? ''
            : !this.sources.length ? `No message has a word of the question. ${this.withChats.checked ? `${label} can still look through the list of chats.` : ''}`
            : `${n} of ${this.sources.length} excerpts with words of the question. ${this.text().length.toLocaleString()} characters in all.`;
    }

    private entry(source: AskSource) {
        const { doc } = source;
        const make = (tag: string, className: string, text = '') => {
            const el = document.createElement(tag);
            el.className = className;
            el.textContent = text;
            return el;
        };
        const entry = make('article', '');
        entry.dataset.id = doc.id;
        const label = make('label', 'source');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.value = doc.id;
        box.addEventListener('change', () => {
            this.byUser.set(doc.id, box.checked);
            if (box.checked) this.chosen.add(doc.id);
            else this.chosen.delete(doc.id);
            this.summary();
        });
        label.append(box, make('span', '', LibraryDocs.titleOf(doc.chat)));
        const open = make('button', '', 'Open');
        open.addEventListener('click', () => this.page.open(doc).catch(err => this.page.fail(err)));
        const head = make('div', 'source-head');
        head.append(label, open);
        const role = doc.text?.role || doc.mark?.role || '';
        const info = [role === 'user' ? 'Prompt' : 'Answer', SITES[doc.chat.site]?.label || doc.chat.site, doc.time && new Date(doc.time).toLocaleDateString()];
        entry.append(head, make('p', 'info', info.filter(Boolean).join(' · ')));
        if (source.prompt) entry.append(make('p', 'asked', `You asked: ${source.prompt}`));
        const body = make('div', 'body excerpt');
        const text = make('div', 'text');
        MarkdownView.render(text, source.text, role, LibraryAsk.wordsOf(this.asked).filter(word => word.length > 2));
        body.append(text);
        entry.append(body);
        return entry;
    }
} // AskView

(globalThis as any).AskView = AskView;
