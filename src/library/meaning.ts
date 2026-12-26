/// <reference path="./documents.ts" />
/// <reference path="../worker/meaning-store.ts" />

/** A message that is close to a question in meaning, and the piece of its text that is closest. */
type NearHit = { doc: LibraryDoc; score: number; span: SnippetSpan };

/** The language model. It turns a text into numbers that are alike when texts mean the same, in 50 languages. */
const MEANING_MODEL = {
    /** Changes when anything does that makes other numbers. */
    id: 'MiniLM-L12-v2:q8:1',
    base: 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900/',
    files: {
        model: { path: 'onnx/model_quantized.onnx', size: 118308126, sha256: '66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc' },
        tokenizer: { path: 'tokenizer.json', size: 17082913, sha256: 'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441' },
    } as Record<string, { path: string; size: number; sha256: string }>,
};

const MEANING = {
    /** Characters of a piece. The model was trained on texts of about this length. */
    piece: 600,
    /** Shorter messages say too little. */
    shortest: 8,
    /** Below this, nothing in common. Measured, see STORAGE.md. */
    least: 0.25,
    /** Also left out: what is much farther than the best. */
    ofBest: 0.5,
    perChat: 3,
    shown: 30,
};

/** What each message is about, in memory, to compare a question with. */
class MeaningIndex {
    private readonly records = new Map<string, MeaningRecord>();

    get size() { return this.records.size; }
    get(id: string) { return this.records.get(id); }
    ids() { return Array.from(this.records.keys()); }
    put(records: MeaningRecord[]) { records.forEach(record => this.records.set(record.id, record)); }
    remove(ids: string[]) { ids.forEach(id => this.records.delete(id)); }
    clear() { this.records.clear(); }

    static has(doc: LibraryDoc) {
        return doc.kind === 'message' && !!doc.text && doc.text.text.trim().length >= MEANING.shortest && !LibraryAsk.isMade(doc);
    }

    /** Up to date: made from this text, by this model. */
    knows(doc: LibraryDoc) {
        const record = this.records.get(doc.id);
        return !!record && record.of === doc.text?.updatedAt && record.model === MEANING_MODEL.id;
    }

    /** Whole paragraphs where possible, and nothing much longer than a piece. */
    static split(text: string): SnippetSpan[] {
        const cut = (part: string) => snippetStrategies.chars.split(part, MEANING.piece) as SnippetSpan[];
        return (snippetStrategies.logic.split(text, MEANING.piece) as SnippetSpan[])
            .flatMap(span => (span.end - span.start <= MEANING.piece * 1.5 ? [span]
                : cut(text.slice(span.start, span.end)).map(part => ({ start: part.start + span.start, end: part.end + span.start }))))
            .filter(({ start, end }) => /[\p{L}\p{N}]/u.test(text.slice(start, end)));
    }

    /** One byte per number is enough to compare them. */
    static pack(rows: Float32Array) {
        return Int8Array.from(rows, value => Math.round(value * 127));
    }

    /** Everything that has something in common with the question, closest first. */
    near(docs: LibraryDoc[], question: Float32Array): NearHit[] {
        const dims = question.length;
        const hits: NearHit[] = [];
        docs.forEach(doc => {
            const record = this.records.get(doc.id);
            // Positions of an older text would point to the wrong place.
            if (!record || !this.knows(doc)) return;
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

    /** What the search shows besides the messages that have the words. */
    static closest(near: NearHit[], without: Set<string>): NearHit[] {
        const perChat = new Map<string, number>();
        const texts = new Set<string>();
        return near.filter(({ doc, score }) => {
            const n = perChat.get(doc.chatKey) || 0;
            const text = doc.text!.text.trim();
            if (score < near[0].score * MEANING.ofBest || without.has(doc.id) || n >= MEANING.perChat || texts.has(text)) return false;
            perChat.set(doc.chatKey, n + 1);
            texts.add(text);
            return true;
        }).slice(0, MEANING.shown);
    }
} // MeaningIndex

Object.assign(globalThis as any, { MeaningIndex, MEANING, MEANING_MODEL });
