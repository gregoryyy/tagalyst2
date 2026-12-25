import { Records, snippetStrategies, splitSnippets } from '../test-exports';

const marksOf = (chat: any) => Object.values<any>(chat.marks);

describe('conversion of older versions', () => {
    const old = () => ({
        __tagalyst_schema__: 2,
        __tagalyst_config: { searchEnabled: false },
        '__tagalyst_thread__6a-b': { name: 'Mine', title: 'Theirs', tags: ['Idea '], length: 3, chars: 90 },
        '__tagalyst_thread__WEB:9': { starred: true },
        '-c-6a-b:m1': { tags: ['a'], note: 'new', highlights: [{ id: 'p', start: 5, end: 6, text: 't', annotation: '' }] },
        '-g-g-p-1-vitamin-c-notes-c-6a-b:m1': { starred: true, tags: ['A', 'b'], note: 'old', highlights: [{ id: 'q', start: 1, end: 2, text: 't', annotation: '' }] },
        '-c-6a-b:m2': { starred: false, tags: [] },
        '-c-WEB-9:0badcafe': { note: 'n' },
        '-c-77:m9': { tags: ['x'] },
        '-share-1:m': { note: 'not a chat' },
    });

    it('joins everything about a chat, also what was marked inside a project', () => {
        const chats = Records.convert(old());
        expect(Object.keys(chats).sort()).toEqual(['chat:chatgpt:6a-b', 'chat:chatgpt:77', 'chat:chatgpt:WEB:9']);
        const chat = chats['chat:chatgpt:6a-b'];
        expect(chat).toMatchObject({ site: 'chatgpt', chatId: '6a-b', name: 'Mine', title: 'Theirs', tags: ['idea'], promptCount: 3, charCount: 90 });
        expect(marksOf(chat)).toEqual([{
            keys: ['m1'], starred: true, tags: ['a', 'b'], note: 'new\nold',
            highlights: [{ id: 'q', start: 1, end: 2, text: 't', annotation: '' }, { id: 'p', start: 5, end: 6, text: 't', annotation: '' }],
        }]);
        expect(chats['chat:chatgpt:WEB:9']).toMatchObject({ starred: true });
        expect(marksOf(chats['chat:chatgpt:WEB:9'])).toEqual([{ keys: ['0badcafe'], note: 'n' }]);
    });

    it('reads exported files of both versions and refuses others', () => {
        const { chats, other } = Records.readExport(old());
        expect(Object.keys(chats)).toHaveLength(3);
        expect(Object.keys(other).sort()).toEqual(['-share-1:m', '__tagalyst_config', '__tagalyst_schema__']);
        const again = Records.readExport({ __tagalyst_schema__: 3, ...chats });
        expect(again.chats).toEqual(JSON.parse(JSON.stringify(chats)));
        [null, [], 'x', { __tagalyst_schema__: 4 }, { 'chat:chatgpt:1': 'x' }].forEach(file =>
            expect(() => Records.readExport(file)).toThrow());
    });

    it('takes no links to other places and no foreign fields from a file', () => {
        const read = (value: any) => Records.readExport({ 'chat:chatgpt:1': { marks: {}, ...value } }).chats['chat:chatgpt:1'];
        expect(read({ url: 'https://chatgpt.com/c/1' }).url).toBe('https://chatgpt.com/c/1');
        ['javascript:alert(1)', 'https://chatgpt.com.example.org/c/1', 'http://chatgpt.com/c/1'].forEach(url =>
            expect(read({ url }).url).toBeUndefined());
        expect(read({ evil: 1, title: { a: 1 }, site: 'other' })).toEqual({ site: 'chatgpt', chatId: '1', marks: {} });
    });
});

describe('changes', () => {
    const h = (id: string, start: number, annotation = '') => ({ id, start, end: start + 1, text: 'x', annotation });

    it('two people changing one value keep both changes', () => {
        const start = { starred: true, tags: ['a', 'b'], highlights: [h('1', 1), h('2', 2)] };
        const one = Records.diff(start, { ...start, starred: false, tags: ['a'], highlights: [h('1', 1, 'new')] }, Records.MARK_FIELDS);
        const two = Records.diff(start, { ...start, note: 'n', tags: ['a', 'b', 'c'], highlights: [...start.highlights, h('0', 0)] }, Records.MARK_FIELDS);
        const stored = JSON.parse(JSON.stringify(start));
        [one, two, one, two].forEach(change => Records.apply(stored, change, Records.MARK_FIELDS)); // repeating does no harm
        expect(stored).toEqual({ tags: ['a', 'c'], note: 'n', highlights: [h('0', 0), h('1', 1, 'new')] });
        expect(Records.diff(start, JSON.parse(JSON.stringify(start)), Records.MARK_FIELDS)).toBeNull();
    });

    it('merging a chat with itself changes nothing, and a message is recognised by any of its names', () => {
        const chat = { site: 's', chatId: '1', title: 't', marks: { m: { keys: ['k', 'k2'], note: 'n', tags: ['a'] } } };
        expect(Records.mergeChats(chat, JSON.parse(JSON.stringify(chat)))).toEqual(chat);
        const other = { site: 's', chatId: '1', marks: { m: { keys: ['z'], starred: true }, x: { keys: ['k2'], note: 'more' } } };
        const merged = Records.mergeChats(chat, other);
        expect(merged.marks.m).toEqual({ keys: ['k', 'k2'], note: 'n\nmore', tags: ['a'] });
        expect(marksOf(merged)).toHaveLength(2);
    });
});

describe('snippets', () => {
    const cut = async (text: string, snippetSize: number, snippetStrategy = 'chars') =>
        (await splitSnippets(text, { snippetSize, snippetStrategy })).map(({ start, end }: any) => text.slice(start, end));

    it('covers the whole text in pieces that end between words', async () => {
        const text = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
        const pieces = await cut(text, 300);
        expect(pieces.every((piece: string) => piece.length <= 300)).toBe(true);
        expect(pieces.join(' ')).toBe(text);
        expect(await cut('', 300)).toEqual([]);
        expect(await cut('x'.repeat(50), 20)).toEqual(['x'.repeat(20), 'x'.repeat(20), 'x'.repeat(10)]);
        expect((await cut('🙂'.repeat(21), 21)).join('')).toBe('🙂'.repeat(21));
        expect((await cut('🙂'.repeat(21), 21)).every((piece: string) => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(piece))).toBe(true);
    });

    it('takes other strategies, also slow ones, and falls back when one is gone', async () => {
        snippetStrategies.paragraphs = {
            split: async (text: string) => Array.from(text.matchAll(/[^\n]+/g)).map(m => ({ start: m.index, end: m.index! + m[0].length })),
        };
        expect(await cut('one\n\ntwo', 300, 'paragraphs')).toEqual(['one', 'two']);
        delete snippetStrategies.paragraphs;
        expect(await cut('one\n\ntwo', 300, 'paragraphs')).toEqual(['one\n\ntwo']);
    });
});
