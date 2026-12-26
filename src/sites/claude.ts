/// <reference path="./page-model.ts" />
/// <reference path="./hosts.ts" />

/** From a page saved in December 2026: test/captures/claude. */
siteDefinitions.push((() => {
    const { chatId } = SITES.claude;
    const rows = (root: Element): ChatRow[] => Array.from(root.querySelectorAll<HTMLElement>('a[href*="/chat/"]'))
        .map(el => ({ el, chatId: chatId(el.getAttribute('href') || '') || '' }))
        .filter(row => row.chatId);
    const HEADER = '[data-testid="chat-header"]';

    return {
        site: 'claude',
        ...SITES.claude,
        projectId: path => path.match(/^\/project\/([\w-]+)/)?.[1] || null,
        isProjectPage: path => /^\/project\/[^/]+\/?$/.test(path),

        messages: [{
            name: 'rows-2026',
            select: '[data-transcript-row="true"][data-perf-row="human"], [data-transcript-row="true"][data-perf-row="assistant"]',
            role: el => ({ human: 'user', assistant: 'assistant' } as Record<string, string>)[el.getAttribute('data-perf-row') || ''] || null,
            id: el => el.getAttribute('data-of'),
            // An answer has several parts, with lines about its steps between them.
            body: '[data-testid="user-message"], [data-reply-words]',
            bodyOnly: true,
            place: el => {
                const [at, of] = ['data-message-position', 'data-message-count'].map(name => Number(el.getAttribute(name)));
                return at > 0 && of >= at ? { at, of } : null;
            },
            unloads: true,
        }],

        header: [],
        chatList: [{
            name: 'links',
            find: () => {
                const root = document.querySelector('nav a[href*="/chat/"]')?.closest('nav');
                return root ? { root, rows: rows(root) } : null;
            },
        }],
        projectChats: () => {
            const root = document.querySelector('#main-content') || document.body;
            return { root, rows: rows(root) };
        },
        chatRow: id => document.querySelector(`nav a[href$="/chat/${id}"]`),
        projectRow: id => (id ? document.querySelector(`nav a[href$="/project/${id}"]`) : null),

        // There is an empty <main> in front of the real one.
        main: '#main-content',
        headerTitle: `${HEADER} [data-testid="chat-title-menu"], ${HEADER} span[role="status"]:not(.sr-only)`,
        unloadingScroller: '[data-autoscroll-container]',
        pageHeader: HEADER,
        headerActions: `${HEADER} [data-action="share"]`,
        composer: '[data-testid="chat-input"]',
        preformatted: '[data-testid="user-message"] p, [data-testid="user-message"]',
        isAttachment: node => node.matches('[data-testid="file-thumbnail"]') || !!node.querySelector('canvas'),
    } as SiteDefinition;
})());
