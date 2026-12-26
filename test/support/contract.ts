/** What every known page of every site must deliver. Each page's first comment names its origin, address and variant. */
import fs from 'fs';
import path from 'path';
import { PageModel } from '../test-exports';

/** `dir`: with a folder per site. */
export const pagesIn = (dir: string) => fs.readdirSync(dir).filter(site => fs.statSync(path.join(dir, site)).isDirectory())
    .flatMap(site => fs.readdirSync(path.join(dir, site)).filter(file => file.endsWith('.html')).map(file => {
        // There is no layout here, and the rules of a real page take long to read.
        const html = fs.readFileSync(path.join(dir, site, file), 'utf8').replace(/<style>[\s\S]*?<\/style>/, '');
        const [, origin, url, variant] = html.match(/<!-- origin: (.+?) \| url: (\S+) \| variant: (\S+) -->/)!;
        return { site, name: `${site}/${file}`, html, origin, url: new URL(url), variant };
    }));
export type Page = ReturnType<typeof pagesIn>[number];

export const load = ({ html, url }: Page): any => {
    history.replaceState({}, '', url.pathname);
    document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>/, '');
    return PageModel.forHost(url.host);
};

export const checkContract = (fixtures: Page[]) => describe.each(fixtures)('page of $name', fixture => {
    let page: any;
    let messages: HTMLElement[];

    beforeAll(() => {
        page = load(fixture);
        messages = page.findMessages(document);
    });

    it('is recognised as its variant and as healthy', () => {
        expect(page.site.site).toBe(fixture.site);
        expect(page.kind()).toBe('chat');
        expect(page.messagesVariant).toBe(fixture.variant);
        expect(page.health(true, 0)).toMatchObject({ messages: 'ok', messageIds: 'ok', messageBody: 'ok' });
    });

    it('has messages of both sides, each with a body', () => {
        const roles = messages.map(el => page.messageRole(el));
        expect(new Set(roles)).toEqual(new Set(['user', 'assistant']));
        messages.forEach(el => {
            expect(page.closestMessage(el.querySelector('*') || el)).toBe(el);
            if (page.messageRole(el) === 'assistant') {
                expect(page.messageBodies(el).length).toBeGreaterThan(0);
                // Real answers have buttons of their own, on code and pictures.
                if (fixture.origin.startsWith('synthetic')) expect(page.messageBodies(el)[0].querySelector('button')).toBeNull();
            }
        });
    });

    it('has ids that are unique and the same on the next visit', () => {
        const ids = messages.map(el => page.messageId(el));
        expect(ids.every(Boolean)).toBe(true);
        expect(new Set(ids).size).toBe(ids.length);
        page = load(fixture);
        messages = page.findMessages(document);
        expect(messages.map(el => page.messageId(el))).toEqual(ids);
    });

    it('has a chat list that knows this chat, or says that it does not', () => {
        const list = page.chatList();
        if (list.rows) expect(list.rows.map((row: any) => row.chatId)).toContain(page.chatId());
        else expect(page.health(true, 0).chatList).toBe('reduced');
    });

    it('knows what surrounds the messages', () => {
        expect(page.composer()).not.toBeNull();
        [page.pageHeader(), page.headerAnchor()].forEach(el => expect(el && page.closestMessage(el)).toBeNull());
        expect(page.tabTitle()).toBeTruthy();
        expect(page.tabTitle()).not.toContain(page.site.label);
    });
});
