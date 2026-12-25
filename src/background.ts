/** Shows on the extension's icon what the content script can't read on its page. */
(() => {
    const api = (globalThis as any).chrome;

    const show = (tabId: number, warnings: string[]) => {
        api.action.setBadgeBackgroundColor({ tabId, color: '#b45309' });
        api.action.setBadgeText({ tabId, text: warnings.length ? '!' : '' });
        api.action.setTitle({ tabId, title: warnings.length ? `Tagalyst 2: ${warnings[0]}` : 'Tagalyst 2' });
    };

    api.runtime.onMessage.addListener((message: any, sender: any) => {
        if (message?.type !== 'tagalyst.health' || sender.id !== api.runtime.id || !sender.tab?.id) return;
        show(sender.tab.id, Array.isArray(message.warnings) ? message.warnings.map(String) : []);
    });

    // The next page in the tab may be another site, where nobody would take the warning back.
    api.tabs.onUpdated.addListener((tabId: number, change: any) => {
        if (change.status === 'loading') show(tabId, []);
    });
})();
