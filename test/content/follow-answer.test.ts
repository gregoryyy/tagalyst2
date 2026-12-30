/** While an answer is written, only its message is looked at. */
import {
    DomMessageAdapter, FocusService, RenderScheduler, ThreadDom, ThreadIndex, ThreadRenderService, TranscriptService, sitePage,
} from '../test-exports';

const config = {
    isNavToolbarEnabled: () => true, isSearchEnabled: () => true, areTagsEnabled: () => true, doesOverviewExpand: () => true,
    isOverviewEnabled: () => false, isMetaToolbarEnabled: () => false, keepsTexts: () => true,
};
const message = (id: string, role: string, text: string) =>
    `<div data-message-id="${id}" data-message-author-role="${role}"><div class="ext-toolbar-row" data-ext-owned="1"></div><p>${text}</p></div>`;

describe('an answer that is being written', () => {
    let service: any, index: any, focus: any, lengths: string[], passes: () => number, texts: any, overview: any;
    const last = () => document.querySelector('main')!.lastElementChild as HTMLElement;
    const grow = (el: HTMLElement | null = last()) => {
        const target = el || document.querySelector('main')!;
        target.append(Object.assign(document.createElement('p'), { textContent: 'more' }));
        service.noteChange(DomMessageAdapter.invalidate(target));
        return service.followAnswer();
    };

    beforeEach(async () => {
        sitePage.reset();
        document.body.innerHTML = `<main>${message('u1', 'user', 'Q')}${message('a1', 'assistant', 'A')}${message('u2', 'user', 'Q2')}${message('a2', 'assistant', 'B')}</main>`;
        lengths = [];
        index = new ThreadIndex();
        focus = new FocusService(config);
        texts = { schedule: jest.fn(), postpone: jest.fn(), reset: jest.fn() };
        overview = { setExpandable: jest.fn(), reset: jest.fn(), update: jest.fn(), follow: jest.fn() };
        const transcripts = new TranscriptService(new ThreadDom());
        const build = jest.spyOn(transcripts, 'buildTranscript');
        passes = () => build.mock.calls.length;
        service = new ThreadRenderService(
            new RenderScheduler(), new ThreadDom(), transcripts,
            { injectToolbar: jest.fn(), updatePairNumber: jest.fn(), updateBadges: jest.fn(), updateMessageLength: (adapter: any) => lengths.push(`${adapter.key} ${adapter.getText()}`) },
            {}, overview, { updateTagList: jest.fn(), updateSearchResultCount: jest.fn() }, { refreshButtons: jest.fn() }, focus, config,
            { readChat: async () => null, valueOf: () => ({}), relocate: async () => undefined }, { clear: jest.fn(), update: jest.fn() },
            { update: async () => ({}), read: async () => ({}) }, { render: jest.fn() }, index, texts,
        );
        service.attach({ container: document.querySelector('main'), threadId: 't', threadKey: 't', adapter: null });
        await service.renderNow();
        lengths.length = 0;
    });
    afterEach(() => { service.reset(); jest.useRealTimers(); });

    it('is followed without going through the chat, which happens once it is quiet', async () => {
        jest.useFakeTimers();
        expect([grow(), grow()]).toEqual([true, true]);
        // Once a second.
        expect(lengths).toEqual(['a2 Bmore']);
        jest.advanceTimersByTime(999);
        grow();
        jest.advanceTimersByTime(1);
        grow();
        expect(lengths).toEqual(['a2 Bmore', 'a2 Bmoremoremoremore']);
        expect(index.items[3].adapter.getText()).toBe('Bmoremoremoremore');
        expect(texts.postpone).toHaveBeenCalledTimes(2);
        expect(overview.follow).toHaveBeenCalledTimes(2);
        expect(passes()).toBe(1);
        const request = jest.spyOn(service, 'requestRender').mockImplementation(() => undefined);
        jest.advanceTimersByTime(900);
        grow();
        jest.advanceTimersByTime(900);
        expect(request).not.toHaveBeenCalled();
        jest.advanceTimersByTime(200);
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('needs the whole pass when anything else changes', async () => {
        const [first] = Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]'));
        expect(grow(first)).toBe(false);
        // Until that has happened, a longer answer is not enough.
        expect(grow()).toBe(false);
        await service.renderNow();
        expect(grow()).toBe(true);
        expect(grow(null)).toBe(false);
        await service.renderNow();
        document.querySelector('main')!.insertAdjacentHTML('beforeend', message('u3', 'user', 'Q3'));
        expect(grow()).toBe(false);
        await service.renderNow();
        expect(index.items.map(({ key }: any) => key)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3']);
        expect(grow()).toBe(true);
    });

    it('needs the whole pass when the site has removed the toolbar, during a search, and with highlights', async () => {
        focus.setSearchQuery('more');
        expect(grow()).toBe(false);
        focus.setSearchQuery('');
        await service.renderNow();
        index.items[3].value = { highlights: [{ id: 'h' }] };
        expect(grow()).toBe(false);
        await service.renderNow();
        last().querySelector('.ext-toolbar-row')!.remove();
        expect(grow()).toBe(false);
    });
});

describe('the places of messages', () => {
    it('are measured at the ends only while the messages between keep their distances', () => {
        const tops = [0, 100, 200, 300, 400];
        const looks = [0, 0, 0, 0, 0];
        document.body.innerHTML = '<main></main>';
        const items = tops.map((_, i) => {
            const element = document.createElement('div');
            document.body.append(element);
            element.getBoundingClientRect = () => { looks[i] += 1; return { top: tops[i], height: 0 } as DOMRect; };
            return { key: `m${i}`, mounted: true, adapter: { element } };
        });
        const index = new ThreadIndex() as any;
        index.items = items;
        const scroll = { offsetOf: (el: Element) => el.getBoundingClientRect().top };
        const measure = () => { looks.fill(0); return Array.from(index.measureOffsets(scroll).values()); };
        expect(measure()).toEqual([0, 100, 200, 300, 400]);
        // Longer at the end, in a scroller that counts from there.
        tops.splice(0, 5, -50, 50, 150, 250, 375);
        expect(measure()).toEqual([-50, 50, 150, 250, 375]);
        expect(looks).toEqual([1, 0, 0, 1, 1]);
        // One in the middle has changed its height.
        tops.splice(0, 5, 0, 100, 230, 330, 430);
        expect(measure()).toEqual([0, 100, 230, 330, 430]);
        // One less.
        items.pop();
        expect(measure()).toEqual([0, 100, 230, 330]);
        expect(looks).toEqual([1, 1, 1, 1, 0]);
    });
});
