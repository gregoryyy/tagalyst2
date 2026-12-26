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

    describe('heights', () => {
        const sized = (key: string, height: number, width: number) => {
            const message = part(key)[0];
            message.adapter.element.getBoundingClientRect = () => ({ height, width, top: 0, bottom: height } as DOMRect);
            return message;
        };
        const saved = (key: string, size?: object) => ({
            key, role: key[0] === 'u' ? 'user' : 'assistant', adapter: adapter(key), mounted: false, stored: true,
            value: {}, pairIndex: 0, offset: null, gapBefore: false, markdown: key, size,
        });

        it('come from earlier visits, fitted to the present width', () => {
            index.merge([sized('u3', 50, 200), sized('a3', 600, 400)], false, true);
            index.connect('u3', [saved('u1', { height: 40, width: 100 }), saved('a1', { height: 300, width: 800 })], true);
            // Half as wide: twice as high. A prompt is as wide as its text.
            expect(index.heights()).toEqual([40, 600, 50, 600]);
        });

        it('are judged by the text where they are not known, on the scale of the others', () => {
            index.merge([sized('u3', 228, 200), sized('a3', 228, 400)], false, true);
            index.connect('u3', [saved('u1'), saved('a1')], true);
            const [first] = index.heights();
            expect(first).toBeCloseTo(228);
        });

        it('stay when a message is collapsed or unloaded', () => {
            const long = sized('a1', 900, 400);
            index.merge([sized('u1', 50, 200), long], true, true);
            long.adapter.element.classList.add('ext-collapsed');
            long.adapter.element.getBoundingClientRect = () => ({ height: 100, width: 400 } as DOMRect);
            index.merge([sized('u1', 50, 200), long], true, true);
            expect(index.heights()).toEqual([50, 900]);
            index.merge(part('a1', 'u2'), false, true);
            expect(index.heights().slice(0, 2)).toEqual([50, 900]);
        });
    });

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

    const stored = (...names: string[]) => names.map(key => ({
        key, role: key[0] === 'u' ? 'user' : 'assistant', adapter: adapter(key), mounted: false, stored: true,
        value: {}, pairIndex: 0, offset: null, gapBefore: false, markdown: key,
    }));

    it('takes what is stored for the part that is not loaded', () => {
        index.merge(part('u3', 'a3'), false, true);
        expect(index.gaps()).toEqual(['u3']);
        index.connect('u3', stored('u1', 'a1', 'u2', 'a2'), true);
        expect(keys(index)).toBe('u1 a1 u2 a2 u3 a3');
        expect(index.complete).toBe(true);
        expect(index.get('u3').pairIndex).toBe(2);
        // Not measured is not a place.
        index.place(new Map([['u3', 500], ['a3', 600]]));
        expect(index.items.map((item: any) => item.offset)).toEqual([null, null, null, null, 500, 600]);
    });

    it('fills a gap with stored messages and keeps what it has', () => {
        index.merge(part('u1', 'a1'), true, false);
        index.merge(part('u3', 'a3'), false, true);
        expect(index.complete).toBe(false);
        index.connect('u3', stored('a1', 'u2', 'a2'), false);
        expect(keys(index)).toBe('u1 a1 u2 a2 u3 a3');
        expect(index.complete).toBe(true);
        expect(index.get('a1').stored).toBeUndefined();
    });

    it('is not complete any more when something comes before the start', () => {
        index.merge(part('u2', 'a2', 'u3'), true, true);
        expect(index.complete).toBe(true);
        index.merge(part('u1', 'a1', 'u2'), false, false);
        expect(keys(index)).toBe('u1 a1 u2 a2 u3');
        expect(index.complete).toBe(false);
    });

    describe('with numbered messages', () => {
        /** `at`: number of the first message. */
        const numbered = (at: number, of: number, ...names: string[]) => part(...names).map((message, i) => ({ ...message, place: { at: at + i, of } }));

        it('takes two parts of the chat at once, and sees the gap', () => {
            index.mergeAll([...numbered(1, 8, 'u1', 'a1'), ...numbered(7, 8, 'u4', 'a4')], true, true);
            expect(keys(index)).toBe('u1 a1 u4 a4');
            expect(index.items.every((item: any) => item.mounted)).toBe(true);
            expect(index.gaps()).toEqual(['u4']);
            expect(index.endSeen).toBe(true);
            index.mergeAll([...numbered(3, 8, 'u2', 'a2'), ...numbered(7, 8, 'u4', 'a4')], false, true);
            // Next to each other by their numbers, although they were never there together.
            expect(index.gaps()).toEqual(['u4']);
            expect(index.get('u1').mounted).toBe(false);
            index.mergeAll([...numbered(5, 8, 'u3', 'a3', 'u4', 'a4')], false, true);
            expect(keys(index)).toBe('u1 a1 u2 a2 u3 a3 u4 a4');
            expect(index.complete).toBe(true);
        });

        it('follows when the site counts anew because older messages arrived', () => {
            index.mergeAll(numbered(1, 4, 'u3', 'a3', 'u4', 'a4'), false, true);
            expect(index.complete).toBe(false);
            index.mergeAll([...numbered(3, 8, 'u2', 'a2', 'u3', 'a3')], false, false);
            expect(keys(index)).toBe('u2 a2 u3 a3 u4 a4');
            index.mergeAll([...numbered(1, 8, 'u1', 'a1'), ...numbered(7, 8, 'u4', 'a4')], true, true);
            expect(keys(index)).toBe('u1 a1 u2 a2 u3 a3 u4 a4');
            expect(index.complete).toBe(true);
        });

        it('drops what followed an edited prompt', () => {
            index.mergeAll(numbered(1, 6, 'u1', 'a1', 'u2', 'a2', 'u3', 'a3'), true, true);
            index.mergeAll(numbered(1, 4, 'u1', 'a1', 'u2new', 'a2new'), true, true);
            expect(keys(index)).toBe('u1 a1 u2new a2new');
            // Also when it is not in the page.
            index.mergeAll(numbered(1, 4, 'u1', 'a1'), true, false);
            index.mergeAll(numbered(3, 4, 'u2x', 'a2x'), false, true);
            expect(keys(index)).toBe('u1 a1 u2x a2x');
        });
    });
});
