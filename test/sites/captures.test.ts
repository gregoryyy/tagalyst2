/** Real pages with filler text: test/captures/README.md. */
import path from 'path';
import { checkContract, load, pagesIn } from '../support/contract';

const fixtures = pagesIn(path.resolve(__dirname, '../captures'));
checkContract(fixtures);

describe('real pages', () => {
    const open = (site: string) => {
        const page = load(fixtures.find(({ name }) => name === `${site}/2026-12.html`)!);
        // As in the page itself, whose host decides.
        (globalThis as any).sitePage = page;
        return { page, messages: page.findMessages(document) as HTMLElement[] };
    };
    const original = (globalThis as any).sitePage;
    afterAll(() => { (globalThis as any).sitePage = original; });

    it('Claude: counts the messages and has two parts of the chat at once', () => {
        const { page, messages } = open('claude');
        const places = messages.map(el => page.messagePlace(el));
        expect(places.map(({ at }: any) => at)).toEqual([...Array(31).keys(), 61, 62, 63, 64].map(i => i + 1));
        expect(places.every(({ of }: any) => of === 65)).toBe(true);
    });

    it('Claude: takes the parts of an answer, without the lines about its steps', () => {
        const { page, messages } = open('claude');
        const answer = messages.find(el => page.messageRole(el) === 'assistant')!;
        const roots = page.textRoots(answer);
        expect(roots).toHaveLength(2);
        expect(answer.querySelector('[data-testid="TurnStatus"]')).not.toBeNull();
        roots.forEach((el: Element) => expect(el.querySelector('[data-testid="TurnStatus"]')).toBeNull());
    });

    it('Gemini: takes a prompt without its label for screen readers', () => {
        const { page, messages } = open('gemini');
        expect(messages).toHaveLength(40);
        const label = messages[0].querySelector('h5')!;
        expect(page.textRoots(messages[0])[0].contains(label)).toBe(true);
        expect(page.isSkipped(label)).toBe(true);
    });

    it.each(['claude', 'gemini'])('%s: finds the places for its own things', site => {
        const { page } = open(site);
        expect(page.chatArea()).not.toBeNull();
        expect(page.chatArea().contains(page.findMessages(document)[0])).toBe(true);
        expect(page.unloadsMessages(document.querySelector(page.site.unloadingScroller)!)).toBe(true);
        expect(page.headerRoom()).not.toBeNull();
        expect(page.hasHeaderActions()).toBe(true);
        expect(page.listedTitles(page.chatId()).chat).toBeTruthy();
    });
});
