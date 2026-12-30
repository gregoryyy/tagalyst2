/// <reference path="./search.ts" />
/// <reference path="./markdown-view.ts" />
/// <reference path="./document-view.ts" />
/// <reference path="./sources.ts" />
/// <reference path="./ask-view.ts" />
/// <reference path="./chats-view.ts" />
/// <reference path="./history-view.ts" />
/// <reference path="./reading-view.ts" />
/// <reference path="./meaning-view.ts" />
/// <reference path="../shared/config.ts" />
/// <reference path="../shared/storage.ts" />

/** The library page: search, facets, results, and changes to marks. */
class LibraryPage {
    private static readonly pageSize = 50;
    private readonly api = (globalThis as any).chrome;
    private readonly store = new TextStore();
    private chats: Record<string, ChatRecord> = {};
    private texts: TextRecord[] = [];
    private docs: LibraryDoc[] = [];
    private documents: Record<string, LabelDocument> = {};
    /** By site, ids of its chats in the order of its list. */
    private orders: Record<string, string[]> = {};
    private config: TagalystConfig = TAGALYST_DEFAULT_CONFIG;
    private choice: FacetChoice = {};
    private shown = LibraryPage.pageSize;
    private results: LibraryHit[] = [];
    private run = 0;
    private loadedAt = 0;
    /** What was known of changed texts when they were read. */
    private news: Record<string, string> | null = null;
    private loading: Promise<void> = Promise.resolve();
    /** Facets shown with all their values. */
    private readonly unfolded = new Set<string>();
    /** Results stay as they are while something in them is being edited. */
    private editing = false;

    private readonly query = this.byId<HTMLInputElement>('query');
    private readonly sortBy = this.byId<HTMLSelectElement>('sort');

    private readonly meaning = new MeaningView({
        docs: () => this.docs,
        changed: () => { this.near = null; this.showScope(); this.search(false); },
    });
    /** What is close in meaning to a query. */
    private near: { query: string; hits: NearHit[] } | null = null;

    private readonly documentView = new DocumentView({
        send: command => this.send(command),
        docs: () => this.docs,
        documents: () => this.documents,
        removeLabel: (doc, label) => this.change(doc, { removeTags: [label] }),
        open: doc => this.open(doc),
        fail: err => this.fail(err),
    }, shown => {
        document.querySelector<HTMLElement>('.columns')!.hidden = shown;
        this.onView(shown);
    });

    private readonly askView = new AskView({
        send: command => this.send(command),
        docs: () => this.docs,
        open: doc => this.open(doc),
        filter: hits => LibrarySearch.filter(hits, this.choice, Date.now()),
        showFilters: hits => this.renderFacets(hits, Date.now()),
        near: question => this.meaning.near(question),
        fail: err => this.fail(err),
    }, shown => {
        this.byId('found').hidden = shown;
        this.byId('status').textContent = '';
        this.onView(shown);
    });

    private readonly chatsView = new ChatsView({
        docs: () => this.docs,
        texts: () => this.texts,
        open: doc => this.open(doc),
        filter: hits => LibrarySearch.filter(hits, this.choice, Date.now()),
        showFilters: hits => this.renderFacets(hits, Date.now()),
        fail: err => this.fail(err),
    }, shown => {
        this.byId('found').hidden = shown;
        this.byId('status').textContent = '';
        this.onView(shown);
    });

    private readonly historyView = new HistoryView({
        docs: () => this.docs,
        orders: () => this.orders,
        open: doc => this.open(doc),
        filter: hits => LibrarySearch.filter(hits, this.historyChoice(), Date.now()),
        showFilters: hits => this.renderFacets(hits, Date.now(), LibraryPage.historyFacets),
        fail: err => this.fail(err),
    }, shown => {
        this.byId('found').hidden = shown;
        this.byId('status').textContent = '';
        this.onView(shown);
    });

    /** Those that say something about a whole chat. */
    private static readonly historyFacets = ['site', 'project', 'tag'];

    private historyChoice(): FacetChoice {
        return Object.fromEntries(Object.entries(this.choice).filter(([name]) => LibraryPage.historyFacets.includes(name)));
    }

    private readonly readingView = new ReadingView({
        send: command => this.send(command),
        chats: () => this.chats,
        docs: () => this.docs,
    });

    private readonly sources = new LibrarySources({
        send: command => this.send(command),
        content: () => ({ chats: this.chats, texts: this.texts }),
        reload: () => this.load(true),
    });

    async start() {
        let timer = 0;
        const later = (action: () => unknown, ms: number) => { clearTimeout(timer); timer = window.setTimeout(action, ms); };
        this.query.addEventListener('input', () => later(() => this.search(), 120));
        this.byId('ask-start').addEventListener('click', () => {
            if (this.askView.isOpen) return;
            this.backToSearch();
            this.askView.show(this.query.value);
        });
        this.byId('chats-start').addEventListener('click', () => {
            if (this.chatsView.isOpen) return;
            this.backToSearch();
            this.chatsView.show();
        });
        this.byId('history-start').addEventListener('click', () => {
            if (this.historyView.isOpen) return;
            this.backToSearch();
            this.historyView.show();
        });
        this.byId('scope-more').addEventListener('click', () => this.byId('chats-start').click());
        this.byId('meaning-hint').querySelector('button')!.addEventListener('click', () => {
            this.byId('chats-start').click();
            this.byId('meaning').scrollIntoView();
        });
        this.byId('search-start').addEventListener('click', () => {
            this.backToSearch();
            this.query.focus();
        });
        this.sortBy.addEventListener('change', () => this.search());
        this.byId('copy').addEventListener('click', () => this.copy());
        this.byId('more').addEventListener('click', () => { this.shown += LibraryPage.pageSize; this.render(); });
        this.byId('documents').addEventListener('click', () => {
            this.backToSearch();
            this.documentView.show(this.choice.tag?.[0]);
        });
        this.byId('settings').addEventListener('click', () => this.api.runtime.openOptionsPage());
        document.addEventListener('keydown', evt => {
            if (evt.key !== '/' || /^(INPUT|TEXTAREA|SELECT)$/.test((evt.target as Element).tagName)) return;
            if (this.askView.isOpen) return;
            this.backToSearch();
            evt.preventDefault();
            this.query.focus();
        });
        let changes = 0;
        this.api.storage.onChanged.addListener((changed: Record<string, any>, area: string) => {
            if (area !== 'local') return;
            Object.entries(changed).forEach(([key, { newValue }]) => {
                if (key === TAGALYST_CONFIG_STORAGE_KEY) this.config = { ...TAGALYST_DEFAULT_CONFIG, ...newValue };
                if (key.startsWith(LabelDocuments.PREFIX)) {
                    if (newValue) this.documents[key] = newValue;
                    else delete this.documents[key];
                }
                if (!key.startsWith(Records.PREFIX)) return;
                if (newValue) this.chats[key] = newValue;
                else delete this.chats[key];
            });
            clearTimeout(changes);
            changes = window.setTimeout(() => this.rebuild(), 100);
        });
        // Texts are saved without an event; look again when the user comes back.
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && Date.now() - this.loadedAt > 2000) this.load().catch(err => this.fail(err));
        });
        await this.load();
        if (location.hash === '#history') this.byId('history-start').click();
        await this.sources.start();
        await this.readingView.start();
        if (!this.historyView.isOpen) this.query.focus();
        await this.meaning.start();
        this.showScope();
    }

    /** What the search goes through, and what it can't find. */
    private showScope() {
        const { whole, partly, titles } = this.readingView.count();
        const chats = whole + partly;
        const of = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'chat' : 'chats'}`;
        this.byId('scope-text').textContent = chats
            ? `Searches ${of(chats)} with ${this.texts.length.toLocaleString()} messages in the index.${titles ? ` Of ${of(titles)} more it knows only the title.` : ''}`
            : 'There are no chats in the index yet.';
        this.byId('meaning-hint').hidden = !chats || this.meaning.isOn;
    }

    private backToSearch() {
        [this.documentView, this.askView, this.chatsView, this.historyView].forEach(view => view.close());
    }

    /** One view at a time; the search is what is there without another. */
    private onView(shown: boolean) {
        const open = { 'ask-start': this.askView.isOpen, 'chats-start': this.chatsView.isOpen, 'history-start': this.historyView.isOpen, documents: this.documentView.isOpen };
        Object.entries({ ...open, 'search-start': !Object.values(open).some(Boolean) }).forEach(([id, isOpen]) => {
            if (isOpen) this.byId(id).setAttribute('aria-current', 'page');
            else this.byId(id).removeAttribute('aria-current');
        });
        if (!shown) this.search(false);
    }

    private byId<T extends HTMLElement = HTMLElement>(id: string) {
        return document.getElementById(id) as T;
    }

    private fail(err: unknown) {
        console.error('[tagalyst]', err);
        this.byId('status').textContent = `That failed: ${(err as Error)?.message || err}`;
    }

    /** One after the other. Marks come with events, so without new texts there is nothing to do, unless it `must`. */
    private load(must = false): Promise<void> {
        const task = this.loading.then(() => this.read(must));
        this.loading = task.catch(() => undefined);
        return task;
    }

    private async read(must: boolean) {
        this.loadedAt = Date.now();
        await this.send({ type: 'storage.ready' });
        const news = await TextNews.read();
        const chats = this.news && TextNews.between(this.news, news);
        if (chats && !chats.length && !must) return;
        const [all, texts] = await Promise.all([tagalystStorage.readAll(), this.readTexts(chats)]);
        this.news = news;
        this.config = { ...TAGALYST_DEFAULT_CONFIG, ...all[TAGALYST_CONFIG_STORAGE_KEY] };
        this.chats = Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith(Records.PREFIX)));
        this.documents = Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith(LabelDocuments.PREFIX)));
        this.orders = Object.fromEntries(Object.entries(all).filter(([key, order]) => key.startsWith(Records.ORDER_PREFIX) && Array.isArray(order))
            .map(([key, order]) => [key.slice(Records.ORDER_PREFIX.length), order]));
        this.texts = texts;
        this.rebuild();
    }

    /** Those of `chats` again, the others as they are. */
    private async readTexts(chats: string[] | null): Promise<TextRecord[]> {
        if (!chats || chats.length > 500) return this.store.all();
        const parts: TextRecord[][] = [];
        for (const chat of chats) parts.push(await this.store.ofChat(chat));
        const again = new Set(chats);
        return [...this.texts.filter(text => !again.has(text.chat)), ...parts.flat()];
    }

    private rebuild() {
        if (this.sources.isJoining) return;
        this.docs = LibraryDocs.build(this.chats, this.texts);
        this.showScope();
        this.search(false);
        this.documentView.refresh();
        this.sources.contentChanged();
        this.near = null;
        this.meaning.sync();
    }

    private async send(command: object): Promise<any> {
        const answer = await this.api.runtime.sendMessage(command);
        if (!answer?.ok) throw new Error(answer?.error || 'The extension did not answer');
        return answer.value;
    }

    private search(fromStart = true) {
        if (this.editing || this.documentView.isOpen) return;
        if (this.askView.isOpen) {
            this.askView.refresh();
            return;
        }
        if (this.chatsView.isOpen) {
            this.chatsView.refresh();
            return;
        }
        if (this.historyView.isOpen) {
            this.historyView.refresh();
            return;
        }
        if (fromStart) this.shown = LibraryPage.pageSize;
        const now = Date.now();
        const query = this.query.value;
        const words = LibrarySearch.find(this.docs, query, now);
        const near = this.nearTo(query, words);
        const order = (hits: LibraryHit[]) => LibrarySearch.sort(LibrarySearch.filter(hits, this.choice, now), this.sortBy.value as 'relevance' | 'newest');
        this.results = [...order(words), ...order(near.filter(({ weak }) => !weak)), ...order(near.filter(({ weak }) => weak))];
        this.renderFacets([...words, ...near], now);
        this.render().catch(err => this.fail(err));
    }

    /** What is close in meaning, without what has the words. It takes a moment, so it comes in later. */
    private nearTo(query: string, words: LibraryHit[]): LibraryHit[] {
        if (!query.trim()) return [];
        if (this.near?.query === query) {
            const some = new Map(LibraryAsk.find(this.docs, query, Date.now()).map(({ doc, score }) => [doc.id, score]));
            return MeaningIndex.closest(this.near.hits, new Set(words.map(({ doc }) => doc.id)), some).map(({ doc, score, span }) => ({
                doc, score: score + ASKING.words * (some.get(doc.id) || 0), near: span, weak: score < MEANING.clear,
            }));
        }
        this.meaning.near(query).then(hits => {
            if (!hits || this.query.value !== query) return;
            this.near = { query, hits };
            this.search(false);
        }, err => this.fail(err));
        return [];
    }

    // Facets

    private renderFacets(hits: LibraryHit[], now: number, names?: string[]) {
        const focused = (document.activeElement as HTMLElement)?.dataset?.facet;
        this.byId('facets').replaceChildren(...libraryFacets.filter(({ name }) => !names || names.includes(name)).map(facet => {
            const counts = LibrarySearch.countFacet(hits, facet, this.choice, now);
            const chosen = this.choice[facet.name] || [];
            // In the history one project is worth choosing, too, if not all chats are in it.
            const narrows = counts.length > 1 || (!!names && counts[0]?.count < hits.length);
            if (!counts.length || (!narrows && !chosen.length)) return '';
            const group = this.make('fieldset');
            group.append(this.make('legend', facet.label));
            const all = this.unfolded.has(facet.name) || counts.length <= 12;
            counts.filter(({ value }, i) => all || i < 10 || chosen.includes(value)).forEach(({ value, count }) => {
                const label = this.make('label');
                const box = this.make('input');
                box.type = 'checkbox';
                box.checked = chosen.includes(value);
                box.dataset.facet = `${facet.name}:${value}`;
                box.addEventListener('change', () => {
                    this.choice[facet.name] = box.checked ? [...chosen, value] : chosen.filter(v => v !== value);
                    this.search();
                });
                label.append(box, this.make('span', facet.show?.(value) || value), this.make('small', String(count)));
                group.append(label);
            });
            if (!all) {
                const more = this.make('button', `All ${counts.length}`);
                more.addEventListener('click', () => { this.unfolded.add(facet.name); this.search(false); });
                group.append(more);
            }
            return group;
        }));
        if (focused) this.byId('facets').querySelector<HTMLElement>(`[data-facet="${CSS.escape(focused)}"]`)?.focus();
    }

    // Results

    private async render() {
        const run = ++this.run;
        const query = this.query.value;
        const terms = LibrarySearch.parse(query);
        const cards = await Promise.all(this.results.slice(0, this.shown).map(({ doc, near }) => this.card(doc, query, near ? [] : terms, near)));
        if (run !== this.run || this.editing) return; // a later search was faster
        const n = this.results.filter(({ near }) => !near).length;
        const weak = this.results.filter(hit => hit.weak).length;
        const close = this.results.length - n - weak;
        const messages = (count: number) => (count === 1 ? 'A message' : `${count} messages`);
        const order = this.sortBy.value === 'newest' ? 'newest' : 'closest';
        const addHead = (at: number, title: string, text: string) => {
            if (at >= cards.length) return;
            const head = this.make('div', '', 'near-head');
            head.append(this.make('h2', title), this.make('p', text));
            cards.splice(at, 0, head);
        };
        // From the end, so that the places stay right.
        if (weak) {
            addHead(n + close, close ? 'Weak matches' : 'Nothing is clearly close in meaning',
                `${messages(weak)} that may have nothing to do with it, ${order} first.`);
        }
        if (close) addHead(n, 'Close in meaning', `${messages(close)} without all of these words, ${order} first.`);
        this.byId('results').replaceChildren(...cards);
        this.byId('count').textContent = terms.length ? `${n.toLocaleString()} ${n === 1 ? 'result' : 'results'} with ${terms.length === 1 ? 'this word' : 'all of these words'}`
            : 'What you have marked';
        this.byId('count').hidden = !n && !terms.length;
        this.byId('empty').hidden = this.results.length > 0;
        this.byId('empty').textContent = terms.length || Object.values(this.choice).some(values => values.length)
            ? `Nothing found. ${terms.length && this.near?.query === query ? 'No message has all of these words, and none is close in meaning.'
                : 'All words must be in a message or in what you added to it.'} Only chats in the index can be found.`
            : 'Nothing marked yet. Star, tag or highlight something in a chat, and it shows up here.';
        this.byId('more').hidden = this.results.length <= this.shown;
        this.byId<HTMLButtonElement>('copy').disabled = !this.results.length;
    }

    private make<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
        const el = document.createElement(tag);
        if (text) el.textContent = text;
        if (className) el.className = className;
        return el;
    }

    private async card(doc: LibraryDoc, query: string, terms: string[], near?: SnippetSpan) {
        const { chat } = doc;
        const value = LibraryDocs.valueOf(doc);
        const card = this.make('article');
        card.dataset.id = doc.id;
        const mark = (text: string) => LibrarySearch.highlight(text, LibrarySearch.findAll(text, terms));

        const head = this.make('h2');
        const open = this.make('button', '', 'open');
        open.append(...mark(LibraryDocs.titleOf(chat)));
        open.addEventListener('click', () => this.open(doc).catch(err => this.fail(err)));
        head.append(open);
        const kind = doc.kind === 'chat' ? 'Chat' : { user: 'Prompt', assistant: 'Answer' }[doc.text?.role || doc.mark?.role || ''] || 'Message';
        const info = [kind, SITES[chat.site]?.label || chat.site, chat.project, doc.time && new Date(doc.time).toLocaleDateString()];
        card.append(head, this.make('p', info.filter(Boolean).join(' · '), 'info'));

        const body = this.make('div', '', 'body');
        const text = this.make('div', '', 'text');
        const role = doc.text?.role || doc.mark?.role || '';
        body.append(text);
        const fill = async () => {
            const part = await LibrarySearch.excerpt(doc, query, this.config, near);
            MarkdownView.render(text, part.text, role, terms);
            body.classList.add('excerpt');
            body.classList.toggle('before', part.before);
            body.classList.toggle('after', part.after);
            return part.before || part.after || part.text.length > 1200;
        };
        const cut = doc.kind === 'message' && await fill();
        if (doc.kind === 'message') {
            if (!LibraryDocs.bodyOf(doc)) text.textContent = 'The text is not known yet. Open the chat once to fetch it.';
            card.append(body);
        }

        const attached = this.make('div', '', 'attached');
        (value.tags || []).forEach(tag => { const el = this.make('span', '', 'tag'); el.append(...mark(tag)); attached.append(el); });
        (value.highlights || []).forEach(h => {
            const el = this.make('blockquote');
            el.append(...mark(h.text || ''));
            if (h.annotation) el.append(this.make('br'), ...mark(h.annotation));
            attached.append(el);
        });
        if (value.note) { const el = this.make('p', '', 'note'); el.append(...mark(value.note)); attached.append(el); }
        if (attached.childNodes.length) card.append(attached);

        const actions = this.make('div', '', 'actions');
        const action = (text: string, run: (button: HTMLButtonElement) => unknown) => {
            const button = this.make('button', text);
            button.addEventListener('click', async () => { try { await run(button); } catch (err) { this.fail(err); } });
            actions.append(button);
            return button;
        };
        const star = action(value.starred ? '★' : '☆', () => this.change(doc, { set: { starred: value.starred ? null : true } }));
        star.title = value.starred ? 'Remove star' : 'Star';
        star.setAttribute('aria-pressed', String(!!value.starred));
        action('Edit tags and note', () => this.edit(doc, card));
        if (cut) {
            let whole = false;
            action('Show all', async button => {
                whole = !whole;
                button.textContent = whole ? 'Show less' : 'Show all';
                if (whole) {
                    body.className = 'body';
                    MarkdownView.render(text, LibraryDocs.bodyOf(doc), role, terms);
                } else {
                    await fill();
                }
            });
        }
        if (!Records.isEmpty(value)) {
            action('Remove marks', () => {
                if (!confirm('Remove the star, tags, note and highlights here? The text stays.')) return undefined;
                return this.change(doc, {
                    set: { starred: null, note: null }, removeTags: value.tags || [], removeHighlights: (value.highlights || []).map(h => h.id),
                });
            });
        }
        card.append(actions);
        return card;
    }

    private edit(doc: LibraryDoc, card: HTMLElement) {
        if (this.editing) return;
        this.editing = true;
        const value = LibraryDocs.valueOf(doc);
        const form = this.make('form', '', 'editor');
        const field = <K extends 'input' | 'textarea'>(tag: K, label: string, content: string) => {
            const wrap = this.make('label', label);
            const input = this.make(tag) as HTMLInputElement | HTMLTextAreaElement;
            input.value = content;
            wrap.append(input);
            form.append(wrap);
            return input;
        };
        const tags = field('input', 'Tags, separated by commas', (value.tags || []).join(', '));
        const note = field('textarea', 'Note', value.note || '');
        const save = this.make('button', 'Save');
        const cancel = this.make('button', 'Cancel');
        cancel.type = 'button';
        form.append(save, cancel);
        const close = () => { this.editing = false; form.remove(); this.search(false); };
        cancel.addEventListener('click', close);
        form.addEventListener('keydown', evt => { if (evt.key === 'Escape') close(); });
        form.addEventListener('submit', async evt => {
            evt.preventDefault();
            const change = Records.diff(value, {
                ...value, tags: tags.value.split(','), note: note.value.trim() || undefined,
            }, Records.MARK_FIELDS);
            try {
                if (change) await this.change(doc, change);
                close();
            } catch (err) {
                this.fail(err); // the form stays with what was typed
            }
        });
        card.append(form);
        tags.focus();
    }

    /** The result comes back as a change in storage. */
    private async change(doc: LibraryDoc, change: ValueChange) {
        const chat = { key: doc.chatKey };
        if (doc.kind === 'chat') await this.send({ type: 'chat.update', chat, change });
        else await this.send({ type: 'mark.update', chat, message: doc.text || { key: doc.mark!.keys[0] }, change });
        this.byId('status').textContent = '';
    }

    private async open(doc: LibraryDoc) {
        const url = LibrarySearch.chatLink(doc.chat);
        if (!url) throw new Error('the file it came from does not say which chat it is. “Show all” shows the text');
        const keys = doc.kind === 'chat' ? [] : Array.from(new Set([...(doc.text ? [doc.text.key] : []), ...(doc.mark?.keys || [])]));
        const ranks = doc.text ? LibraryDocs.ranks(this.texts.filter(text => text.chat === doc.chatKey), doc.text.key) : {};
        await this.send({ type: 'jump.open', url, target: keys.length ? { keys, ranks } : null });
    }

    private async copy() {
        await navigator.clipboard.writeText(LibrarySearch.toMarkdown(this.results));
        this.byId('status').textContent = `Copied ${this.results.length} results.`;
        setTimeout(() => { this.byId('status').textContent = ''; }, 3000);
    }
} // LibraryPage

new LibraryPage().start().catch(err => {
    console.error('[tagalyst]', err);
    document.getElementById('status')!.textContent = `The library could not be opened: ${err?.message || err}`;
});
