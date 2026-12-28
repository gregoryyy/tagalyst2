/// <reference path="./documents.ts" />
/// <reference path="./ranking.ts" />
/// <reference path="./facets.ts" />
/// <reference path="../shared/snippets.ts" />
/// <reference path="../sites/history-formats.ts" />

/** `near`: found by its meaning, and the piece of the text that made it so. `weak`: that may be chance. */
type LibraryHit = { doc: LibraryDoc; score: number; near?: SnippetSpan; weak?: boolean };
/** Chosen values by facet. Within a facet any of them will do; between facets all must fit. */
type FacetChoice = Record<string, string[]>;
type FacetCount = { value: string; count: number };

namespace LibrarySearch {
    /** Of a message itself; title and project belong to its chat. */
    const OWN: LibraryField[] = ['text', 'tags', 'note', 'highlights'];
    const OF_CHAT: LibraryField[] = ['title', 'project'];

    /** Words, and phrases in quotes. */
    export function parse(query: string): string[] {
        const terms = Array.from(query.matchAll(/"([^"]+)"?|(\S+)/g)).map(m => LibraryDocs.fold(m[1] ?? m[2]).trim().replace(/^"$/, ''));
        return Array.from(new Set(terms.filter(Boolean)));
    }

    /** In Markdown some characters have a backslash in front. */
    const escaped = (term: string) => term.replace(/([\\`*_{}[\]$])/g, '\\$1');
    const inText = (text: string, term: string) => count(text, term) || (escaped(term) !== term ? count(text, escaped(term)) : 0);

    function count(text: string, term: string) {
        let n = 0;
        for (let at = text.indexOf(term); at >= 0 && n < 20; at = text.indexOf(term, at + term.length)) n++;
        return n;
    }

    /** All words must be found. Without a query: everything the user has marked. */
    export function find(docs: LibraryDoc[], query: string, now: number): LibraryHit[] {
        const terms = parse(query);
        const hits: LibraryHit[] = [];
        docs.forEach(doc => {
            if (!terms.length) {
                if (!Records.isEmpty(LibraryDocs.valueOf(doc))) hits.push({ doc, score: 0 });
                return;
            }
            const counts: HitFacts['counts'] = [];
            let own = false;
            const text = LibraryDocs.textOf(doc);
            for (const term of terms) {
                const found: HitFacts['counts'][number] = {};
                for (const field of [...OWN, ...OF_CHAT]) {
                    const n = field === 'text' ? inText(text, term) : count(doc.fields[field], term);
                    if (!n) continue;
                    found[field] = n;
                    own ||= doc.kind === 'chat' || OWN.includes(field);
                }
                if (!Object.keys(found).length) return;
                counts.push(found);
            }
            // A title alone finds the chat, not each of its messages.
            if (own) hits.push({ doc, score: rankHit({ doc, counts, now }) });
        });
        return hits;
    }

    export function sort(hits: LibraryHit[], by: 'relevance' | 'newest') {
        const newer = (a: LibraryHit, b: LibraryHit) => (b.doc.time ?? -1) - (a.doc.time ?? -1);
        return [...hits].sort((a, b) => (by === 'relevance' && b.score - a.score) || newer(a, b) || (a.doc.id < b.doc.id ? -1 : 1));
    }

    const fits = (doc: LibraryDoc, facet: Facet, choice: FacetChoice, now: number) =>
        !choice[facet.name]?.length || facet.values(doc, now).some(value => choice[facet.name].includes(value));

    export function filter(hits: LibraryHit[], choice: FacetChoice, now: number, except?: Facet) {
        const active = libraryFacets.filter(facet => facet !== except && choice[facet.name]?.length);
        return active.length ? hits.filter(({ doc }) => active.every(facet => fits(doc, facet, choice, now))) : hits;
    }

    /** What choosing each value would give, with the other facets as they are. */
    export function countFacet(hits: LibraryHit[], facet: Facet, choice: FacetChoice, now: number): FacetCount[] {
        const counts = new Map<string, number>((choice[facet.name] || []).map(value => [value, 0]));
        filter(hits, choice, now, facet).forEach(({ doc }) => facet.values(doc, now).forEach(value => counts.set(value, (counts.get(value) || 0) + 1)));
        const place = (value: string) => facet.order?.indexOf(value) ?? 0;
        return Array.from(counts, ([value, n]) => ({ value, count: n }))
            .sort((a, b) => place(a.value) - place(b.value) || b.count - a.count || a.value.localeCompare(b.value));
    }

    /** The snippet that has most of the query. */
    export async function excerpt(doc: LibraryDoc, query: string, config: SnippetConfig, near?: SnippetSpan) {
        const body = LibraryDocs.bodyOf(doc);
        if (near) return { text: body.slice(near.start, near.end), before: near.start > 0, after: near.end < body.trimEnd().length };
        const terms = parse(query);
        const spans = await splitSnippets(body, config);
        const folded = LibraryDocs.textOf(doc);
        let best = spans[0] || { start: 0, end: 0 };
        let most = 0;
        spans.forEach(span => {
            const part = folded.slice(span.start, span.end);
            const found = terms.filter(term => inText(part, term)).length;
            if (found > most) [best, most] = [span, found];
        });
        const text = body.slice(best.start, best.end);
        return { text, before: best.start > 0, after: best.end < body.trimEnd().length };
    }

    /** Positions of the words, without overlaps. */
    export function findAll(text: string, terms: string[]): SnippetSpan[] {
        const folded = LibraryDocs.fold(text);
        const spans: SnippetSpan[] = [];
        terms.forEach(term => {
            for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length)) spans.push({ start: at, end: at + term.length });
        });
        spans.sort((a, b) => a.start - b.start || b.end - a.end);
        return spans.reduce<SnippetSpan[]>((joined, span) => {
            const last = joined[joined.length - 1];
            if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
            else joined.push({ ...span });
            return joined;
        }, []);
    }

    export function highlight(text: string, spans: SnippetSpan[]) {
        const parts: Array<string | HTMLElement> = [];
        let at = 0;
        spans.forEach(({ start, end }) => {
            const mark = document.createElement('mark');
            mark.textContent = text.slice(start, end);
            parts.push(text.slice(at, start), mark);
            at = end;
        });
        return [...parts, text.slice(at)];
    }

    /** The results as Markdown, chat by chat, with whole messages. */
    export function toMarkdown(hits: LibraryHit[]): string {
        const chats = new Map<string, LibraryDoc[]>();
        hits.forEach(({ doc }) => chats.set(doc.chatKey, [...(chats.get(doc.chatKey) || []), doc]));
        return Array.from(chats.values()).map(docs => {
            const { chat } = docs[0];
            const attached = (value: MarkValue) => [
                value.starred && '★',
                value.tags?.length && `Tags: ${value.tags.join(', ')}`,
                value.note && `Note: ${value.note}`,
                ...(value.highlights || []).map(h => `Highlight: ${h.text}${h.annotation ? ` (${h.annotation})` : ''}`),
            ].filter(Boolean).map(line => `> ${String(line).replace(/\n/g, '\n> ')}`).join('\n>\n');
            const link = chatLink(chat);
            const parts = [`## ${LibraryDocs.titleOf(chat)}`, link && `<${link}>`, attached(chat)];
            LibraryDocs.inSequence(docs.filter(doc => doc.kind === 'message'))
                .forEach(doc => {
                    const role = doc.text?.role || doc.mark?.role;
                    parts.push(`### ${role === 'user' ? 'Prompt' : role === 'assistant' ? 'Response' : 'Message'}`, attached(doc.mark || {}), LibraryDocs.bodyOf(doc));
                });
            return parts.filter(Boolean).join('\n\n');
        }).join('\n\n');
    }

    /** Null if it is not known, as for what Google's list of activities says about Gemini. */
    export function chatLink(chat: ChatRecord): string | null {
        if (chat.chatId.startsWith(HistoryForm.LISTED)) return null;
        const site = SITES[chat.site];
        return chat.url || (site ? `https://${site.hosts[0]}${site.chatPath(chat.chatId)}` : null);
    }
}

(globalThis as any).LibrarySearch = LibrarySearch;
