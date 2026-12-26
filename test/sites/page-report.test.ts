/** What people send to get the extension repaired must not tell what they wrote. */
import { PageModel, PageReport, sitePage } from '../test-exports';

const CHAT = '3f2b8c1e-9a47-4d10-b6de-1c5a7f90e244';
const MESSAGE = '7be1a2c3-0d4f-4a58-8a7b-c9d8e7f60514';
const PAGE = `
<!-- Zanzibar comment -->
<nav aria-label="Chat history"><a href="/g/g-p-68a1b2c3d4e5f607-merger-plan/c/${CHAT}" title="Zanzibar merger">Zanzibar merger</a>
<button aria-label="Open options for Zanzibar" data-testid="history-item-0-options"></button>
<img src="https://cdn.example.com/u/jsmith.png" alt="Jo Smith" data-username="jsmith"></nav>
<main data-project="zanzibar-merger" data-ip-country="Zanzibar">
<div data-message-author-role="user" data-message-id="${MESSAGE}" class="text-base ext-starred"><div class="whitespace-pre-wrap">Zanzibar costs 4711 euros, ask jo@example.com 🙂 Überweisung</div></div>
<div data-message-author-role="assistant" data-message-id="${MESSAGE.replace('7be', '8ce')}"><div class="markdown">
<a href="https://zanzibar.example.com/secret?q=4711">source</a><pre>token=hunter2</pre></div></div>
<form><textarea id="prompt-textarea" placeholder="Message Zanzibar">Draft about Zanzibar</textarea><input value="hunter2"></form>
<script>window.user = "jsmith"</script><div data-ext="1">Zanzibar tag</div></main>`;

it('replaces the name of a project even if it is a word of user interfaces', () => {
    history.replaceState({}, '', `/g/g-p-68a1b2c3d4e5f607-canvas-chat/c/${CHAT}`);
    const [first] = new PageReport().structure().split('\n');
    expect(first).toMatch(/\/g\/g-p-id\d+-xxxxxx-xxxx\/c\//);
});

describe('PageReport', () => {
    beforeEach(() => {
        history.replaceState({}, '', `/g/g-p-68a1b2c3d4e5f607-merger-plan/c/${CHAT}`);
        document.title = 'Zanzibar merger - ChatGPT';
        document.body.innerHTML = PAGE;
        sitePage.reset();
        sitePage.findMessages(document);
    });

    it.each(['structure', 'capture'])('%s contains nothing private', kind => {
        const report: string = new PageReport()[kind]();
        ['zanzibar', 'merger', 'plan', 'smith', 'hunter', '4711', 'example.com', 'jo@', 'berweisung', 'draft', '🙂',
            CHAT, MESSAGE, CHAT.slice(0, 8), '68a1b2c3d4e5f607', 'ext-starred', 'tag']
            .forEach(secret => expect(report.toLowerCase()).not.toContain(secret.toLowerCase()));
    });

    it('structure keeps what repairs need', () => {
        const report: string = new PageReport().structure();
        ['messages: roles-2023', '[data-message-author-role=assistant]', '[data-testid=history-item-N-options]',
            '[aria-label=Chat history]', '#prompt-textarea', '/c/'].forEach(part => expect(report).toContain(part));
    });

    it('capture is a page the extension can read like the original', () => {
        const text = sitePage.findMessages(document)[0].textContent!;
        const html: string = new PageReport().capture();
        expect(html).toMatch(/^<!DOCTYPE html>\n<!-- origin: captured \d{4}-\d\d \| url: https:\/\/\S+\/c\/\S+ \| variant: roles-2023 -->/);
        const url = new URL(html.match(/url: (\S+)/)![1]);
        history.replaceState({}, '', url.pathname);
        document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>/, '');
        const page = new PageModel(sitePage.site);
        const messages = page.findMessages(document);
        expect(messages.map((el: Element) => page.messageRole(el))).toEqual(['user', 'assistant']);
        expect(new Set(messages.map((el: Element) => page.messageId(el))).size).toBe(2);
        expect(page.chatList().rows.map((row: any) => row.chatId)).toEqual([page.chatId()]);
        expect(messages[0].textContent).toMatch(/^X{1}x+ x+ 0{4} x+/);
        expect(Math.abs(messages[0].textContent.length - text.length)).toBeLessThan(3);
    });
});
