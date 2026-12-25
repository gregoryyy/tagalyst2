/// <reference path="../../sites/current.ts" />
/// <reference path="./page-report.ts" />

type PageProblem = { part: keyof PageHealth; text: string; warn: boolean };

/**
 * Says in words what the extension can't read on this page, shows it on the extension's icon,
 * and answers the popup.
 */
class PageHealthService {
    private reported = '[]';
    private since = performance.now();

    /** `isMounted`: whether the extension is working on a chat's messages right now. */
    constructor(private readonly isMounted: () => boolean) { }

    listen() {
        try {
            chrome.runtime?.onMessage?.addListener((message, _sender, respond) => {
                if (message?.type === 'tagalyst.status') respond(this.status());
                else if (message?.type === 'tagalyst.structure') respond(new PageReport().structure());
                else if (message?.type === 'tagalyst.capture') respond(new PageReport().capture());
            });
        } catch (err) {
            console.error('[tagalyst] popup connection failed', err);
        }
    }

    /** Call on every change of route. */
    restart() {
        this.since = performance.now();
        this.reported = '';
    }

    /** Call regularly. Tells the icon when the warnings have changed. */
    check() {
        const warnings = JSON.stringify(this.problems().filter(({ warn }) => warn).map(({ text }) => text));
        if (warnings === this.reported) return;
        this.reported = warnings;
        try {
            chrome.runtime?.sendMessage?.({ type: 'tagalyst.health', warnings: JSON.parse(warnings) })?.catch?.(() => undefined);
        } catch { /* the extension was reloaded; this page keeps the old script until it is, too */ }
    }

    status() {
        return { label: sitePage.site.label, kind: sitePage.kind(), waiting: this.health().messages === 'waiting', problems: this.problems() };
    }

    private health() {
        return sitePage.health(this.isMounted(), performance.now() - this.since);
    }

    private problems(): PageProblem[] {
        const { label } = sitePage.site;
        const health = this.health();
        const problems: PageProblem[] = [];
        if (health.messages === 'unknown') {
            problems.push({ part: 'messages', warn: true, text: `${label} seems to have changed its page: no messages were recognised. Everything on the page is off. Your saved marks are safe.` });
        }
        if (health.messageIds === 'reduced') {
            problems.push({ part: 'messageIds', warn: true, text: `${label} gives most messages no lasting id. New marks can get lost when a message changes.` });
        }
        if (health.messageBody === 'reduced') {
            problems.push({ part: 'messageBody', warn: false, text: 'The text of answers was not recognised exactly. Markdown copies can contain labels of buttons.' });
        }
        if (health.chatList === 'reduced') {
            problems.push({ part: 'chatList', warn: false, text: `${label}'s chat list has no links. Labels go by title: open a chat once to see its label. Chats with the same title get none.` });
        }
        return problems;
    }
} // PageHealthService

(globalThis as any).PageHealthService = PageHealthService;
