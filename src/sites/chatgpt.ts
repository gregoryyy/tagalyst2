/// <reference path="./page-model.ts" />
/// <reference path="./hosts.ts" />

siteDefinitions.push((() => {
    const CHAT_LINK = 'a[href*="/c/"]';
    const { chatId } = SITES.chatgpt;
    const rows = (root: Element, selector: string): ChatRow[] =>
        Array.from(root.querySelectorAll<HTMLElement>(selector))
            .map(el => ({ el, chatId: chatId(el.getAttribute('href') || '') || '' }))
            .filter(row => row.chatId);

    return {
        site: 'chatgpt',
        ...SITES.chatgpt,
        projectId: path => path.match(/\/g\/([^/]+)/)?.[1] || null,
        isProjectPage: path => /\/g\/.*\/project\/?$/.test(path),

        messages: [
            {
                // Until autumn 2026, still served to some.
                name: 'roles-2023',
                select: '[data-message-author-role]',
                role: el => el.getAttribute('data-message-author-role'),
                id: el => el.getAttribute('data-message-id'),
                body: '.markdown',
            },
            {
                // Checked with a page saved in December 2026. The key is "<turn>:<n>:user",
                // "<turn>:<n>:assistant", or a part that is no message; in older reports without <n>.
                name: 'units-2026',
                select: '[data-chatgpt-search-unit-key$=":user"], [data-chatgpt-search-unit-key$=":assistant"]',
                role: el => el.getAttribute('data-chatgpt-search-unit-key')?.split(':').pop() || null,
                id: el => {
                    const unit = el.getAttribute('data-chatgpt-search-unit-key');
                    if (!unit) return null;
                    for (const name of ['data-chatgpt-search-message-ids', 'data-message-id', 'data-chatgpt-selection-message-id']) {
                        const value = el.getAttribute(name) || el.querySelector(`[${name}]`)?.getAttribute(name);
                        const id = value?.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] || value?.split(/[\s,]+/)[0];
                        if (id) return id;
                    }
                    // "fallback-turn-3" counts from what is loaded and changes with it.
                    return unit.startsWith('fallback-') ? null : unit;
                },
                body: '[data-markdown-text-style="assistant-message"], [data-user-message-bubble="true"], .markdown',
                unloads: true,
            },
        ],

        header: [{
            name: 'model-button',
            find: page => {
                for (const name of ['[data-testid*="model-switcher"]', '[aria-label*="model" i]', '[aria-label*="mode" i]', '[data-testid*="mode" i]']) {
                    const button = Array.from(document.querySelectorAll<HTMLElement>(`header button${name}`))
                        .find(el => PageModel.isShown(el) && !page.closestMessage(el) && !el.closest('nav, aside') && !Utils.isExtensionNode(el));
                    if (button) return button;
                }
                return null;
            },
        }],

        chatList: [
            {
                name: 'links',
                find: () => {
                    // The page has several navs; the history is the one with chats in it.
                    const root = document.querySelector(`nav ${CHAT_LINK}`)?.closest('nav');
                    return root ? { root, rows: rows(root, CHAT_LINK) } : null;
                },
            },
            {
                // Reported since autumn 2026: chats that are not links. Take the list with the most text.
                name: 'titles',
                find: () => {
                    const size = (el: Element) => el.textContent?.length || 0;
                    const root = Array.from(document.querySelectorAll('nav, aside'))
                        .filter(el => !el.closest('main') && size(el))
                        .sort((a, b) => size(b) - size(a))[0];
                    return root ? { root, rows: null } : null;
                },
            },
        ],
        projectChats: () => {
            const root = document.querySelector('main') || document.body;
            return { root, rows: rows(root, `li[class*="project-item"] ${CHAT_LINK}`) };
        },
        chatRow: id => document.querySelector(`nav a[href*="/c/${id}"]`),
        projectRow: id => document.querySelector<HTMLElement>(id ? `nav a[href*="/g/${id}"]` : 'nav a[href*="/g/"]')
            || document.querySelector<HTMLElement>('nav a[href*="/project"]'),
        titleSeparator: '•',

        // Since December 2026 the header has the chat's title, in a breadcrumb with its project, and no
        // room for another element: what is put in gets clipped.
        headerTitle: 'main header [data-chat-title-menu]',
        // The page keeps the last few chats, hidden, each with a <main> of its own.
        chatOf: el => el.closest('[data-chatgpt-conversation-selection-target]')?.getAttribute('data-chatgpt-conversation-selection-target') || null,
        moreBelow: scroller => (scroller.querySelector('[data-virtualized-turn]')
            ? !!scroller.querySelector('[data-virtualized-turns-below="true"]') : null),
        unloadingScroller: '[data-app-action-timeline-scroll]',
        pageHeader: '#page-header, main header',
        headerActions: '#conversation-header-actions, main header [data-chat-share-button]',
        composer: '#prompt-textarea, main form textarea, main form [contenteditable="true"]',
        preformatted: '.whitespace-pre-wrap, [data-user-message-bubble="true"]',
        isAttachment: node => node.matches('[id^="textdoc-message"], #codemirror, .textdoc-message')
            || !!node.querySelector('canvas, .cm-editor'),
    } as SiteDefinition;
})());
