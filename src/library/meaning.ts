/// <reference path="./documents.ts" />
/// <reference path="./ask.ts" />
/// <reference path="../shared/snippets.ts" />
/// <reference path="../worker/meaning-store.ts" />

/** A message that is close to a question in meaning, and the piece of its text that is closest. */
type NearHit = { doc: LibraryDoc; score: number; span: SnippetSpan };

/** The language model. It turns a text into numbers that are alike when texts mean the same, in many languages. */
const MEANING_MODEL = {
    /** Changes when anything does that makes other numbers. */
    id: 'arctic-embed-m-v2:q8:2',
    base: 'https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0/resolve/95c2741480856aa9666782eb4afe11959938017f/',
    /** By the names they are stored under. Another model gets other names. */
    files: {
        'arctic-m-v2/model': { path: 'onnx/model_int8.onnx', size: 310916060, sha256: '03d923bb1850ebdccb068e2f3abd8aa43fe81c50d07d037ef103fe3d0fb78e3b' },
        'arctic-m-v2/tokenizer': { path: 'tokenizer.json', size: 17083009, sha256: 'f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec' },
    } as Record<string, { path: string; size: number; sha256: string }>,
    model: 'arctic-m-v2/model',
    tokenizer: 'arctic-m-v2/tokenizer',
    /** The model was trained with this in front of questions, and nothing in front of texts. */
    question: 'query: ',
};

const MEANING = {
    /** Characters of a piece, if a paragraph is much longer. */
    piece: 600,
    /** A list has often no blank lines, and each of its items may be about something else. */
    items: 200,
    /** Shorter paragraphs, like "It depends:", go with the next one. */
    alone: 60,
    /** Of the title and the prompt that go in front of a message. */
    title: 100,
    prompt: 300,
    /** Shorter messages say too little. */
    shortest: 8,
    /** Below this, nothing in common. Measured, see STORAGE.md. */
    least: 0.2,
    /** From here on it is worth calling it close. Below, right ones and wrong ones look alike. */
    clear: 0.28,
    /** Also left out: what is much farther than the best. */
    ofBest: 0.6,
    perChat: 3,
    shown: 30,
};

/** What each message is about, in memory, to compare a question with. */
class MeaningIndex {
    private readonly records = new Map<string, MeaningRecord>();

    get size() { return this.records.size; }
    get(id: string) { return this.records.get(id); }
    private static readonly known = new WeakMap<LibraryDoc[], Map<string, string>>();

    ids() { return Array.from(this.records.keys()); }
    put(records: MeaningRecord[]) { records.forEach(record => this.records.set(record.id, record)); }
    remove(ids: string[]) { ids.forEach(id => this.records.delete(id)); }
    clear() { this.records.clear(); }

    static has(doc: LibraryDoc) {
        return doc.kind === 'message' && !!doc.text && doc.text.text.trim().length >= MEANING.shortest && !LibraryAsk.isMade(doc);
    }

    /**
     * By message: the title of its chat, and the prompt it answers. "Wait until it doubles" says
     * little without them. They go in front of the first piece, which stands for the message; the
     * later ones may be about something else.
     */
    static contexts(docs: LibraryDoc[]): Map<string, string> {
        let contexts = MeaningIndex.known.get(docs);
        if (!contexts) {
            const messages = docs.filter(doc => doc.kind === 'message');
            const prompts = LibraryAsk.promptsOf(messages);
            const short = (text: string, size: number) => text.slice(0, size).replace(/\s+/g, ' ').trim();
            contexts = new Map(messages.map(doc => {
                const prompt = prompts.get(doc.id);
                return [doc.id, [
                    short(doc.chat.name || doc.chat.title || '', MEANING.title),
                    prompt ? short(LibraryDocs.readable(LibraryAsk.askedIn(prompt)), MEANING.prompt) : '',
                ].filter(Boolean).join('\n')];
            }));
            MeaningIndex.known.set(docs, contexts);
        }
        return contexts;
    }

    static hash(text: string) {
        let hash = 7;
        for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
        return hash;
    }

    /** Up to date: made from this text with this context, by this model. */
    knows(doc: LibraryDoc, context: string) {
        const record = this.records.get(doc.id);
        return !!record && record.of === doc.text?.updatedAt && record.model === MEANING_MODEL.id && record.about === MeaningIndex.hash(context);
    }

    /** What the model gets of a message. */
    static texts(text: string, spans: SnippetSpan[], context: string) {
        return spans.map(({ start, end }, i) => (i || !context ? '' : `${context}\n`) + text.slice(start, end));
    }

    /**
     * Where the topic may change: at each paragraph, with the heading above it, and between the
     * items of a list. A piece about several things is close to none of them.
     */
    static split(text: string): SnippetSpan[] {
        const spans: SnippetSpan[] = [];
        let heading: number | null = null;
        let isLeadIn = false;
        markdownBlocks(text).forEach(({ kind, start, end }) => {
            if (kind === 'heading') {
                heading ??= start;
                isLeadIn = false;
                return;
            }
            const parts = kind === 'text' ? MeaningIndex.items(text, start, end) : [{ start, end }];
            const pieces = parts.flatMap(part => (part.end - part.start <= MEANING.piece * 1.5 ? [part]
                : (snippetStrategies.chars.split(text.slice(part.start, part.end), MEANING.piece) as SnippetSpan[])
                    .map(piece => ({ start: piece.start + part.start, end: piece.end + part.start }))));
            if (heading !== null) pieces[0].start = heading;
            else if (isLeadIn) pieces[0].start = spans.pop()!.start;
            heading = null;
            spans.push(...pieces);
            const last = spans[spans.length - 1];
            isLeadIn = last.end - last.start < MEANING.alone;
        });
        return spans.filter(({ start, end }) => /[\p{L}\p{N}]/u.test(text.slice(start, end)));
    }

    /** A list as groups of whole items, or the text as it is. */
    private static items(text: string, start: number, end: number): SnippetSpan[] {
        const starts = [start, ...Array.from(text.slice(start, end).matchAll(/\n(?=([-*+]|\d+[.)])\s)/g), match => start + match.index! + 1)];
        if (end - start <= MEANING.items || starts.length < 3) return [{ start, end }];
        const groups: SnippetSpan[] = [];
        starts.forEach((from, i) => {
            const to = i + 1 < starts.length ? starts[i + 1] - 1 : end;
            const last = groups[groups.length - 1];
            if (last && to - last.start <= MEANING.items) last.end = to;
            else groups.push({ start: from, end: to });
        });
        return groups;
    }

    /** One byte per number is enough to compare them. */
    static pack(rows: Float32Array) {
        return Int8Array.from(rows, value => Math.round(value * 127));
    }

    /** Everything that has something in common with the question, closest first. */
    near(docs: LibraryDoc[], question: Float32Array): NearHit[] {
        const dims = question.length;
        const hits: NearHit[] = [];
        const contexts = MeaningIndex.contexts(docs);
        docs.forEach(doc => {
            const record = this.records.get(doc.id);
            // Positions of an older text would point to the wrong place.
            if (!record || !this.knows(doc, contexts.get(doc.id) || '')) return;
            const { rows, spans } = record;
            let best = -Infinity;
            let at = 0;
            for (let row = 0; row * dims < rows.length; row++) {
                let sum = 0;
                for (let i = 0, from = row * dims; i < dims; i++) sum += rows[from + i] * question[i];
                if (sum > best) [best, at] = [sum, row];
            }
            if (best / 127 >= MEANING.least) hits.push({ doc, score: best / 127, span: { start: spans[2 * at], end: spans[2 * at + 1] } });
        });
        return hits.sort((a, b) => b.score - a.score || (a.doc.id < b.doc.id ? -1 : 1));
    }

    /** What the search shows besides the messages that have all words. Those with some of them, by id, move up. */
    static closest(near: NearHit[], without: Set<string>, words = new Map<string, number>()): NearHit[] {
        const least = near.length ? near[0].score * MEANING.ofBest : 0;
        const total = ({ doc, score }: NearHit) => score + ASKING.words * (words.get(doc.id) || 0);
        const perChat = new Map<string, number>();
        const texts = new Set<string>();
        return near.filter(({ score }) => score >= least).sort((a, b) => total(b) - total(a)).filter(({ doc }) => {
            const n = perChat.get(doc.chatKey) || 0;
            const text = doc.text!.text.trim();
            if (without.has(doc.id) || n >= MEANING.perChat || texts.has(text)) return false;
            perChat.set(doc.chatKey, n + 1);
            texts.add(text);
            return true;
        }).slice(0, MEANING.shown);
    }
} // MeaningIndex

Object.assign(globalThis as any, { MeaningIndex, MEANING, MEANING_MODEL });
