import { ASKING, LibraryAsk, LibraryDocs, LibrarySearch, MEANING, MEANING_MODEL, MeaningIndex } from '../test-exports';

type Message = [key: string, role: string, text: string];
const library = (chats: Record<string, Message[]>) => LibraryDocs.build({}, Object.entries(chats).flatMap(([id, messages]) =>
    messages.map(([key, role, text], ordinal) => ({
        chat: `chat:claude:${id}`, key, role, text, hash: '', prefix: '', lasting: true, ordinal, savedAt: 1, updatedAt: 5,
    }))) as any);
const doc = (docs: any[], key: string) => docs.find(one => one.text?.key === key);
const keys = (hits: any[]) => hits.map(hit => hit.doc.text.key);
/** One piece per vector, all in the same direction as the axes. */
const record = (one: any, rows: number[][], spans = rows.flatMap((_, i) => [i, i + 1]), context = '') =>
    ({ id: one.id, of: one.text.updatedAt, model: MEANING_MODEL.id, about: MeaningIndex.hash(context), spans, rows: MeaningIndex.pack(new Float32Array(rows.flat())) });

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

    const parts = (text: string) => MeaningIndex.split(text).map(({ start, end }: any) => text.slice(start, end));

    it('are paragraphs, with the heading above them, so that none is about two things', () => {
        expect(parts('Here is what matters most for your trip, step by step and in order.\n\n## Money\n\nMany small restaurants take cash only, so bring some along.\n\nTipping is not usual there and causes confusion among the staff.')).toEqual([
            'Here is what matters most for your trip, step by step and in order.',
            '## Money\n\nMany small restaurants take cash only, so bring some along.',
            'Tipping is not usual there and causes confusion among the staff.',
        ]);
    });

    it('keep a short lead-in with what follows, but not across a heading', () => {
        expect(parts('It depends:\n\nCash is needed in small towns.\n\n## Trains\n\nBuy single tickets.')).toEqual([
            'It depends:\n\nCash is needed in small towns.', '## Trains\n\nBuy single tickets.',
        ]);
    });

    it('cut a long list between its items, and leave nested ones with theirs', () => {
        const item = (name: string) => `- ${name} ${'and more about it '.repeat(7).trim()}`;
        const text = [item('Trains'), `${item('Money')}\n  - cash`, item('Manners')].join('\n');
        expect(parts(text)).toEqual([item('Trains'), `${item('Money')}\n  - cash`, item('Manners')]);
        expect(parts('- milk\n- bread\n- eggs')).toEqual(['- milk\n- bread\n- eggs']);
        const code = `\`\`\`\n${'- not a list\n'.repeat(30)}\`\`\``;
        expect(parts(code)).toEqual([code]);
    });
});

describe('closeness in meaning', () => {
    const docs = library({
        a: [['q', 'user', 'What about this?'], ['r', 'assistant', 'An answer in two pieces'], ['s', 'user', 'ok']],
        b: [['t', 'assistant', 'Something different']],
    });
    const index = new MeaningIndex();
    index.put([record(doc(docs, 'r'), [[0, 1, 0], [0.8, 0.6, 0]], [0, 9, 10, 23], 'What about this?'), record(doc(docs, 't'), [[0, 0, 1]]), record(doc(docs, 'q'), [[1, 0, 0]])]);

    it('is that of the closest piece, and leaves out what has nothing in common', () => {
        const near = index.near(docs, new Float32Array([1, 0, 0]));
        expect(keys(near)).toEqual(['q', 'r']);
        expect(near[1].score).toBeCloseTo(0.8, 1);
        expect(near[1].span).toEqual({ start: 10, end: 23 });
    });

    it('does not use what was made of an older text or by another model', () => {
        const old = new MeaningIndex();
        old.put([{ ...record(doc(docs, 'q'), [[1, 0, 0]]), of: 4 }, { ...record(doc(docs, 'r'), [[1, 0, 0]]), model: 'other' }]);
        expect(old.knows(doc(docs, 'q'), '')).toBe(false);
        expect(old.near(docs, new Float32Array([1, 0, 0]))).toEqual([]);
    });

    it('is not asked of chats, very short messages, or questions made here', () => {
        const made = library({ c: [['m', 'user', `${LibraryAsk.FIRST_LINE}\n\nMy question: x`]] });
        expect([...docs, ...made].filter(MeaningIndex.has).map((one: any) => one.text.key)).toEqual(['q', 'r', 't']);
    });

    it('takes title and prompt into account, in front of the first piece only', () => {
        const chats = { 'chat:claude:a': { site: 'claude', chatId: 'a', title: 'Baking  bread', marks: {} } };
        const texts = docs.filter((one: any) => one.text?.chat === 'chat:claude:a').map((one: any) => one.text);
        const titled = LibraryDocs.build(chats as any, texts);
        const contexts = MeaningIndex.contexts(titled);
        expect(contexts.get(doc(titled, 'q').id)).toBe('Baking bread');
        expect(contexts.get(doc(titled, 'r').id)).toBe('Baking bread\nWhat about this?');
        expect(MeaningIndex.texts('One. Two.', [{ start: 0, end: 4 }, { start: 5, end: 9 }], 'Baking bread')).toEqual(['Baking bread\nOne.', 'Two.']);
        // Another title: to be done again.
        expect(index.knows(doc(docs, 'r'), 'What about this?')).toBe(true);
        expect(index.knows(doc(titled, 'r'), contexts.get(doc(titled, 'r').id)!)).toBe(false);
    });

    it('takes the question itself from a prompt that was made here', () => {
        const made = library({ c: [['m', 'user', LibraryAsk.message('Why is bread heavy?', [])], ['n', 'assistant', 'It needs more time']] });
        expect(MeaningIndex.contexts(made).get(doc(made, 'n').id)).toBe('Why is bread heavy?');
    });

    it('moves up what also has some of the words', () => {
        const near = [{ doc: doc(docs, 'q'), score: 0.5 }, { doc: doc(docs, 't'), score: 0.4 }, { doc: doc(docs, 'r'), score: 0.2 }] as any[];
        expect(keys(MeaningIndex.closest(near, new Set()))).toEqual(['q', 't']);
        expect(keys(MeaningIndex.closest(near, new Set(), new Map([[near[1].doc.id, 0.8], [near[2].doc.id, 1]])))).toEqual(['t', 'q']);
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

    it('lets words that are rare decide, and common ones hardly', () => {
        const many = library({ ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, [[`f${i}`, 'assistant', `A slow thing, number ${i}`] as Message]])),
            x: [['x', 'assistant', 'Set work_mem higher']], y: [['y', 'assistant', 'Bread needs time']] });
        const close = [{ doc: doc(many, 'y'), score: 0.34, span: { start: 0, end: 5 } }]; // as close as wrong texts get
        expect(keys(LibraryAsk.blend(many, LibraryAsk.find(many, 'work_mem', 1), close))[0]).toBe('x');
        expect(keys(LibraryAsk.blend(many, LibraryAsk.find(many, 'slow', 1), close))[0]).toBe('y');
    });

    it('puts what both have found first', () => {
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
