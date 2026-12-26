/**
 * What every known variant of every site must deliver. A new variant is a new file in
 * test/fixtures/sites/<site>/.
 */
import path from 'path';
import { PageModel, siteDefinitions } from '../test-exports';
import { checkContract, load, pagesIn } from '../support/contract';

const fixtures = pagesIn(path.resolve(__dirname, '../fixtures/sites'));
checkContract(fixtures);

it.each([
    ['claude', '/new', null], ['claude', '/chat/3f2b8c1e-9a47-4d10-b6de-1c5a7f90e244', '3f2b8c1e-9a47-4d10-b6de-1c5a7f90e244'], ['claude', '/project/3f2b', null],
    ['gemini', '/app', null], ['gemini', '/app/library', null], ['gemini', '/app/5d0c1b2a3f4e6789', '5d0c1b2a3f4e6789'], ['gemini', '/u/1/app/5d0c1b2a3f4e6789', '5d0c1b2a3f4e6789'],
])('%s: the chat at %s is %s', (site, address, id) => {
    expect(siteDefinitions.find((definition: any) => definition.site === site).chatId(address)).toBe(id);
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

