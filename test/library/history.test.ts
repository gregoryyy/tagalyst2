import { LibraryDocs, LibraryHistory, WrittenTimes } from '../test-exports';

const DAY = 86400000;
const NOON = new Date(2026, 11, 20, 12).getTime();
const text = (chat: string, key: string, ordinal: number | undefined, savedAt: number, more: object = {}) => ({
    chat: `chat:${chat}`, key, role: key[0] === 'u' ? 'user' : 'assistant', text: `text ${key}`, hash: '', prefix: '', lasting: true, ordinal, savedAt, updatedAt: savedAt, ...more,
});
const chat = (id: string, more: object = {}) => {
    const [site, chatId] = id.split(':');
    return { [`chat:${id}`]: { site, chatId, title: chatId, marks: {}, ...more } };
};

describe('when messages were written', () => {
    const times = (texts: any[]) => Object.fromEntries(Array.from(LibraryHistory.timesOf(texts) as Map<string, any>, ([key, { at, exact }]) => [key, [at, exact]]));

    it('is known for what was seen to be written, and not for what was there', () => {
        expect(times([text('chatgpt:a', 'u1', 0, NOON), text('chatgpt:a', 'a1', 1, NOON + 5000), text('chatgpt:a', 'u2', 2, NOON + 9000, { writtenAt: NOON + 8000 })]))
            .toEqual({ u2: [NOON + 8000, true] });
    });

    it('has a limit for what was new when the chat was read again', () => {
        expect(times([text('chatgpt:a', 'u1', 0, NOON), text('chatgpt:a', 'u2', 1, NOON + DAY)])).toEqual({ u2: [NOON + DAY, false] });
        // Older ones that came in by scrolling up are not new, and without a place nobody knows.
        expect(times([text('chatgpt:a', 'u1', 0, NOON + DAY), text('chatgpt:a', 'u2', 1, NOON)])).toEqual({});
        expect(times([text('chatgpt:a', 'u1', undefined, NOON), text('chatgpt:a', 'u2', 1, NOON + DAY)])).toEqual({});
    });
});

describe('the history', () => {
    const build = (chats: object, texts: any[], orders = {}) => LibraryHistory.build(LibraryDocs.build(chats, texts), orders);

    it('goes back day by day across sites and projects, each chat once a day', () => {
        const { days, undated } = build({ ...chat('chatgpt:a', { project: 'P' }), ...chat('claude:b') }, [
            text('chatgpt:a', 'u1', 0, 1, { writtenAt: NOON - DAY }), text('chatgpt:a', 'a1', 1, 1, { writtenAt: NOON - DAY + 1000, prev: 'u1' }),
            text('chatgpt:a', 'u2', 2, 1, { writtenAt: NOON + 1000 }), text('chatgpt:a', 'u3', 3, 1, { writtenAt: NOON + 2000 }),
            text('claude:b', 'u1', 0, 1, { writtenAt: NOON + 1500 }),
        ]);
        expect(undated).toEqual([]);
        expect(days.map(({ entries }: any) => entries.map((e: any) => [e.chatKey, e.at, e.prompts, e.answers, e.last.id]))).toEqual([
            [['chat:chatgpt:a', NOON + 2000, 2, 0, 'chat:chatgpt:a#u3'], ['chat:claude:b', NOON + 1500, 1, 0, 'chat:claude:b#u1']],
            [['chat:chatgpt:a', NOON - DAY + 1000, 1, 1, 'chat:chatgpt:a#a1']],
        ]);
        expect(days[0].start).toBe(new Date(2026, 11, 20).getTime());
    });

    it('has marks, and chats that have gone on elsewhere', () => {
        const marks = { m: { keys: ['u1'], starred: true, updatedAt: NOON } };
        const { days, undated } = build({ ...chat('chatgpt:a', { marks }), ...chat('claude:b', { readAt: NOON - DAY, changedAt: NOON - 1000 }), ...chat('claude:c', { readAt: NOON, changedAt: NOON - DAY }) },
            [text('chatgpt:a', 'u1', 0, NOON)]);
        expect(days.length).toBe(1);
        expect(days[0].entries).toMatchObject([{ chatKey: 'chat:chatgpt:a', marks: 1, prompts: 0, exact: true }, { chatKey: 'chat:claude:b', unread: true, exact: false, last: null }]);
        // When the marked message was written is still not known.
        expect(undated.map(({ chatKey }: any) => chatKey)).toEqual(['chat:chatgpt:a', 'chat:claude:c']);
    });

    it('does not take the first opening for an action', () => {
        const { days } = build({ ...chat('claude:a', { name: 'a', updatedAt: NOON }), ...chat('claude:b', { name: 'mine', updatedAt: NOON }), ...chat('claude:c', { name: 'c', starred: true, updatedAt: NOON }) }, []);
        expect(days[0].entries.map(({ chatKey }: any) => chatKey).sort()).toEqual(['chat:claude:b', 'chat:claude:c']);
    });

    it('puts chats without a date in the order of the site', () => {
        const { undated } = build({ ...chat('chatgpt:x'), ...chat('chatgpt:b'), ...chat('chatgpt:a'), ...chat('chatgpt:y') }, [], { chatgpt: ['b', 'x'] });
        expect(undated.map((doc: any) => doc.chat.chatId)).toEqual(['b', 'x', 'a', 'y']);
    });

    it('shows the prompt that led to an answer', () => {
        const docs = LibraryDocs.build({}, [text('chatgpt:a', 'u1', 0, 1), text('chatgpt:a', 'a1', 1, 1, { prev: 'u1' }), text('chatgpt:a', 'a2', 2, 1, { prev: 'a1' })]);
        const byKey = (key: string) => docs.find((doc: any) => doc.text?.key === key);
        expect(LibraryHistory.promptOf(byKey('a2'), byKey)).toBe(byKey('u1'));
    });
});

describe('noticing that something is written', () => {
    let now: number;
    let lengths: Record<string, number>;
    beforeEach(() => { now = NOON; lengths = {}; jest.spyOn(Date, 'now').mockImplementation(() => now); });
    afterEach(() => jest.restoreAllMocks());
    const items = (...keys: string[]) => keys.map(key => ({ key, role: key[0] === 'u' ? 'user' : 'assistant', adapter: { getText: () => 'x'.repeat(lengths[key] || 5) } }));
    const opened = (isNew: boolean) => { const times = new WrittenTimes(); times.start('chat', isNew); return times; };

    it('takes what is added at the end of an open chat, and nothing while it loads', () => {
        const times = opened(false);
        times.look(items('u5', 'a5'), false);
        now += 1000;
        times.look(items('u5', 'a5', 'u6', 'a6'), true);
        now += 5000;
        times.look(items('u4', 'a4', 'u5', 'a5', 'u6', 'a6'), true);
        times.look(items('u4', 'a4', 'u5', 'a5', 'u6', 'a6', 'u7'), true);
        now += 4000;
        times.look(items('u4', 'a4', 'u5', 'a5', 'u6', 'a6', 'u7', 'a7'), true);
        expect(['u4', 'a5', 'u6', 'a6', 'u7', 'a7'].map(key => times.at(key))).toEqual([undefined, undefined, undefined, undefined, NOON + 6000, NOON + 10000]);
        // The site may build its page anew; another chat starts from nothing.
        times.start('chat', false);
        expect(times.at('u7')).toBe(NOON + 6000);
        times.start('other', false);
        expect(times.at('u7')).toBeUndefined();
    });

    it('takes the first prompt of a new chat, but not an old chat with more', () => {
        const times = opened(true);
        times.look(items('u1'), false);
        now += 500;
        times.look(items('u1', 'a1'), true);
        expect([times.at('u1'), times.at('a1')]).toEqual([NOON, NOON + 500]);
        const old = opened(true);
        old.look(items('u1', 'a1', 'u2', 'a2'), true);
        expect(old.at('a2')).toBeUndefined();
    });

    it('takes another version of an answer only while that gets longer', () => {
        const times = opened(false);
        times.look(items('u1', 'a1'), false);
        now += 5000;
        times.look(items('u1', 'b1'), true);
        expect(times.at('b1')).toBeUndefined();
        for (const length of [10, 20]) { now += 1000; times.grow('b1', 'assistant', length, { key: 'u1', role: 'user' }); }
        // Opening a folded part once makes it longer, too.
        expect(times.at('b1')).toBeUndefined();
        now += 1000;
        times.grow('b1', 'assistant', 30, { key: 'u1', role: 'user' });
        expect(times.at('b1')).toBe(NOON + 5000);
    });
});
