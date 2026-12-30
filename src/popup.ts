/// <reference path="./sites/hosts.ts" />

/** Popup of the extension's icon: what works on this page, and what to send when something doesn't. */
(() => {
    const api = (globalThis as any).chrome;
    const byId = (id: string) => document.getElementById(id)!;
    const say = (text: string) => { byId('done').textContent = text; };

    const currentTab = async () => (await api.tabs.query({ active: true, currentWindow: true }))[0];
    const ask = async (type: string) => api.tabs.sendMessage((await currentTab()).id, { type });
    let known = false;

    /**
     * The report of a page on which the extension does not run. The click on the icon allows it to
     * look at this one tab. Nothing stays there but the unused code.
     */
    const reportOf = async (what: 'structure' | 'capture'): Promise<string> => {
        const target = { tabId: (await currentTab()).id };
        const run = async (func: (...args: any[]) => unknown, ...args: unknown[]) => (await api.scripting.executeScript({ target, func, args }))[0].result;
        const loaded = await run(() => {
            const scope = globalThis as any;
            if (scope.PageReport) return true;
            const name = location.hostname.replace(/^www\./, '').split('.')[0];
            scope.EXT_ATTR = 'data-ext-owned';
            scope.sitePage = { site: { site: location.hostname, label: name.charAt(0).toUpperCase() + name.slice(1) }, messagesVariant: null };
            return false;
        });
        if (!loaded) await api.scripting.executeScript({ target, files: ['content/content/services/page-report.js'] });
        return await run((name: string) => new (globalThis as any).PageReport()[name](), what) as string;
    };

    const showStatus = (status: any) => {
        const { label, kind, waiting, problems } = status;
        byId('status').textContent = kind !== 'chat' ? `${label}: open a chat to use Tagalyst.`
            : waiting ? `${label}: waiting for the chat to load.`
                : problems.some((p: any) => p.warn) ? `${label}: something doesn't work.`
                    : problems.length ? `${label}: works, with a limit.`
                        : `${label}: everything works.`;
        byId('problems').replaceChildren(...problems.map((problem: any) => {
            const item = document.createElement('li');
            item.textContent = problem.text;
            item.className = problem.warn ? 'warn' : '';
            return item;
        }));
        byId('report').hidden = false;
        known = true;
    };

    const run = (id: string, action: () => Promise<string>) => byId(id).addEventListener('click', () => {
        action().then(say, err => {
            console.error('[tagalyst]', err);
            say(known ? 'That failed. Reload the page and try again.' : 'Chrome does not allow this here. Open the page, then click the icon again.');
        });
    });

    run('copy-structure', async () => {
        await navigator.clipboard.writeText(await (known ? ask('tagalyst.structure') : reportOf('structure')));
        return 'Copied. Nothing was sent.';
    });
    run('save-page', async () => {
        const url = URL.createObjectURL(new Blob([await (known ? ask('tagalyst.capture') : reportOf('capture'))], { type: 'text/html' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'tagalyst-page.html';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return 'Saved. Nothing was sent.';
    });
    [['library', ''], ['history', '#history']].forEach(([id, view]) => byId(id).addEventListener('click', async () => {
        await api.tabs.create({ url: api.runtime.getURL('options/library.html') + view });
        window.close();
    }));
    byId('settings').addEventListener('click', () => api.runtime.openOptionsPage());

    /** The optional site this tab shows, while Tagalyst is not allowed there. */
    let offered: string | null = null;
    byId('allow').addEventListener('click', async () => {
        // First of all: Chrome only asks right after a click. It may close this window to do so.
        const allowed = await api.permissions.request({ origins: sitePatterns(offered!) });
        if (!allowed) return;
        byId('allow').hidden = true;
        say('Switched on. Reload the page to start.');
    });

    const offer = async () => {
        // Chrome tells the address because of the click on the icon.
        const { url } = await currentTab();
        const site = url ? siteOfHost(new URL(url).host) : null;
        const missing = !!site && !!SITES[site].optional && !await api.permissions.contains({ origins: sitePatterns(site) });
        offered = missing ? site : null;
        byId('allow').hidden = !missing;
        if (!missing) return;
        const { label } = SITES[site!];
        byId('allow').textContent = `Use Tagalyst on ${label}`;
        byId('status').textContent = `Tagalyst is switched off on ${label}.`;
    };

    const refresh = () => ask('tagalyst.status').then(showStatus).catch(async () => {
        known = false;
        byId('status').textContent = 'Tagalyst does not run on this page. If it is a chat on a supported site, reload it.';
        byId('report-title').textContent = 'To support this site';
        byId('report').hidden = false;
        await offer();
    });
    refresh();
    setInterval(refresh, 1000);
})();
