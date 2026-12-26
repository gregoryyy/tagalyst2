type SiteInfo = {
    /** As shown to the user. */
    label: string;
    hosts: string[];
    chatId(path: string): string | null;
    chatPath(chatId: string): string;
    /** Where a new chat starts. Set it if a question can be put into the page there. */
    newChatPath?: string;
    /** Where the site lists the user's chats; default: at the start. */
    listPath?: string;
    /** Works only after the user has switched it on, when Chrome asks for access to the site. */
    optional?: boolean;
};

/**
 * Names and addresses of the sites, also for the worker and the library, which never see a page.
 * The worker takes the site of a page from here, never from what the page says.
 */
const SITES: Record<string, SiteInfo> = {
    chatgpt: {
        label: 'ChatGPT',
        hosts: ['chatgpt.com', 'chat.openai.com'],
        chatId: path => path.match(/\/c\/([^/?#]+)/)?.[1] || null,
        chatPath: id => `/c/${id}`,
        newChatPath: '/',
    },
    claude: {
        label: 'Claude',
        hosts: ['claude.ai'],
        chatId: path => path.match(/^\/chat\/([\w-]+)/)?.[1] || null,
        chatPath: id => `/chat/${id}`,
        newChatPath: '/new',
        listPath: '/chats',
        optional: true,
    },
    gemini: {
        label: 'Gemini',
        hosts: ['gemini.google.com'],
        // The library and other places are at /app/<word>. With several accounts: /u/1/app/<id>.
        chatId: path => path.match(/\/app\/((?=[^/]*\d)\w{8,})\/?$/)?.[1] || null,
        chatPath: id => `/app/${id}`,
        newChatPath: '/app',
        listPath: '/app',
        optional: true,
    },
};

/** Of all pages of a site, as Chrome wants it. */
const sitePatterns = (site: string) => SITES[site].hosts.map(host => `https://${host}/*`);
const siteOfHost = (host: string) => Object.keys(SITES).find(site => SITES[site].hosts.includes(host)) || null;

(globalThis as any).SITES = SITES;
(globalThis as any).siteOfHost = siteOfHost;
(globalThis as any).sitePatterns = sitePatterns;
