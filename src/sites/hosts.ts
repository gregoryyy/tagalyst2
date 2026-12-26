type SiteInfo = {
    /** As shown to the user. */
    label: string;
    hosts: string[];
    chatId(path: string): string | null;
    chatPath(chatId: string): string;
    /** Where a new chat starts. Set it if a question can be put into the page there. */
    newChatPath?: string;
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
};

const siteOfHost = (host: string) => Object.keys(SITES).find(site => SITES[site].hosts.includes(host)) || null;

(globalThis as any).SITES = SITES;
(globalThis as any).siteOfHost = siteOfHost;
