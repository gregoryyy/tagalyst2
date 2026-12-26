/// <reference path="./ask.ts" />
/// <reference path="./markdown-view.ts" />

type AskPage = {
    send(command: object): Promise<any>;
    docs(): LibraryDoc[];
    open(doc: LibraryDoc): Promise<void>;
    /** Applies the filters beside, and shows them for these hits. */
    filter(hits: LibraryHit[]): LibraryHit[];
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
        document.getElementById('ask-open')!.textContent = `Put into a new ${label} chat`;
        document.getElementById('ask-note')!.textContent = `Nothing is sent yet: ${label} opens with the question and the checked excerpts, `
            + `and you press send there. Then they go to ${label} like anything you write there.`;
        let timer = 0;
        this.question.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => this.refresh(), 200); });
        this.size.addEventListener('change', () => this.refresh());
        const on = (id: string, action: () => unknown) => document.getElementById(id)!.addEventListener('click', async () => {
            try { await action(); } catch (err) { this.page.fail(err); }
        });
        on('ask-close', () => this.close());
        on('ask-open', async () => this.page.send({ type: 'ask.open', site: AskView.site, text: await this.message() }));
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
            const hits = this.page.filter(LibraryAsk.find(this.page.docs(), question, Date.now()));
            const sources = await LibraryAsk.sources(this.page.docs(), hits, question);
            if (run !== this.run) return; // a later question was faster
            if (question !== this.asked) this.byUser.clear();
            this.asked = question;
            this.sources = sources;
            this.chosen = LibraryAsk.preselect(sources, Number(this.size.value));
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
        return LibraryAsk.message(this.asked, this.sources.filter(({ doc }) => this.chosen.has(doc.id)));
    }

    private summary() {
        const n = this.sources.filter(({ doc }) => this.chosen.has(doc.id)).length;
        ['ask-open', 'ask-copy'].forEach(id => { (document.getElementById(id) as HTMLButtonElement).disabled = !n; });
        this.status.textContent = !this.asked ? 'Ask in your own words. The library looks for messages with the same words.'
            : !this.sources.length ? 'No message has any of these words. Try others: the library finds words, not meanings.'
            : `${n} of ${this.sources.length} excerpts, ${this.text().length.toLocaleString()} characters in all`;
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
