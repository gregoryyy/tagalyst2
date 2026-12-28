/// <reference path="./worker/store.ts" />
/// <reference path="./worker/reader.ts" />
/// <reference path="./worker/meaning-store.ts" />

declare function importScripts(...paths: string[]): void;

/**
 * Service worker: the one place that writes to storage, and what the extension's icon shows.
 */
(() => {
    importScripts('shared/config.js', 'shared/storage.js', 'sites/hosts.js', 'shared/records.js', 'shared/snippets.js',
        'worker/text-store.js', 'worker/meaning-store.js', 'worker/store.js', 'worker/reader.js');
    const api = (globalThis as any).chrome;
    const meaning = new MeaningStore();
    const store = new TagalystStore(new TextStore(), undefined, () => meaning.clearPieces(), TextNews.tell);
    const reader = new ChatReader(api, store);

    const sourceOf = (sender: any): CommandSource | null => {
        if (sender.id !== api.runtime.id) return null;
        if (sender.url?.startsWith(api.runtime.getURL(''))) return { own: true };
        const { origin, host } = new URL(sender.url);
        const site = siteOfHost(host);
        return site && sender.tab ? { own: false, site, origin } : null;
    };

    /** Address of a chat on a known site. */
    const parseChat = (address: string) => {
        try {
            const { protocol, host, pathname } = new URL(address);
            const site = protocol === 'https:' ? siteOfHost(host) : null;
            const chatId = site && SITES[site].chatId(pathname);
            return chatId ? { site, chatId } : null;
        } catch {
            return null;
        }
    };

    /** Shows a chat, in its tab if it is open, and tells the page which message to go to. */
    const openChat = async (url: string, target: unknown) => {
        const chat = parseChat(url);
        if (!chat) throw new Error('Not the address of a chat');
        const open = (await api.tabs.query({ url: sitePatterns(chat.site!) })).find((tab: any) => {
            const other = parseChat(tab.url || '');
            return other?.site === chat.site && other?.chatId === chat.chatId;
        });
        if (open) {
            // A tab from before the last update of the extension does not answer; then open another one.
            const answered = await api.tabs.sendMessage(open.id, { type: 'tagalyst.jump', target }).catch(() => null);
            if (answered) {
                await api.tabs.update(open.id, { active: true });
                await api.windows.update(open.windowId, { focused: true });
                return;
            }
        }
        const tab = await api.tabs.create({ url });
        if (target) await api.storage.session.set({ [`jump:${tab.id}`]: { chatId: chat.chatId, target } });
    };

    const takeJump = async (tabId: number, chatId: string) => {
        const key = `jump:${tabId}`;
        const jump = (await api.storage.session.get(key))[key];
        if (jump) await api.storage.session.remove(key);
        return jump?.chatId === chatId ? jump.target : null;
    };

    /** Access may be a moment old, and a page must not open before the extension runs there. */
    const startOn = async (site: string) => {
        if (!SITES[site]?.optional) return;
        await updateSites();
        if (!await api.permissions.contains({ origins: sitePatterns(site) })) throw new Error(`No access to ${SITES[site].label}`);
    };

    const startReading = async (site: string) => {
        await startOn(site);
        await reader.start(site);
    };

    /** Opens a new chat. The page fetches the question from here, and the user sends it. */
    const openQuestion = async (site: string, text: unknown) => {
        const info = Object.prototype.hasOwnProperty.call(SITES, site) ? SITES[site] : null;
        if (!info?.newChatPath || typeof text !== 'string' || !text) throw new Error('This site takes no questions');
        await startOn(site);
        const tab = await api.tabs.create({ url: `https://${info.hosts[0]}${info.newChatPath}` });
        await api.storage.session.set({ [`ask:${tab.id}`]: { site, text } });
    };

    const pendingQuestion = async (tabId: number, site: string) => {
        const key = `ask:${tabId}`;
        const question = (await api.storage.session.get(key))[key];
        return question?.site === site ? question.text : null;
    };

    /**
     * Starts the extension on the optional sites to which Chrome gives access, and only there. Chrome
     * forgets this with every update of the extension.
     */
    const startOnSites = async () => {
        const [{ js, css, run_at: runAt }] = api.runtime.getManifest().content_scripts;
        const running = new Set((await api.scripting.getRegisteredContentScripts()).map(({ id }: any) => id));
        for (const site of Object.keys(SITES).filter(name => SITES[name].optional)) {
            const allowed = await api.permissions.contains({ origins: sitePatterns(site) });
            if (allowed && !running.has(site)) await api.scripting.registerContentScripts([{ id: site, matches: sitePatterns(site), js, css, runAt }]);
            if (!allowed && running.has(site)) await api.scripting.unregisterContentScripts({ ids: [site] });
        }
    };
    // One after the other: two at the same time would both register.
    let starting: Promise<void> = Promise.resolve();
    const updateSites = () => {
        starting = starting.then(startOnSites).catch(err => console.error('[tagalyst] sites', err));
        return starting;
    };
    [api.runtime.onInstalled, api.runtime.onStartup, api.permissions.onAdded, api.permissions.onRemoved]
        .forEach(event => event.addListener(updateSites));

    api.tabs.onRemoved.addListener((tabId: number) => { api.storage.session.remove([`ask:${tabId}`, `jump:${tabId}`]);
        reader.onTabRemoved(tabId);
    });
    api.alarms.onAlarm.addListener(({ name }: any) => { if (name === ChatReader.ALARM) reader.onAlarm(); });

    const handOver = (message: any, source: CommandSource | null, tabId: number): Promise<unknown> | null => {
        if (source?.own === true) {
            if (message.type === 'jump.open') return openChat(message.url, message.target);
            if (message.type === 'ask.open') return openQuestion(message.site, message.text);
            if (message.type === 'read.start') return startReading(message.site);
            if (message.type === 'read.stop') return reader.stop();
            if (message.type === 'read.state') return reader.state();
        } else if (source) {
            if (message.type === 'jump.take') return takeJump(tabId, message.chatId);
            if (message.type === 'ask.get') return pendingQuestion(tabId, source.site);
            if (message.type === 'ask.done') return api.storage.session.remove(`ask:${tabId}`);
            if (message.type === 'read.task') return reader.task(tabId, source.site);
            if (message.type === 'read.alive') return reader.alive(tabId);
            if (message.type === 'read.listed') return reader.listed(tabId, message.chats, message.last === true, source);
            if (message.type === 'read.finished') return reader.finished(tabId, message.result);
            if (message.type === 'read.failed') return reader.failed(tabId, message.chatId);
            if (message.type === 'read.proceed') return reader.proceed(tabId);
        }
        return null;
    };

    api.runtime.onMessage.addListener((message: any, sender: any, respond: (answer: unknown) => void) => {
        if (message?.type === 'tagalyst.health') {
            if (sender.id === api.runtime.id && sender.tab?.id) show(sender.tab.id, Array.isArray(message.warnings) ? message.warnings.map(String) : []);
            return undefined;
        }
        if (/^(jump|ask|read)\./.test(message?.type)) {
            const task = handOver(message, sourceOf(sender), sender.tab?.id);
            if (!task) return undefined;
            task.then(value => respond({ ok: true, value }), err => respond({ ok: false, error: String(err?.message || err) }));
            return true;
        }
        if (!/^(storage|mark|chat|texts|doc)\./.test(message?.type)) return undefined;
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
