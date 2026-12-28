/** Search, ranking and facets of the library, on records as they are stored. */
import { LibraryDocs, LibrarySearch, RANKING, libraryFacets, snippetStrategies } from '../test-exports';

const DAY = 86400000;
const NOW = 1000 * DAY;
const CHAT = 'chat:chatgpt:1';
const CONFIG = { snippetStrategy: 'chars', snippetSize: 40 };

const text = (key: string, content: string, more: object = {}): any =>
    ({ chat: CHAT, key, role: 'assistant', hash: key, prefix: '', text: content, lasting: true, savedAt: NOW - DAY, updatedAt: NOW - DAY, ...more });
const chat = (marks: object = {}, more: object = {}): any => ({ [CHAT]: { site: 'chatgpt', chatId: '1', title: 'Garden plans', marks, ...more } });
const ids = (hits: any[]) => hits.map(({ doc }) => doc.id.replace(`${CHAT}#`, ''));
const find = (chats: any, texts: any[], query: string) =>
    ids(LibrarySearch.sort(LibrarySearch.find(LibraryDocs.build(chats, texts), query, NOW), 'relevance'));

describe('documents', () => {
    it('joins marks with their texts, and keeps marks and chats that have none', () => {
        const docs = LibraryDocs.build(
            chat({ m1: { keys: ['old', 'a'], starred: true }, m2: { keys: ['z'], note: 'n', snippet: { text: 'only this', by: 'chars:300' } } }),
            [text('a', 'one'), text('b', 'two'), text('c', 'three', { chat: 'chat:chatgpt:2' })],
        );
        expect(docs.map((d: any) => [d.id, d.markId])).toEqual([
            [CHAT, undefined], [`${CHAT}#m2`, 'm2'], [`${CHAT}#a`, 'm1'], [`${CHAT}#b`, undefined],
            ['chat:chatgpt:2', undefined], ['chat:chatgpt:2#c', undefined],
        ]);
        expect(LibraryDocs.bodyOf(docs[1])).toBe('only this');
    });

    it('knows the places of neighbours by position, or by following the links', () => {
        const linked = [text('a', '', { prev: null }), text('b', '', { prev: 'a' }), text('c', '', { prev: 'b' }), text('far', '', { prev: 'gap' })];
        expect(LibraryDocs.ranks(linked, 'b')).toEqual({ a: -1, b: 0, c: 1 });
        expect(LibraryDocs.ranks([text('a', '', { ordinal: 0 }), text('b', '', { ordinal: 5 })], 'b')).toEqual({ a: -5, b: 0 });
        expect(LibraryDocs.ranks([text('a', '', { prev: 'b' }), text('b', '', { prev: 'a' })], 'a')).toEqual({ a: 0, b: -1 });
        expect(LibraryDocs.ranks(linked, 'nope')).toEqual({});
    });

    it('keeps positions when lower case has another length', () => {
        const folded = LibraryDocs.fold('İstanbul NEEDLE');
        expect(folded.indexOf('needle')).toBe('İstanbul NEEDLE'.indexOf('NEEDLE'));
    });
});

describe('search', () => {
    it('needs all words, takes phrases, and ignores case', () => {
        const texts = [text('a', 'Red apples and pears'), text('b', 'red cherries'), text('c', 'apples red')];
        expect(find(chat(), texts, 'RED apples').sort()).toEqual(['a', 'c']);
        expect(find(chat(), texts, '"red apples"')).toEqual(['a']);
        expect(find(chat(), texts, '"red app')).toEqual(['a']);
        expect(find(chat(), texts, '"')).toEqual([]);
        expect(find(chat(), texts, '.*')).toEqual([]);
    });

    it('finds what Markdown writes with a backslash, and nothing in the source of drawings', () => {
        const texts = [text('a', 'the snake\\_case name'), text('b', 'see\n\n```svg\n<svg viewBox="0">\n```\n\nafter')];
        expect(find(chat(), texts, 'snake_case')).toEqual(['a']);
        expect(find(chat(), texts, 'viewbox')).toEqual([]);
        expect(find(chat(), texts, 'after')).toEqual(['b']);
    });

    it('finds the chat by its title, and a message with the help of it', () => {
        const texts = [text('a', 'about roses'), text('b', 'about cars')];
        expect(find(chat(), texts, 'garden')).toEqual([CHAT]);
        expect(find(chat(), texts, 'garden roses')).toEqual(['a']);
    });

    it('shows what is marked when nothing is asked for', () => {
        expect(find(chat({ m1: { keys: ['a'], starred: true } }), [text('a', 'x'), text('b', 'y')], ' ')).toEqual(['a']);
    });

    it('ranks marked, new and short texts first, and by the weights', () => {
        const texts = [text('long', `rose ${'word '.repeat(2000)}`), text('old', 'rose', { savedAt: 1 }), text('new', 'rose'), text('tagged', 'rose')];
        const chats = chat({ m: { keys: ['tagged'], tags: ['rose'], updatedAt: NOW } });
        const ranked = find(chats, texts, 'rose');
        expect(ranked.slice(0, 2)).toEqual(['tagged', 'new']);
        const before = RANKING.recent;
        RANKING.recent = -5;
        try {
            expect(find(chats, texts, 'rose').indexOf('old')).toBeLessThan(find(chats, texts, 'rose').indexOf('new'));
        } finally {
            RANKING.recent = before;
        }
    });
});

describe('facets', () => {
    const docs = LibraryDocs.build(
        chat({ m1: { keys: ['a'], starred: true, tags: ['x', 'y'], updatedAt: NOW }, m2: { keys: ['b'], tags: ['x'] } }, { project: 'Home' }),
        [text('a', 'rose', { role: 'user' }), text('b', 'rose'), text('c', 'rose', { savedAt: NOW - 100 * DAY })],
    );
    const hits = LibrarySearch.find(docs, 'rose', NOW);
    const facet = (name: string) => libraryFacets.find((f: any) => f.name === name);
    const counts = (name: string, choice = {}) =>
        LibrarySearch.countFacet(hits, facet(name), choice, NOW).map(({ value, count }: any) => `${value} ${count}`);

    it('counts what each choice would give', () => {
        expect(counts('tag')).toEqual(['x 2', 'y 1']);
        expect(counts('mark')).toEqual(['star 1', 'tag 2']);
        expect(counts('role')).toEqual(['user 1', 'assistant 2']);
        expect(counts('period')).toEqual(['Today 1', 'Last 7 days 1', 'Last year 1']);
        expect(counts('tag', { role: ['assistant'] })).toEqual(['x 1']);
        // The own choice doesn't change the counts, and a choice without hits stays visible.
        expect(counts('role', { role: ['user'] })).toEqual(['user 1', 'assistant 2']);
        expect(counts('tag', { tag: ['gone'] })).toContain('gone 0');
    });

    it('takes any value of one facet and all facets together', () => {
        expect(ids(LibrarySearch.filter(hits, { tag: ['x', 'y'] }, NOW)).sort()).toEqual(['a', 'b']);
        expect(ids(LibrarySearch.filter(hits, { tag: ['x'], role: ['user'] }, NOW))).toEqual(['a']);
    });

    it('takes a new facet as one entry', () => {
        libraryFacets.push({ name: 'size', label: 'Size', values: (doc: any) => [LibraryDocs.bodyOf(doc).length > 3 ? 'big' : 'small'] });
        try {
            expect(counts('size')).toEqual(['big 3']);
        } finally {
            libraryFacets.pop();
        }
    });
});

describe('results', () => {
    const doc = (content: string) => LibraryDocs.build({}, [text('a', content)])[1];

    it('shows the piece with the words, marked, with any way of cutting', async () => {
        const long = `${'before '.repeat(20)}the needle here ${'after '.repeat(20)}`;
        const cut = await LibrarySearch.excerpt(doc(long), 'needle', CONFIG);
        expect(cut.text).toContain('needle');
        expect(cut.text.length).toBeLessThanOrEqual(40);
        expect([cut.before, cut.after]).toEqual([true, true]);
        snippetStrategies.halves = { split: async (t: string) => [{ start: 0, end: t.length / 2 }, { start: t.length / 2, end: t.length }] };
        try {
            expect((await LibrarySearch.excerpt(doc('aaaa here'), 'here', { snippetStrategy: 'halves', snippetSize: 1 })).text).toContain('here');
        } finally {
            delete snippetStrategies.halves;
        }
        expect((await LibrarySearch.excerpt(doc(''), 'x', CONFIG)).text).toBe('');
    });

    it('joins overlapping words', () => {
        expect(LibrarySearch.findAll('abcabc', ['abc', 'cab'])).toEqual([{ start: 0, end: 6 }]);
    });

    it('exports whole messages in the order of the chat', () => {
        const docs = LibraryDocs.build(
            chat({ m: { keys: ['a'], starred: true, tags: ['t'], note: 'two\nlines', highlights: [{ id: 'h', start: 0, end: 1, text: 'q', annotation: 'why' }] } }, { url: 'https://chatgpt.com/c/1' }),
            [text('b', 'second', { ordinal: 1 }), text('a', 'first', { ordinal: 0, role: 'user' })],
        );
        expect(LibrarySearch.toMarkdown(docs.map((d: any) => ({ doc: d, score: 0 })))).toBe([
            '## Garden plans', '<https://chatgpt.com/c/1>', '### Prompt',
            '> ★\n>\n> Tags: t\n>\n> Note: two\n> lines\n>\n> Highlight: q (why)', 'first', '### Response', 'second',
        ].join('\n\n'));
    });
});
