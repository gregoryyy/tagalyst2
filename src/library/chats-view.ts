/// <reference path="./statistics.ts" />
/// <reference path="./search.ts" />

type ChatsPage = {
    docs(): LibraryDoc[];
    texts(): TextRecord[];
    open(doc: LibraryDoc): Promise<void>;
    filter(hits: LibraryHit[]): LibraryHit[];
    showFilters(hits: LibraryHit[]): void;
    fail(err: unknown): void;
};
type ChatLine = { doc: LibraryDoc; statistics: ChatStatistics };

/** All chats of the library in a table, with what is in them. */
class ChatsView {
    private static readonly pageSize = 200;
    private static readonly none = LibraryStatistics.ofTexts([]);
    private static readonly columns: Array<{ name: string; label: string; value(row: ChatLine): number | string; show?(row: ChatLine): string }> = [
        { name: 'title', label: 'Chat', value: ({ doc }) => LibraryDocs.titleOf(doc.chat).toLowerCase() },
        // A chat that is not here as a whole can have more: the page has said how many.
        { name: 'prompts', label: 'Prompts', value: ({ doc, statistics }) => Math.max(statistics.prompts, doc.chat.promptCount || 0) },
        { name: 'words', label: 'Words', value: ({ statistics }) => statistics.words },
        { name: 'code', label: 'Code', value: ({ statistics }) => statistics.code },
        { name: 'formulas', label: 'Formulas', value: ({ statistics }) => statistics.formulas },
        { name: 'drawings', label: 'Drawings', value: ({ statistics }) => statistics.drawings },
        {
            name: 'saved', label: 'Indexed', value: ({ doc }) => (Records.isWhole(doc.chat) ? doc.chat.readAt! : 0),
            show: ({ doc, statistics }) => (Records.isWhole(doc.chat) ? new Date(doc.chat.readAt!).toLocaleDateString() : statistics.messages ? 'in part' : 'no'),
        },
    ];
    private readonly root = document.getElementById('chats')!;
    private readonly head = document.getElementById('chats-head')!;
    private readonly body = document.getElementById('chats-body')!;
    private readonly summary = document.getElementById('chats-summary')!;
    private readonly more = document.getElementById('chats-more')!;
    private readonly counter = new LibraryStatistics.Counter();
    private sortBy = 'words';
    private descending = true;
    private shown = ChatsView.pageSize;
    private run = 0;

    constructor(private readonly page: ChatsPage, private readonly onShown: (shown: boolean) => void) {
        this.head.append(...ChatsView.columns.map(({ name, label }) => {
            const cell = document.createElement('th');
            cell.dataset.column = name;
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.addEventListener('click', () => {
                this.descending = this.sortBy === name ? !this.descending : name !== 'title';
                this.sortBy = name;
                this.refresh();
            });
            cell.append(button);
            return cell;
        }));
        this.more.addEventListener('click', () => { this.shown += ChatsView.pageSize; this.refresh(); });
    }

    get isOpen() {
        return !this.root.hidden;
    }

    show() {
        this.root.hidden = false;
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
        if (this.isOpen) this.render().catch(err => this.page.fail(err));
    }

    private async render() {
        const run = ++this.run;
        const all = this.page.docs().filter(({ kind }) => kind === 'chat').map(doc => ({ doc, score: 0 }));
        this.page.showFilters(all);
        const texts = new Map<string, TextRecord[]>();
        this.page.texts().forEach(text => {
            if (!texts.has(text.chat)) texts.set(text.chat, []);
            texts.get(text.chat)!.push(text);
        });
        const counted = await this.counter.count(texts, () => run === this.run);
        if (!counted || run !== this.run) return;
        const rows = this.page.filter(all).map(({ doc }) => ({ doc, statistics: counted.get(doc.chatKey) || ChatsView.none }));
        const column = ChatsView.columns.find(({ name }) => name === this.sortBy)!;
        const sign = this.descending ? -1 : 1;
        rows.sort((a, b) => {
            const [x, y] = [column.value(a), column.value(b)];
            return (x < y ? -sign : x > y ? sign : 0) || (a.doc.id < b.doc.id ? -1 : 1);
        });
        this.head.querySelectorAll<HTMLElement>('th').forEach(cell => {
            cell.setAttribute('aria-sort', cell.dataset.column !== this.sortBy ? 'none' : this.descending ? 'descending' : 'ascending');
        });
        this.body.replaceChildren(...rows.slice(0, this.shown).map(row => this.row(row)));
        this.more.hidden = rows.length <= this.shown;
        const sum = (field: keyof ChatStatistics) => rows.reduce((total, { statistics }) => total + statistics[field], 0).toLocaleString();
        const whole = rows.filter(({ doc }) => Records.isWhole(doc.chat)).length;
        this.summary.textContent = rows.length
            ? `${rows.length.toLocaleString()} ${rows.length === 1 ? 'chat' : 'chats'}, ${whole.toLocaleString()} in the index as a whole. ${sum('messages')} messages, ${sum('words')} words, ${sum('code')} pieces of code, ${sum('formulas')} formulas, ${sum('drawings')} drawings.`
            : 'No chats yet.';
    }

    private row(row: ChatLine) {
        const { doc } = row;
        const line = document.createElement('tr');
        line.dataset.id = doc.id;
        ChatsView.columns.forEach(({ name, value, show }) => {
            const cell = document.createElement('td');
            if (name === 'title') {
                const open = document.createElement('button');
                open.type = 'button';
                open.className = 'open';
                open.textContent = LibraryDocs.titleOf(doc.chat);
                open.addEventListener('click', () => this.page.open(doc).catch(err => this.page.fail(err)));
                const info = document.createElement('small');
                info.textContent = [SITES[doc.chat.site]?.label || doc.chat.site, doc.chat.project].filter(Boolean).join(' · ');
                cell.append(open, info);
            } else {
                cell.textContent = show ? show(row) : value(row).toLocaleString();
            }
            line.append(cell);
        });
        return line;
    }
} // ChatsView

(globalThis as any).ChatsView = ChatsView;
