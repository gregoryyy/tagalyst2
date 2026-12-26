/// <reference path="./search.ts" />
/// <reference path="./markdown-view.ts" />

/** Stored under "doc:<label>": the messages with this label, put in order. */
type LabelDocument = { title?: string; order?: string[] };

type DocumentPage = {
    send(command: object): Promise<any>;
    docs(): LibraryDoc[];
    documents(): Record<string, LabelDocument>;
    removeLabel(doc: LibraryDoc, label: string): Promise<void>;
    open(doc: LibraryDoc): Promise<void>;
    fail(err: unknown): void;
};

namespace LabelDocuments {
    export const PREFIX = 'doc:';

    /** In the stored order; what was labeled since comes at the end, chat by chat. */
    export function messages(docs: LibraryDoc[], label: string, { order = [] }: LabelDocument = {}): LibraryDoc[] {
        const labeled = docs.filter(doc => doc.kind === 'message' && doc.mark?.tags?.includes(label));
        const place = new Map(order.map((id, i) => [id, i]));
        const known = labeled.filter(doc => place.has(idOf(doc))).sort((a, b) => place.get(idOf(a))! - place.get(idOf(b))!);
        const chats = new Map<string, LibraryDoc[]>();
        labeled.filter(doc => !place.has(idOf(doc))).forEach(doc => chats.set(doc.chatKey, [...(chats.get(doc.chatKey) || []), doc]));
        return [...known, ...Array.from(chats.values()).flatMap(LibraryDocs.inSequence)];
    }

    /** Stays when the message gets another name in its chat. */
    export const idOf = (doc: LibraryDoc) => `${doc.chatKey}#${doc.markId}`;

    export function toMarkdown(title: string, docs: LibraryDoc[]): string {
        const parts = [`# ${title}`];
        docs.forEach((doc, i) => {
            parts.push(LibraryDocs.bodyOf(doc));
            // One source for neighbours from the same chat.
            if (docs[i + 1]?.chatKey === doc.chatKey) return;
            const name = LibraryDocs.titleOf(doc.chat).replace(/([\\[\]*_`])/g, '\\$1');
            const link = LibrarySearch.chatLink(doc.chat);
            parts.push(`*Source: ${link ? `[${name}](${link})` : name}*`);
        });
        return `${parts.filter(Boolean).join('\n\n')}\n`;
    }
}

/** Puts the messages with one label together: order, title, and out as Markdown or on paper. */
class DocumentView {
    private label = '';
    private readonly root = document.getElementById('document')!;
    private readonly title = document.getElementById('document-title') as HTMLInputElement;
    private readonly picker = document.getElementById('document-label') as HTMLSelectElement;
    private readonly list = document.getElementById('document-messages')!;
    private readonly status = document.getElementById('document-status')!;

    constructor(private readonly page: DocumentPage, private readonly onShown: (shown: boolean) => void) {
        const on = (id: string, action: () => unknown) => document.getElementById(id)!.addEventListener('click', async () => {
            try { await action(); } catch (err) { page.fail(err); }
        });
        this.picker.addEventListener('change', () => this.show(this.picker.value));
        this.title.addEventListener('change', () => this.save({ title: this.title.value.trim() || undefined }).catch(page.fail));
        on('document-close', () => this.close());
        on('document-copy', async () => {
            await navigator.clipboard.writeText(this.markdown());
            this.say('Copied.');
        });
        on('document-save', () => {
            const url = URL.createObjectURL(new Blob([this.markdown()], { type: 'text/markdown' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = `${this.title.value.replace(/[<>:"/\\|?*]/g, ' ').trim() || this.label}.md`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
        });
        on('document-print', async () => {
            document.body.classList.add('printing');
            try {
                this.refresh(); // diagrams for white paper
                await MarkdownView.finish(this.list);
                window.print();
            } finally {
                document.body.classList.remove('printing');
                this.refresh();
            }
        });
    }

    get isOpen() {
        return !this.root.hidden;
    }

    show(label?: string) {
        const labels = this.labels();
        this.label = label && labels.includes(label) ? label : labels[0] || '';
        this.root.hidden = false;
        this.onShown(true);
        this.refresh();
    }

    close() {
        if (!this.isOpen) return;
        this.root.hidden = true;
        this.onShown(false);
    }

    refresh() {
        if (!this.isOpen) return;
        const labels = this.labels();
        if (this.label && !labels.includes(this.label)) labels.unshift(this.label);
        this.picker.replaceChildren(...labels.map(name => new Option(name, name, false, name === this.label)));
        if (document.activeElement !== this.title) this.title.value = this.stored().title || this.label;
        const docs = this.messages();
        const top = window.scrollY;
        this.list.replaceChildren(...docs.map((doc, i) => this.entry(doc, i, docs)));
        window.scrollTo({ top });
        this.say(this.label ? `${docs.length} ${docs.length === 1 ? 'message' : 'messages'} with the label “${this.label}”`
            : 'Give messages a tag, in a chat or in the search results. All messages with the same tag make a document.');
    }

    private say(text: string) {
        this.status.textContent = text;
    }

    private labels(): string[] {
        const counts = new Map<string, number>();
        this.page.docs().forEach(doc => {
            if (doc.kind === 'message') doc.mark?.tags?.forEach(tag => counts.set(tag, (counts.get(tag) || 0) + 1));
        });
        return Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
    }

    private stored(): LabelDocument {
        return this.page.documents()[LabelDocuments.PREFIX + this.label] || {};
    }

    private messages() {
        return this.label ? LabelDocuments.messages(this.page.docs(), this.label, this.stored()) : [];
    }

    private markdown() {
        return LabelDocuments.toMarkdown(this.title.value.trim() || this.label, this.messages());
    }

    private async save(change: LabelDocument) {
        await this.page.send({ type: 'doc.update', label: this.label, value: { ...this.stored(), ...change } });
    }

    private entry(doc: LibraryDoc, i: number, docs: LibraryDoc[]) {
        const make = (tag: string, className: string, text = '') => {
            const el = document.createElement(tag);
            el.className = className;
            el.textContent = text;
            return el;
        };
        const entry = make('article', '');
        entry.dataset.id = doc.id;
        const bar = make('div', 'actions');
        const button = (text: string, title: string, action: () => Promise<unknown>, disabled = false) => {
            const el = make('button', '', text) as HTMLButtonElement;
            Object.assign(el, { title, disabled });
            el.setAttribute('aria-label', title);
            el.addEventListener('click', () => action().catch(err => this.page.fail(err)));
            bar.append(el);
        };
        const move = (to: number) => {
            const order = docs.map(LabelDocuments.idOf);
            order.splice(to, 0, ...order.splice(i, 1));
            return this.save({ order });
        };
        button('↑', 'Move up', () => move(i - 1), i === 0);
        button('↓', 'Move down', () => move(i + 1), i === docs.length - 1);
        button('Open', 'Open in its chat', () => this.page.open(doc));
        button('Take out', `Remove the label “${this.label}” from this message`, () => this.page.removeLabel(doc, this.label));
        const body = make('div', 'body text');
        MarkdownView.render(body, LibraryDocs.bodyOf(doc) || 'The text is not known yet. Open the chat once to fetch it.', doc.text?.role || doc.mark?.role || '');
        entry.append(bar, body);
        if (docs[i + 1]?.chatKey !== doc.chatKey) entry.append(make('p', 'info', `Source: ${LibraryDocs.titleOf(doc.chat)}`));
        return entry;
    }
} // DocumentView

Object.assign(globalThis as any, { LabelDocuments, DocumentView });
