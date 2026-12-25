/// <reference path="./worker/store.ts" />

declare function importScripts(...paths: string[]): void;

/**
 * Service worker: the one place that writes to storage, and what the extension's icon shows.
 */
(() => {
    importScripts('shared/config.js', 'shared/storage.js', 'sites/hosts.js', 'shared/records.js', 'shared/snippets.js',
        'worker/text-store.js', 'worker/store.js');
    const api = (globalThis as any).chrome;
    const store = new TagalystStore(new TextStore());

    const sourceOf = (sender: any): CommandSource | null => {
        if (sender.id !== api.runtime.id) return null;
        if (sender.url?.startsWith(api.runtime.getURL(''))) return { own: true };
        const { origin, host } = new URL(sender.url);
        const site = siteOfHost(host);
        return site && sender.tab ? { own: false, site, origin } : null;
    };

    api.runtime.onMessage.addListener((message: any, sender: any, respond: (answer: unknown) => void) => {
        if (message?.type === 'tagalyst.health') {
            if (sender.id === api.runtime.id && sender.tab?.id) show(sender.tab.id, Array.isArray(message.warnings) ? message.warnings.map(String) : []);
            return undefined;
        }
        if (!/^(storage|mark|chat|texts)\./.test(message?.type)) return undefined;
        const source = sourceOf(sender);
        if (!source) return undefined;
        store.handle(message, source).then(
            value => respond({ ok: true, value }),
            err => {
                console.error('[tagalyst]', message.type, err);
                respond({ ok: false, error: String(err?.message || err) });
            },
        );
        return true; // answered later
    });

    api.storage.onChanged.addListener((changes: any, area: string) => {
        const change = area === 'local' && changes[TAGALYST_CONFIG_STORAGE_KEY];
        if (!change) return;
        const method = (value: any) => snippetMethod({ ...TAGALYST_DEFAULT_CONFIG, ...(value || {}) });
        if (method(change.oldValue) !== method(change.newValue)) {
            store.refreshSnippets().catch(err => console.error('[tagalyst] snippets', err));
        }
    });

    const show = (tabId: number, warnings: string[]) => {
        api.action.setBadgeBackgroundColor({ tabId, color: '#b45309' });
        api.action.setBadgeText({ tabId, text: warnings.length ? '!' : '' });
        api.action.setTitle({ tabId, title: warnings.length ? `Tagalyst 2: ${warnings[0]}` : 'Tagalyst 2' });
    };

    // The next page in the tab may be another site, where nobody would take the warning back.
    api.tabs.onUpdated.addListener((tabId: number, change: any) => {
        if (change.status === 'loading') show(tabId, []);
    });
})();
