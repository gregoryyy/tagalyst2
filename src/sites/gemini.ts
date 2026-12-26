/// <reference path="./page-model.ts" />
/// <reference path="./hosts.ts" />

/** From a page saved in December 2026: test/captures/gemini. */
siteDefinitions.push((() => {
    const { chatId } = SITES.gemini;
    const LIST = 'conversations-list, [data-test-id="all-conversations"]';
    const rows = (root: Element): ChatRow[] => Array.from(root.querySelectorAll<HTMLElement>('a[href*="/app/"]'))
        .map(el => ({ el, chatId: chatId(el.getAttribute('href') || '') || '' }))
        .filter(row => row.chatId);

    return {
        site: 'gemini',
        ...SITES.gemini,
        projectId: () => null,
        isProjectPage: () => false,

        messages: [{
            name: 'turns-2026',
            select: '.conversation-container > user-query, .conversation-container > model-response',
            role: el => ({ 'user-query': 'user', 'model-response': 'assistant' } as Record<string, string>)[el.localName] || null,
            // The site only has an id for a question with its answer.
            id: el => {
                const turn = el.closest('.conversation-container')?.id;
                return turn ? `${turn}:${el.localName === 'user-query' ? 'user' : 'assistant'}` : null;
            },
            body: '.query-text, message-content .markdown',
            bodyOnly: true,
            skip: '.cdk-visually-hidden, source-footnote, sources-carousel-inline, follow-up',
            unloads: false,
        }],

        header: [],
        chatList: [{
            name: 'links',
            find: () => {
                const root = document.querySelector(LIST);
                return root ? { root, rows: rows(root) } : null;
            },
        }],
        projectChats: () => null,
        chatRow: id => document.querySelector(`conversations-list a[href$="/app/${id}"]`),
        projectRow: () => null,

        main: 'chat-window',
        tabLabel: 'Google Gemini',
        // The header is empty on the left; the title is only in the list and in the tab.
        headerTitle: 'top-bar-actions .left-section',
        // Older messages arrive when the user gets to the top, so what is there need not be all.
        unloadingScroller: 'infinite-scroller.chat-history, [data-test-id="chat-history-container"]',
        pageHeader: 'top-bar-actions',
        headerActions: 'top-bar-actions .right-section',
        composer: 'rich-textarea [contenteditable="true"]',
        preformatted: '.query-text-line',
        isAttachment: () => false,
    } as SiteDefinition;
})());
