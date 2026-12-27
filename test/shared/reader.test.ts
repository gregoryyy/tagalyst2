/** Reading a site's chats one by one: the worker's part, without a browser. */
import { ChatReader, Records, TagalystStore, tagalystStorage, TAGALYST_CONFIG_STORAGE_KEY } from '../test-exports';
import chromeMock from '../mocks/chrome';

const PAGE = { own: false, site: 'claude', origin: 'https://claude.ai' };
const TAB = 7;
let now: number;
let reader: any;
let session: Record<string, any>;
let opened: string[];
let removed: number[];
let store: any;

beforeEach(async () => {
    (global as any).chrome = chromeMock;
    await tagalystStorage.clear();
    now = 1000;
    session = {};
    opened = [];
    removed = [];
    const api = {
        windows: { create: async ({ url }: any) => { opened.push(url); return { id: 1, tabs: [{ id: TAB }] }; } },
        tabs: { update: async (_id: number, { url }: any) => { opened.push(url); }, remove: async (id: number) => { removed.push(id); } },
        alarms: { create: async () => undefined, clear: async () => undefined },
        storage: { session: {
            get: async (key: string) => ({ [key]: session[key] && JSON.parse(JSON.stringify(session[key])) }),
            set: async (items: any) => { Object.assign(session, JSON.parse(JSON.stringify(items))); },
        } },
    };
    store = new TagalystStore({ save: async () => undefined, clear: async () => undefined }, () => now);
    reader = new ChatReader(api, store, () => now);
});

const list = (...ids: string[]) => ids.map(chatId => ({ chatId, path: `/chat/${chatId}`, title: `About ${chatId}` }));
const read = async (chatId: string, complete = true) => {
    if (complete) await store.handle({ type: 'chat.texts', chat: { chatId }, messages: [], complete }, PAGE);
    await reader.finished(TAB, { chatId, complete });
    await reader.proceed(TAB);
};
const chat = async (id: string) => (await tagalystStorage.readAll())[`chat:claude:${id}`];

describe('ChatReader', () => {
    it('opens the listed chats and the known ones, each once, and leaves out what is saved', async () => {
        await store.handle({ type: 'chat.texts', chat: { chatId: 'saved', path: '/chat/saved' }, messages: [], complete: true }, PAGE);
        await store.handle({ type: 'chat.update', chat: { chatId: 'marked', path: '/chat/marked' }, change: { set: { starred: true } } }, PAGE);
        await reader.start('claude');
        expect(await reader.task(TAB, 'claude')).toEqual({ list: true });
        expect(await reader.task(TAB + 1, 'claude')).toBeNull();
        await reader.listed(TAB, list('a', 'saved'), false, PAGE);
        await reader.listed(TAB, list('a', 'b'), true, PAGE);
        expect(await reader.task(TAB, 'claude')).toMatchObject({ chatId: 'a' });
        await read('a');
        await read('b', false);
        await read('marked');
        expect(opened).toEqual(['chats', 'chat/a', 'chat/b', 'chat/marked'].map(path => `https://claude.ai/${path}`));
        expect(await reader.state()).toMatchObject({ ended: 'done', done: 3, partly: 1, failed: 0 });
        expect(removed).toEqual([TAB]);
        expect(await chat('b')).toEqual({ site: 'claude', chatId: 'b', url: 'https://claude.ai/chat/b', title: 'About b', marks: {} });
        expect((await chat('a')).readAt).toBe(1000);
        // The next run has only the one that is not complete.
        await reader.start('claude');
        await reader.listed(TAB, list('a', 'b', 'saved'), true, PAGE);
        expect(await reader.state()).toMatchObject({ current: 'b', queue: [] });
    });

    /** One run over a list; returns what it opened. */
    const run = async (...ids: string[]) => {
        now += 1000;
        opened = [];
        await reader.start('claude');
        await reader.listed(TAB, list(...ids), true, PAGE);
        for (let state = await reader.state(); !state.ended; state = await reader.state()) {
            now += 10;
            await read(state.current);
        }
        return opened.slice(1).map(url => url.split('/').pop());
    };
    const top = ['t1', 't2', 't3', 't4', 't5'];

    it('reads again what has moved up in the list, all above it, and always the first few', async () => {
        expect(await run(...top, 'a', 'b', 'c', 'd')).toEqual([...top, 'a', 'b', 'c', 'd']);
        expect(await run(...top, 'a', 'b', 'c', 'd')).toEqual(top);
        expect(await reader.state()).toMatchObject({ done: 5, again: 5 });
        // c has gone on, then the others above it. a, b and d are as they were.
        expect(await run('t1', 't2', 't3', 't4', 't5', 'c', 'a', 'b', 'd')).toEqual([...top, 'c']);
        expect(await run('t1', 't2', 't3', 't4', 't5', 'c', 'a', 'b', 'd')).toEqual(top);
        // A new one, too: whatever is above it was used later.
        expect(await run('t1', 't2', 't3', 't4', 't5', 'c', 'new', 'a', 'b', 'd')).toEqual([...top, 'c', 'new']);
    });

    it('is not misled by chats that are gone, or that the list did not show the last time', async () => {
        await run(...top, 'a', 'b', 'c');
        // b is deleted.
        expect(await run(...top, 'a', 'c')).toEqual(top);
        expect(await run(...top, 'a', 'c', 'old')).toEqual([...top, 'old']);
        // The site stops early this time.
        expect(await run(...top, 'a')).toEqual(top);
        expect(await run(...top, 'a', 'c', 'old')).toEqual(top);
    });

    it('goes by new chats when it has not seen the list before', async () => {
        for (const chatId of [...top, 'a', 'b']) await store.handle({ type: 'chat.texts', chat: { chatId }, messages: [], complete: true }, PAGE);
        expect(await run(...top, 'a', 'new', 'b', 'older')).toEqual([...top, 'a', 'new', 'older']);
    });

    it('still knows after a stop what has gone on, until it is read', async () => {
        await run(...top, 'a', 'b', 'c');
        now += 1000;
        await reader.start('claude');
        await reader.listed(TAB, list('c', ...top, 'a', 'b'), true, PAGE);
        await reader.stop();
        expect(Records.isWhole(await chat('c'))).toBe(false);
        expect(Records.isWhole(await chat('a'))).toBe(true);
        now += 1000;
        // Opened by the user.
        await store.handle({ type: 'chat.texts', chat: { chatId: 'c' }, messages: [], complete: true }, PAGE);
        expect(Records.isWhole(await chat('c'))).toBe(true);
    });

    it('reads all again after their texts were deleted', async () => {
        await run(...top, 'a', 'b');
        await store.handle({ type: 'texts.clear' }, { own: true });
        expect(await chat('a')).toEqual({ site: 'claude', chatId: 'a', url: 'https://claude.ai/chat/a', title: 'About a', marks: {} });
        expect(await run(...top, 'a', 'b')).toEqual([...top, 'a', 'b']);
    });

    it('keeps the last order when the site shows no list', async () => {
        await run(...top, 'a', 'b');
        expect(await run()).toEqual([]);
        expect((await tagalystStorage.readAll())['order:claude']).toEqual([...top, 'a', 'b']);
    });

    it('ignores other tabs, late answers and a second start', async () => {
        await reader.start('claude');
        await expect(reader.start('claude')).rejects.toThrow('Already reading');
        await reader.listed(TAB + 1, list('x'), true, PAGE);
        expect(await reader.state()).toMatchObject({ phase: 'list', queue: [] });
        await reader.listed(TAB, list('a', 'b'), true, PAGE);
        await reader.proceed(TAB);
        await reader.finished(TAB, { chatId: 'b', complete: true });
        expect(await reader.state()).toMatchObject({ current: 'a', done: 0 });
    });

    it('goes on when a page is silent, and stops after five failures in a row', async () => {
        await reader.start('claude');
        await reader.listed(TAB, list('a', 'b', 'c', 'd', 'e', 'f'), true, PAGE);
        now += 60000;
        await reader.onAlarm();
        expect(await reader.state()).toMatchObject({ current: 'a', failed: 0 });
        now += 60000;
        await reader.onAlarm();
        expect(await reader.state()).toMatchObject({ current: 'b', failed: 1 });
        for (const id of ['b', 'c', 'd', 'e']) await reader.failed(TAB, id);
        expect(await reader.state()).toMatchObject({ ended: 'failing', failed: 5, queue: ['f'] });
        // The window stays, so that the user can see why.
        expect(removed).toEqual([]);
    });

    it('stops when its window is closed, and does not start without saved texts', async () => {
        await reader.start('claude');
        await reader.onTabRemoved(TAB + 1);
        expect((await reader.state()).ended).toBeUndefined();
        await reader.onTabRemoved(TAB);
        expect((await reader.state()).ended).toBe('closed');
        await tagalystStorage.write({ [TAGALYST_CONFIG_STORAGE_KEY]: { keepTexts: false } });
        await expect(reader.start('claude')).rejects.toThrow('switched off');
        await expect(reader.start('__proto__')).rejects.toThrow('Unknown site');
    });

    it('keeps when a chat was read through export and import', () => {
        const { chats } = Records.readExport({ 'chat:claude:a': { site: 'claude', chatId: 'a', readAt: 5, marks: {} } });
        expect(chats['chat:claude:a'].readAt).toBe(5);
    });
});
