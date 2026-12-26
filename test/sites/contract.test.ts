/**
 * What every known variant of every site must deliver. A new variant is a new file in
 * test/fixtures/sites/<site>/, whose first comment names its origin, address and variant.
 */
import fs from 'fs';
import path from 'path';
import { PageModel, siteDefinitions } from '../test-exports';

const DIR = path.resolve(__dirname, '../fixtures/sites');
const fixtures = fs.readdirSync(DIR).flatMap(site => fs.readdirSync(path.join(DIR, site)).map(file => {
    const html = fs.readFileSync(path.join(DIR, site, file), 'utf8');
    const [, origin, url, variant] = html.match(/<!-- origin: (.+?) \| url: (\S+) \| variant: (\S+) -->/)!;
    return { site, name: `${site}/${file}`, html, origin, url: new URL(url), variant };
}));

const load = ({ html, url }: typeof fixtures[number]) => {
    history.replaceState({}, '', url.pathname);
    document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>/, '');
    return PageModel.forHost(url.host);
};

describe.each(fixtures)('page of $name', fixture => {
    let page: any;
    let messages: HTMLElement[];

    beforeEach(() => {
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
                expect(page.messageBodies(el)[0].querySelector('button')).toBeNull();
            }
        });
    });

    it('has ids that are unique and the same on the next visit', () => {
        const ids = messages.map(el => page.messageId(el));
        expect(ids.every(Boolean)).toBe(true);
        expect(new Set(ids).size).toBe(ids.length);
        const again = load(fixture);
        expect(again.findMessages(document).map((el: Element) => again.messageId(el))).toEqual(ids);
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

describe('a page that keeps other chats, hidden and in front', () => {
    const panes = () => load(fixtures.find(({ name }) => name.endsWith('units-2026-panes.html'))!);

    it('takes everything from the open one', () => {
        const page = panes();
        const texts = page.findMessages(document).map((el: Element) => el.textContent);
        expect(texts).toHaveLength(4);
        expect(texts.join()).not.toContain('Hidden');
        const open = document.querySelector('[data-app-shell-active-page="true"]')!;
        [page.contentRoot(), page.chatArea(), page.pageHeader(), page.composer()].forEach(el => expect(open.contains(el)).toBe(true));
    });

    it('does not take the messages of the last chat for those of the next, whose address is already there', () => {
        const page = panes();
        expect(page.findMessages(document)).toHaveLength(4);
        history.replaceState({}, '', '/c/00000000-0000-4000-8000-000000000009');
        expect(page.findMessages(document)).toEqual([]);
        // A new chat can have another id in the page at first.
        const fresh = panes();
        history.replaceState({}, '', '/c/00000000-0000-4000-8000-000000000077');
        expect(fresh.findMessages(document)).toHaveLength(4);
    });
});

describe('choosing a variant', () => {
    const page = () => new PageModel(siteDefinitions[0]);
    const unit = (key: string, id: string, text = 'text') =>
        `<div data-chatgpt-search-unit-key="${key}" data-message-id="${id}">${text}</div>`;

    it.each([
        ['nested', '<div data-message-author-role="user" data-message-id="1">a<p data-message-author-role="assistant" data-message-id="2">b</p></div>'],
        ['of an unknown role', '<div data-message-author-role="banner" data-message-id="1">a</div>'],
        ['empty', '<div data-message-author-role="user" data-message-id="1"> </div>'],
        ['all under one id', '<div data-message-author-role="user" data-message-id="1">a</div><div data-message-author-role="assistant" data-message-id="1">b</div>'],
    ])('rejects messages that are %s', (_name, html) => {
        document.body.innerHTML = html;
        expect(page().findMessages(document)).toEqual([]);
    });

    it('takes the next variant when the first does not fit', () => {
        document.body.innerHTML = `<div data-message-author-role="banner">a</div>${unit('t:user', 'u')}${unit('t:assistant', 'a')}`;
        const model = page();
        expect(model.findMessages(document).map((el: Element) => model.messageId(el))).toEqual(['u', 'a']);
        expect(model.messagesVariant).toBe('units-2026');
    });

    it('calls a page unknown only after a while, and only if it has loaded', () => {
        history.replaceState({}, '', '/c/1');
        document.body.innerHTML = '<main></main>';
        expect(page().health(false, 60000).messages).toBe('waiting');
        document.body.innerHTML = '<main><form><textarea></textarea></form></main>';
        expect(page().health(false, 2000).messages).toBe('waiting');
        expect(page().health(false, 60000).messages).toBe('unknown');
        history.replaceState({}, '', '/');
        expect(page().health(false, 60000).messages).toBe('none');
    });
});

it('does not take another host for a known one', () => {
    expect(PageModel.forHost('chatgpt.com.example.org')).toBeNull();
});

