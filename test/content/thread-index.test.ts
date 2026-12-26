import { ThreadIndex } from '../test-exports';

const adapter = (key: string) => ({
    key,
    role: key[0] === 'u' ? 'user' : 'assistant',
    element: document.createElement('div'),
    getText: () => `text of ${key}`,
    shouldShowCollapse: () => true,
    storageKey: (thread: string) => `${thread}:${key}`,
});
const part = (...keys: string[]) => keys.map(key => ({ adapter: adapter(key), value: {} }));
const keys = (index: any) => index.items.map((item: any) => item.key).join(' ');

describe('ThreadIndex', () => {
    let index: any;
    beforeEach(() => { index = new ThreadIndex(); });

    it('mirrors a fully loaded thread', () => {
        index.merge(part('u1', 'a1', 'a1b', 'u2'), true, true);
        expect(index.items.map((item: any) => item.pairIndex)).toEqual([0, 0, 0, 1]);
        expect(index.complete).toBe(true);
        index.merge(part('u1x', 'a1x'), true, true);
        expect(keys(index)).toBe('u1x a1x');
    });

    it('collects a thread that is loaded in parts from the end', () => {
        index.merge(part('u3', 'a3'), false, true);
        expect(index.complete).toBe(false);
        index.merge(part('a2', 'u3'), false, false);
        index.merge(part('u1', 'a1', 'u2', 'a2'), true, false);
        expect(keys(index)).toBe('u1 a1 u2 a2 u3 a3');
        expect(index.complete).toBe(true);
        expect(index.promptCount).toBe(3);
        expect(index.get('a3').adapter.getText()).toBe('text of a3');
        expect(index.get('a3').mounted).toBe(false);
    });

    it('does not hold on to unloaded elements', () => {
        const [first] = part('u1');
        index.merge([first, ...part('a1')], true, false);
        index.merge(part('a1', 'u2'), false, true);
        expect(index.get('u1').adapter.element).not.toBe(first.adapter.element);
    });

    it('knows about gaps after a jump and forgets them when they are filled', () => {
        index.merge(part('u9', 'a9'), false, true);
        index.place(new Map([['u9', 900], ['a9', 950]]));
        index.merge(part('u1', 'a1'), true, false);
        expect(keys(index)).toBe('u1 a1 u9 a9');
        expect(index.complete).toBe(false);
        index.merge(part('a1', 'u5', 'u9'), false, false);
        expect(keys(index)).toBe('u1 a1 u5 u9 a9');
        expect(index.complete).toBe(true);
    });

    it('keeps a gap when it is filled from its end, and with it the end of the chat', () => {
        index.merge(part('u9', 'a9'), false, true);
        index.place(new Map([['u9', 900], ['a9', 950]]));
        index.merge(part('u1', 'a1'), true, false);
        index.merge(part('a7', 'u8', 'a8', 'u9'), false, false);
        expect(keys(index)).toBe('u1 a1 a7 u8 a8 u9 a9');
        expect(index.complete).toBe(false);
        index.merge(part('a1', 'u2', 'a2'), false, false);
        expect(keys(index)).toBe('u1 a1 u2 a2 a7 u8 a8 u9 a9');
        expect(index.complete).toBe(false);
        index.merge(part('a2', 'u7', 'a7'), false, false);
        expect(index.complete).toBe(true);
    });

    it('drops the old end when a prompt is edited', () => {
        index.merge(part('u1', 'a1', 'u2', 'a2', 'u3'), true, false);
        index.merge(part('a1', 'u2x', 'a2x'), false, false);
        expect(keys(index)).toBe('u1 a1 u2x a2x');
    });

    it('keeps positions of unloaded messages on their side of the loaded ones', () => {
        index.merge(part('u1', 'a1', 'u2'), true, true);
        index.place(new Map([['u1', 10], ['a1', 100], ['u2', 200]]));
        index.merge(part('a1'), false, false);
        index.place(new Map([['a1', 300]]));
        expect(index.items.map((item: any) => item.offset)).toEqual([10, 300, 300]);
    });
});
