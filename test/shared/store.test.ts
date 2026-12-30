/** The worker's store, and the content script's storage service talking to it. */
import {
    Records, StorageService, TAGALYST_CONFIG_STORAGE_KEY, TagalystStore, TextNews, hashString, sitePage, tagalystStorage,
} from '../test-exports';
import chromeMock from '../mocks/chrome';

const PAGE = { own: false, site: 'chatgpt', origin: 'https://chatgpt.com' };
const KEY = 'chat:chatgpt:1';
const LONG = 'An answer that is long enough to be recognised by its text alone. ';

class FakeTexts {
    saved: Record<string, any> = {};
    async save(chat: string, messages: any[]) { messages.forEach(m => { this.saved[`${chat}|${m.key}`] = m; }); }
    async merge(texts: any[]) { texts.forEach(t => { this.saved[`${t.chat}|${t.key}`] = t; }); }
    async get(chat: string, key: string) { return this.saved[`${chat}|${key}`]; }
    async clear() { this.saved = {}; }
}

const message = (key: string, text = LONG, role = 'assistant') =>
    ({ key, lasting: true, role, text, hash: hashString(text), prefix: text.slice(0, 120) });
const adapter = (key: string, text = LONG, role = 'assistant') =>
    ({ key, role, element: document.createElement('div'), getText: () => text } as any);
const item = (key: string, text?: string, role = 'assistant') => ({ key, role, adapter: adapter(key, text, role) } as any);

let texts: FakeTexts;
let store: any;
const chat = async () => (await tagalystStorage.read([KEY]))[KEY];
const marks = async () => Object.values<any>((await chat()).marks);

beforeEach(async () => {
    (global as any).chrome = chromeMock;
    await tagalystStorage.clear();
    texts = new FakeTexts();
    store = new TagalystStore(texts, () => 1000);
    (chromeMock as any).runtime = {
        sendMessage: (command: any) => store.handle(JSON.parse(JSON.stringify(command)), PAGE)
            .then((value: any) => ({ ok: true, value }), (err: any) => ({ ok: false, error: err.message })),
    };
});
afterEach(() => { delete (chromeMock as any).runtime; });

describe('TagalystStore', () => {
    const update = (change: any, key = 'a') => store.handle({ type: 'mark.update', chat: { chatId: '1', path: '/c/1' }, message: message(key), change }, PAGE);

    it('converts old records once and keeps them for the previous version', async () => {
        await tagalystStorage.write({ '-c-1:a': { starred: true }, __tagalyst_thread__1: { title: 't' } });
        await store.handle({ type: 'storage.ready' }, PAGE);
        const all = await tagalystStorage.readAll();
        expect(all.__tagalyst_schema__).toBe(3);
        expect(all['-c-1:a']).toEqual({ starred: true });
        await update({ set: { starred: null } });
        await store.handle({ type: 'storage.ready' }, PAGE);
        expect(await marks()).toEqual([]);
    });

    it('says which chats have other texts, after they are saved', async () => {
        const told: any[] = [];
        store = new TagalystStore(texts, () => 1000, undefined, async (chats: string[] | null) => { told.push([chats, Object.keys(texts.saved).length]); });
        await store.handle({ type: 'chat.texts', chat: { chatId: '1', path: '/c/1' }, messages: [message('a')] }, PAGE);
        const imported = ['2', '3', '3'].map((id, i) => ({ ...message(`m${i}`), chat: `chat:chatgpt:${id}`, savedAt: 1, updatedAt: 1 }));
        await store.handle({ type: 'texts.import', texts: imported, replace: false }, { own: true });
        await update({ set: { starred: true } });
        await store.handle({ type: 'texts.clear' }, { own: true });
        expect(told).toEqual([[[KEY], 1], [['chat:chatgpt:2', 'chat:chatgpt:3'], 4], [null, 0]]);
    });

    it('takes a new name by the user as a change, and the title of the site as none', async () => {
        const change = (set: any) => store.handle({ type: 'chat.update', chat: { chatId: '1', path: '/c/1' }, change: { set } }, PAGE);
        await change({ title: 'T' });
        await change({ name: 'T' });
        expect(await chat()).toMatchObject({ name: 'T' });
        expect((await chat()).updatedAt).toBeUndefined();
        await change({ name: 'Mine' });
        expect((await chat()).updatedAt).toBe(1000);
    });

    it('knows from two looks which chats to read again', () => {
        const before = { 'texts:a': '1', 'texts:b': '1' };
        expect(TextNews.between(before, before)).toEqual([]);
        expect(TextNews.between(before, { 'texts:a': '1', 'texts:b': '2', 'texts:c': '1' })).toEqual(['b', 'c']);
        expect(TextNews.between(before, { ...before, 'texts:*': '1' })).toBeNull();
    });

    it('writes nothing when old records could not be converted', async () => {
        await tagalystStorage.write({ '-c-1:a': { starred: true } });
        const set = chromeMock.storage.local.set;
        chromeMock.storage.local.set = () => { throw new Error('disk full'); };
        await expect(update({ set: { note: 'n' } })).rejects.toThrow('disk full');
        chromeMock.storage.local.set = set;
        expect(await tagalystStorage.readAll()).toEqual({ '-c-1:a': { starred: true } });
        await update({ set: { note: 'n' } });
        expect(await marks()).toMatchObject([{ starred: true, note: 'n' }]);
    });

    it('keeps the changes of all tabs, and drops a mark that says nothing any more', async () => {
        await Promise.all([update({ set: { starred: true } }), update({ addTags: ['x'] }), update({ addTags: ['Y '] }), update({ set: { note: 'b' } }, 'b')]);
        expect(await marks()).toMatchObject([{ keys: ['a'], starred: true, tags: ['x', 'y'], createdAt: 1000 }, { keys: ['b'], note: 'b' }]);
        expect((await chat()).url).toBe('https://chatgpt.com/c/1');
        await update({ set: { starred: null }, removeTags: ['x', 'y'] });
        expect((await marks()).map(m => m.keys)).toEqual([['b']]);
    });

    it('lets a page change only its own site, and not import or delete', async () => {
        await store.handle({ type: 'chat.update', chat: { chatId: '1', path: 'https://evil.example/x', site: 'claude' }, change: { set: { title: 't', evil: 1 } } }, PAGE);
        expect(await tagalystStorage.readAll()).toEqual({ __tagalyst_schema__: 3, [KEY]: { site: 'chatgpt', chatId: '1', title: 't', marks: {} } });
        for (const type of ['storage.import', 'storage.clear', 'texts.import', 'texts.clear']) {
            await expect(store.handle({ type, data: {}, texts: [] }, PAGE)).rejects.toThrow('not allowed');
        }
    });

    it('fills in old marks when their chat is opened, and saves the texts unless switched off', async () => {
        await tagalystStorage.write({ '-c-1:a': { starred: true } });
        const save = (messages: any[]) => store.handle({ type: 'chat.texts', chat: { chatId: '1' }, messages }, PAGE);
        await save([{ ...message('a'), ordinal: 4 }, message('b')]);
        expect(await marks()).toMatchObject([{ keys: ['a'], role: 'assistant', ordinal: 4, snippet: { text: LONG, by: 'logic:300' } }]);
        expect(Object.keys(texts.saved)).toEqual([`${KEY}|a`, `${KEY}|b`]);
        await tagalystStorage.write({ [TAGALYST_CONFIG_STORAGE_KEY]: { keepTexts: false } });
        await save([message('c')]);
        expect(Object.keys(texts.saved)).toHaveLength(2);
    });

    it('makes the snippets again when the setting changes', async () => {
        const long = LONG.repeat(20);
        await store.handle({ type: 'mark.update', chat: { chatId: '1' }, message: message('a', long), change: { set: { starred: true } } }, PAGE);
        await store.handle({ type: 'chat.texts', chat: { chatId: '1' }, messages: [message('a', long)] }, PAGE);
        expect((await marks())[0].snippet.text.length).toBeGreaterThan(240);
        await tagalystStorage.write({ [TAGALYST_CONFIG_STORAGE_KEY]: { snippetSize: 60 } });
        await store.refreshSnippets();
        expect((await marks())[0].snippet).toEqual({ text: long.slice(0, 60).replace(/\s+\S*$/, ''), by: 'logic:60' });
    });

    it('imports by adding or by replacing', async () => {
        await update({ set: { note: 'here' } });
        const data = { '-c-1:a': { note: 'file' }, '-c-2:z': { starred: true } };
        const own = { own: true };
        await store.handle({ type: 'storage.import', data, replace: false }, own);
        expect((await marks())[0].note).toBe('here\nfile');
        expect(Object.keys(await tagalystStorage.readAll())).toContain('chat:chatgpt:2');
        await store.handle({ type: 'storage.import', data: { '-c-2:z': { starred: true } }, replace: true }, own);
        expect(Object.keys(await tagalystStorage.readAll()).sort()).toEqual(['__tagalyst_schema__', 'chat:chatgpt:2']);
        await expect(store.handle({ type: 'storage.import', data: [], replace: true }, own)).rejects.toThrow('Not a Tagalyst export');
        expect(Object.keys(await tagalystStorage.readAll())).toHaveLength(2);
    });
});

describe('StorageService', () => {
    it('sends what the user changed since reading, so an open editor undoes nothing', async () => {
        const storage = new StorageService();
        const editor = await storage.readMessage(KEY, adapter('a'));
        const star = await storage.readMessage(KEY, adapter('a'));
        star.starred = true;
        await storage.writeMessage(KEY, adapter('a'), star);
        editor.note = 'typed meanwhile';
        await storage.writeMessage(KEY, adapter('a'), editor);
        expect(await storage.readMessage(KEY, adapter('a'))).toEqual({ starred: true, note: 'typed meanwhile' });
    });

    it('tries again when the worker was stopped, and reports a failure', async () => {
        const storage = new StorageService();
        const { sendMessage } = (chromeMock as any).runtime;
        let calls = 0;
        (chromeMock as any).runtime.sendMessage = async (command: any) => {
            calls += 1;
            if (calls === 1) { await sendMessage(command); throw new Error('message channel closed'); }
            return sendMessage(command);
        };
        await storage.writeMessage(KEY, adapter('a'), { tags: ['x'] });
        expect(calls).toBe(2);
        expect(await marks()).toMatchObject([{ tags: ['x'] }]);
        (chromeMock as any).runtime.sendMessage = async () => ({ ok: false, error: 'disk full' });
        await expect(storage.writeMessage(KEY, adapter('a'), { note: 'n' })).rejects.toThrow('disk full');
    });

    describe('finds a marked message again', () => {
        const other = 'Something else that is also long enough to be told apart from it.';
        const relocated = async (mark: any, items: any[]) => {
            await tagalystStorage.write({ __tagalyst_schema__: 3, [KEY]: { site: 'chatgpt', chatId: '1', marks: { m: { keys: ['old'], starred: true, role: 'assistant', ...mark } } } });
            const storage = new StorageService();
            await storage.relocate(KEY, await storage.readChat(KEY), items);
            return (await marks())[0].keys;
        };

        it('by its text when the site has changed its id, and keeps the old name', async () => {
            expect(await relocated({ hash: hashString(LONG), ordinal: 0 }, [item('x', other), item('new')])).toEqual(['old', 'new']);
        });
        it('by its beginning when the answer has grown', async () => {
            expect(await relocated({ hash: 'gone', prefix: LONG.slice(0, 50) }, [item('x', other), item('new', `${LONG} And more.`)])).toEqual(['old', 'new']);
        });
        it('but not when it is there, similar, short and elsewhere, or not the only one', async () => {
            expect(await relocated({ hash: hashString(LONG) }, [item('old'), item('new')])).toEqual(['old']);
            expect(await relocated({ hash: 'gone', prefix: LONG.slice(0, 50) }, [item('new', LONG.toLowerCase())])).toEqual(['old']);
            expect(await relocated({ hash: hashString('yes'), role: 'user', ordinal: 0 }, [item('x', other), item('new', 'yes', 'user')])).toEqual(['old']);
            expect(await relocated({ hash: hashString(LONG) }, [item('n1'), item('n2')])).toEqual(['old']);
            expect(await relocated({}, [item('new')])).toEqual(['old']);
        });
    });

    it('knows the record of a chat on this site', () => {
        expect(sitePage.threadKey('1')).toBe(KEY);
        expect(Records.keyOf({ site: 'chatgpt', chatId: '1' })).toBe(KEY);
    });
});
