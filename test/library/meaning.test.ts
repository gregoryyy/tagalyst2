import { ASKING, LibraryAsk, LibraryDocs, LibrarySearch, MEANING, MEANING_MODEL, MeaningIndex } from '../test-exports';

type Message = [key: string, role: string, text: string];
const library = (chats: Record<string, Message[]>) => LibraryDocs.build({}, Object.entries(chats).flatMap(([id, messages]) =>
    messages.map(([key, role, text], ordinal) => ({
        chat: `chat:claude:${id}`, key, role, text, hash: '', prefix: '', lasting: true, ordinal, savedAt: 1, updatedAt: 5,
    }))) as any);
const doc = (docs: any[], key: string) => docs.find(one => one.text?.key === key);
const keys = (hits: any[]) => hits.map(hit => hit.doc.text.key);
/** One piece per vector, all in the same direction as the axes. */
const record = (one: any, rows: number[][], spans = rows.flatMap((_, i) => [i, i + 1])) =>
    ({ id: one.id, of: one.text.updatedAt, model: MEANING_MODEL.id, spans, rows: MeaningIndex.pack(new Float32Array(rows.flat())) });

describe('the pieces of a text', () => {
    it('cover it, are not much longer than wanted, and leave out what has no words', () => {
        const words = 'word '.repeat(700).trim();
        const text = `# Title\n\nShort.\n\n${words}\n\n---\n\n\`\`\`\n${'code line\n'.repeat(300)}\`\`\``;
        const spans = MeaningIndex.split(text);
        expect(Math.max(...spans.map(({ start, end }: any) => end - start))).toBeLessThanOrEqual(MEANING.piece * 1.5);
        const covered = spans.map(({ start, end }: any) => text.slice(start, end)).join(' ');
        expect(covered.match(/word/g)).toHaveLength(700);
        expect(covered.match(/code line/g)).toHaveLength(300);
        expect(MeaningIndex.split('---\n\n***')).toEqual([]);
    });
});

describe('closeness in meaning', () => {
    const docs = library({
        a: [['q', 'user', 'What about this?'], ['r', 'assistant', 'An answer in two pieces'], ['s', 'user', 'ok']],
        b: [['t', 'assistant', 'Something different']],
    });
    const index = new MeaningIndex();
    index.put([record(doc(docs, 'r'), [[0, 1, 0], [0.8, 0.6, 0]], [0, 9, 10, 23]), record(doc(docs, 't'), [[0, 0, 1]]), record(doc(docs, 'q'), [[1, 0, 0]])]);

    it('is that of the closest piece, and leaves out what has nothing in common', () => {
        const near = index.near(docs, new Float32Array([1, 0, 0]));
        expect(keys(near)).toEqual(['q', 'r']);
        expect(near[1].score).toBeCloseTo(0.8, 1);
        expect(near[1].span).toEqual({ start: 10, end: 23 });
    });

    it('does not use what was made of an older text or by another model', () => {
        const old = new MeaningIndex();
        old.put([{ ...record(doc(docs, 'q'), [[1, 0, 0]]), of: 4 }, { ...record(doc(docs, 'r'), [[1, 0, 0]]), model: 'other' }]);
        expect(old.knows(doc(docs, 'q'))).toBe(false);
        expect(old.near(docs, new Float32Array([1, 0, 0]))).toEqual([]);
    });

    it('is not asked of chats, very short messages, or questions made here', () => {
        const made = library({ c: [['m', 'user', `${LibraryAsk.FIRST_LINE}\n\nMy question: x`]] });
        expect([...docs, ...made].filter(MeaningIndex.has).map((one: any) => one.text.key)).toEqual(['q', 'r', 't']);
    });

    it('shows a few per chat, and none that the words have found', () => {
        const many = library({ a: Array.from({ length: 9 }, (_, i): Message => [`m${i}`, 'user', `Message number ${i}`]), b: [['x', 'user', 'Another one'], ['y', 'user', 'Far away']] });
        const near = many.filter(MeaningIndex.has).map((one: any, i: number) => ({ doc: one, score: one.text.key === 'y' ? 0.3 : 0.9 - i / 100, span: { start: 0, end: 3 } }));
        expect(keys(MeaningIndex.closest(near, new Set([near[0].doc.id])))).toEqual(['m1', 'm2', 'm3', 'x']);
        expect(MeaningIndex.closest([], new Set())).toEqual([]);
    });

    it('shows the piece that is close', async () => {
        expect(await LibrarySearch.excerpt(doc(docs, 'r'), 'x', {}, { start: 10, end: 23 })).toEqual({ text: 'in two pieces', before: true, after: false });
    });
});

describe('words and meaning together, for a question', () => {
    const docs = library({
        a: [['p1', 'user', 'Why is my loaf heavy?'], ['a1', 'assistant', 'Let it ferment longer.']],
        b: [['p2', 'user', 'Tell me about boats'], ['a2', 'assistant', 'They float.']],
        c: [['p3', 'user', 'A prompt without an answer']],
    });
    const near = (key: string, score: number) => ({ doc: doc(docs, key), score, span: { start: 0, end: 5 } });
    const words = (key: string) => ({ doc: doc(docs, key), score: 1 });

    it('puts what both have found first, whatever their scores', () => {
        expect(keys(LibraryAsk.blend(docs, [words('a2'), words('a1')], [near('a1', 0.4)]))).toEqual(['a1', 'a2']);
    });

    it('brings the answer to a prompt that is close', () => {
        const hits = LibraryAsk.blend(docs, [], [near('p1', 0.8), near('p3', 0.5)]);
        expect(keys(hits)).toEqual(['a1', 'p3']);
        expect(hits[0].near).toBeUndefined();
    });

    it('keeps the piece that is close when a long message is cut', async () => {
        const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${'about nothing much '.repeat(12)}`.trim());
        filler.splice(25, 0, 'Dough needs warmth.');
        const text = filler.join('\n\n');
        const [one] = library({ d: [['l', 'assistant', text]] }).filter((d: any) => d.kind === 'message');
        const start = text.indexOf('Dough');
        const [source] = await LibraryAsk.sources([one], [{ doc: one, score: 1, near: { start, end: start + 19 } }], 'bread');
        expect(source.text).toContain('Dough needs warmth.');
        expect(source.text.length).toBeLessThan(ASKING.perMessage + 100);
    });

    it('tells the AI how the excerpts were found', () => {
        const chats = { lines: ['- One'], all: 1 };
        expect(LibraryAsk.message('x', [], chats)).toContain('found by their words only');
        expect(LibraryAsk.message('x', [], chats, true)).toContain('found by a small language model and by their words');
    });
});
