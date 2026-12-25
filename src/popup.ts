/** Popup of the extension's icon: what works on this page, and what to send when something doesn't. */
(() => {
    const api = (globalThis as any).chrome;
    const byId = (id: string) => document.getElementById(id)!;
    const say = (text: string) => { byId('done').textContent = text; };

    const ask = async (type: string) => {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true });
        return api.tabs.sendMessage(tab.id, { type });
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
    };

    const run = (id: string, action: () => Promise<string>) => byId(id).addEventListener('click', () => {
        action().then(say, err => {
            console.error('[tagalyst]', err);
            say('That failed. Reload the page and try again.');
        });
    });

    run('copy-structure', async () => {
        await navigator.clipboard.writeText(await ask('tagalyst.structure'));
        return 'Copied. Nothing was sent.';
    });
    run('save-page', async () => {
        const url = URL.createObjectURL(new Blob([await ask('tagalyst.capture')], { type: 'text/html' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'tagalyst-page.html';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return 'Saved. Nothing was sent.';
    });
    byId('library').addEventListener('click', async () => {
        await api.tabs.create({ url: api.runtime.getURL('options/library.html') });
        window.close();
    });
    byId('settings').addEventListener('click', () => api.runtime.openOptionsPage());

    const refresh = () => ask('tagalyst.status').then(showStatus).catch(() => {
        byId('status').textContent = 'Tagalyst does not run on this page. If this is a chat, reload it.';
    });
    refresh();
    setInterval(refresh, 1000);
})();
