/** Hosts of each site. The worker takes the site of a page from here, never from what the page says. */
const SITE_HOSTS: Record<string, string[]> = {
    chatgpt: ['chatgpt.com', 'chat.openai.com'],
};

const siteOfHost = (host: string) => Object.keys(SITE_HOSTS).find(site => SITE_HOSTS[site].includes(host)) || null;

(globalThis as any).SITE_HOSTS = SITE_HOSTS;
(globalThis as any).siteOfHost = siteOfHost;
