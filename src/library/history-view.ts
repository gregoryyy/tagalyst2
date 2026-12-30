/// <reference path="./history.ts" />
/// <reference path="./search.ts" />

type HistoryPage = {
    docs(): LibraryDoc[];
    orders(): Record<string, string[]>;
    open(doc: LibraryDoc): Promise<void>;
    filter(hits: LibraryHit[]): LibraryHit[];
    showFilters(hits: LibraryHit[]): void;
    fail(err: unknown): void;
};

/** What the user did last, in whichever chat, project or site it was. */
class HistoryView {
    private static readonly pageSize = 100;
    private readonly root = document.getElementById('history')!;
    private readonly list = document.getElementById('history-days')!;
    private readonly empty = document.getElementById('history-empty')!;
    private readonly more = document.getElementById('history-more')!;
    private readonly undated = document.getElementById('history-undated') as HTMLDetailsElement;
    private shown = HistoryView.pageSize;
    private shownUndated = HistoryView.pageSize;

    constructor(private readonly page: HistoryPage, private readonly onShown: (shown: boolean) => void) {
        this.more.addEventListener('click', () => { this.shown += HistoryView.pageSize; this.refresh(); });
        document.getElementById('history-undated-more')!.addEventListener('click', () => { this.shownUndated += HistoryView.pageSize; this.refresh(); });
    }

    get isOpen() {
        return !this.root.hidden;
    }

    show() {
        this.root.hidden = false;
        this.shown = this.shownUndated = HistoryView.pageSize;
        this.onShown(true);
        this.refresh();
    }

    close() {
        if (!this.isOpen) return;
        this.root.hidden = true;
        this.onShown(false);
    }

    /** Call when the library or the filters have changed. */
    refresh() {
        if (!this.isOpen) return;
        const docs = this.page.docs();
        const chats = docs.filter(({ kind }) => kind === 'chat').map(doc => ({ doc, score: 0 }));
        this.page.showFilters(chats);
        const chosen = new Set(this.page.filter(chats).map(({ doc }) => doc.chatKey));
        const { days, undated } = LibraryHistory.build(docs.filter(({ chatKey }) => chosen.has(chatKey)), this.page.orders());
        const byId = new Map(docs.map(doc => [doc.id, doc]));

        let room = this.shown;
        this.list.replaceChildren(...days.flatMap(({ start, entries }) => {
            if (room <= 0) return [];
            const some = entries.slice(0, room);
            room -= some.length;
            const section = this.make('section');
            const items = this.make('ul');
            items.append(...some.map(entry => this.entry(entry, byId)));
            section.append(this.make('h2', HistoryView.nameOf(start)), items);
            return [section];
        }));
        this.more.hidden = days.reduce((sum, { entries }) => sum + entries.length, 0) <= this.shown;
        this.empty.hidden = days.length > 0;
        this.undated.hidden = !undated.length;
        this.undated.querySelector('summary')!.textContent = `${undated.length.toLocaleString()} ${undated.length === 1 ? 'chat' : 'chats'} without a date`;
        this.undated.querySelector('ul')!.replaceChildren(...undated.slice(0, this.shownUndated).map(doc => {
            const item = this.make('li');
            item.dataset.chat = doc.chatKey;
            item.append(this.title(doc.chat, doc));
            return item;
        }));
        document.getElementById('history-undated-more')!.hidden = undated.length <= this.shownUndated;
    }

    private static nameOf(start: number) {
        const today = new Date();
        const day = (back: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime();
        if (start === day(0)) return 'Today';
        if (start === day(1)) return 'Yesterday';
        const date = new Date(start);
        return date.toLocaleDateString(undefined, {
            weekday: 'long', day: 'numeric', month: 'long', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
        });
    }

    private entry(entry: HistoryEntry, byId: Map<string, LibraryDoc>) {
        const { chat, chatKey, last } = entry;
        const item = this.make('li');
        item.dataset.chat = chatKey;
        const time = this.make('time', new Date(entry.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
        time.dateTime = new Date(entry.at).toISOString();
        if (!entry.exact) {
            time.prepend('by ');
            time.title = 'Written before this time, when Tagalyst saw it for the first time';
        }
        const body = this.make('div');
        body.append(this.title(chat, last || byId.get(chatKey)!));
        if (last) {
            const shown = entry.prompts + entry.answers ? LibraryHistory.promptOf(last, key => byId.get(`${chatKey}#${key}`)) : last;
            const text = LibraryDocs.bodyOf(shown).replace(/\s+/g, ' ').trim();
            if (text) body.append(this.make('p', text.length > 200 ? `${text.slice(0, 200)}…` : text));
        }
        const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '');
        const facts = [
            count(entry.prompts, 'prompt', 'prompts') || count(entry.answers, 'answer', 'answers'), count(entry.marks, 'mark', 'marks'),
            entry.unread ? 'has gone on elsewhere and is not indexed again yet' : '',
        ].filter(Boolean).join(' · ');
        body.append(this.make('small', facts));
        item.append(time, body);
        return item;
    }

    private title(chat: ChatRecord, target: LibraryDoc) {
        const head = this.make('div');
        const open = this.make('button', LibraryDocs.titleOf(chat));
        open.type = 'button';
        open.className = 'open';
        open.addEventListener('click', () => this.page.open(target).catch(err => this.page.fail(err)));
        const place = this.make('span', [SITES[chat.site]?.label || chat.site, chat.project].filter(Boolean).join(' · '));
        place.className = 'place';
        head.append(open, place);
        return head;
    }

    private make<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
        const el = document.createElement(tag);
        if (text) el.textContent = text;
        return el;
    }
} // HistoryView

(globalThis as any).HistoryView = HistoryView;
