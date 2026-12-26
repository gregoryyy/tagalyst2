/// <reference path="../utils.ts" />
/// <reference path="../constants.ts" />
/// <reference path="../../sites/current.ts" />

/**
 * Describes the current page for repairing the extension, without what is written on it:
 * `structure` as an outline, `capture` as a page of the same layout with filler for all text.
 * Neither is sent anywhere.
 */
class PageReport {
    /** Words of user interfaces and markup. Anything else that also appears in the page's text is replaced. */
    private static readonly vocabulary = new Set((
        'a account actions active add ai all answer app archive area article aria assistant attach attachment audio author auto back bar body bottom '
        + 'box branch bubble button c camera cancel canvas center chat chatgpt chats claude close closed code collapse collapsed column compose composer '
        + 'container content context conversation conversations copy create dark data default delete dialog dictate disabled down download edit editor '
        + 'end error expand expanded false feedback file files final first fixed footer form g gem gemini gizmo group header heading help hidden '
        + 'history home horizontal human icon id image images in inline input item items key label last layout left library light link links list '
        + 'listbox loading main markdown math menu message messages mic microphone mode model model-switcher more nav navigation new next none normal '
        + 'off on open option options org p page panel part photo pin plus popover previous primary profile project projects prompt prompts query '
        + 'rail read recent recents regenerate reply response retry right role root row s scroll search section select selected selection selector '
        + 'send settings share sidebar size skip slot source sources star start state status sticky stop stream streaming style submit switcher '
        + 'system tab table tabs target test testid text textarea thinking thread thumbs timeline title to toggle toolbar tool tools tooltip top '
        + 'true turn type unit up upgrade upload user vertical view virtual voice web window work wrapper write x y you'
    ).split(' '));
    private static readonly uuid = /([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/i;
    private static readonly personalName = /mail|name|phone|^data-user$|user-?id|account|avatar|href|src|url|value|content$|label$|title$|country|locale/;
    private static readonly keptAttributes = /^(id|class|style|role|type|dir|lang|hidden|open|disabled|contenteditable|tabindex|colspan|rowspan|start|encoding|width|height|viewbox|aria-.*|data-.*|_ng(content|host)-.*)$/;
    private static readonly labelAttributes = /^(aria-label|aria-description|aria-roledescription|title|alt|placeholder|aria-placeholder|aria-valuetext)$/;
    private static readonly maxCss = 5_000_000;

    private readonly ids = new Map<string, string>();
    private readonly pageWords: Set<string>;

    constructor() {
        const labels = Array.from(document.querySelectorAll('[aria-label], [title], [alt]'))
            .map(el => ['aria-label', 'title', 'alt'].map(name => el.getAttribute(name) || '').join(' '));
        const text = [document.body?.textContent, document.title, ...labels].join(' ').toLowerCase();
        this.pageWords = new Set(text.match(/\p{L}{2,}/gu) || []);
    }

    /** Tags, attributes and scrollers; at most three alike in a row of siblings. */
    structure(): string {
        const lines = [`${sitePage.site.site} ${this.path(location.pathname)}  messages: ${sitePage.messagesVariant || 'unknown'}`];
        const walk = (el: Element, depth: number) => {
            if (this.isSkipped(el) || /^(style|svg)$/i.test(el.tagName)) return;
            lines.push(' '.repeat(depth) + this.describe(el));
            const seen: Record<string, number> = {};
            Array.from(el.children).forEach(child => {
                const kind = this.describe(child);
                seen[kind] = (seen[kind] || 0) + 1;
                if (seen[kind] <= 3) walk(child, depth + 1);
            });
        };
        walk(document.body, 0);
        return lines.join('\n');
    }

    /** A page that can be opened and tested against. */
    capture(): string {
        const doc = document.implementation.createHTMLDocument('');
        const root = this.copy(document.documentElement, doc) as HTMLElement;
        const head = root.querySelector('head') || root.insertBefore(doc.createElement('head'), root.firstChild);
        head.replaceChildren();
        const siteName = sitePage.site.tabLabel || sitePage.site.label;
        const title = doc.createElement('title');
        title.textContent = document.title.split(siteName).map(part => this.filler(part)).join(siteName);
        const style = doc.createElement('style');
        style.textContent = this.css().replace(/<\//g, '<\\/');
        const charset = doc.createElement('meta');
        charset.setAttribute('charset', 'utf-8');
        head.append(charset, title, style);
        const origin = `origin: captured ${new Date().toISOString().slice(0, 7)} | url: https://${location.host}${this.path(location.pathname)} | variant: ${sitePage.messagesVariant || 'unknown'}`;
        return `<!DOCTYPE html>\n<!-- ${origin} -->\n${root.outerHTML}\n`;
    }

    private isSkipped(el: Element) {
        return /^(script|noscript|template|iframe|object|embed|link|meta|base)$/i.test(el.tagName)
            || el.hasAttribute(EXT_ATTR) || el.hasAttribute('data-ext');
    }

    private describe(el: Element) {
        const attributes = Array.from(el.attributes)
            .filter(({ name }) => /^(id|role|href|aria-label|data-.*)$/.test(name))
            .map(({ name, value }) => {
                const shown = this.attribute(name, value)?.replace(/\d+/g, 'N') ?? '';
                return name === 'id' ? `#${shown}` : `[${name}=${shown}]`;
            });
        const { overflowY, flexDirection, position } = getComputedStyle(el);
        const css = [
            /auto|scroll/.test(overflowY) && `scroll:${flexDirection}`,
            /sticky|fixed/.test(position) && position,
        ].filter(Boolean);
        return el.tagName.toLowerCase() + attributes.join('') + (css.length ? ` {${css}}` : '');
    }

    private copy(node: Node, doc: Document): Node | null {
        if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(this.filler(node.nodeValue || ''));
        if (!(node instanceof Element) || this.isSkipped(node)) return null;
        const copy = doc.createElementNS(node.namespaceURI, node.localName);
        Array.from(node.attributes).forEach(({ name, value }) => {
            const safe = this.attribute(name, value);
            if (safe === null) return;
            try { copy.setAttribute(name, safe); } catch { /* names only the parser accepts */ }
        });
        if (/^(img|video|canvas)$/i.test(node.localName)) {
            const { width, height } = node.getBoundingClientRect();
            copy.setAttribute('style', `${copy.getAttribute('style') || ''};width:${Math.round(width)}px;height:${Math.round(height)}px`);
        }
        if (/^(svg|style)$/i.test(node.localName)) return node.localName === 'style' ? null : copy;
        node.childNodes.forEach(child => {
            const part = this.copy(child, doc);
            if (part) copy.appendChild(part);
        });
        return copy;
    }

    /** The value without anything personal, or null to leave the attribute out. */
    private attribute(name: string, value: string): string | null {
        if (name === 'href') return this.link(value);
        if (PageReport.labelAttributes.test(name)) return this.label(value);
        if (!PageReport.keptAttributes.test(name)) return null;
        if (name === 'style') return value.replace(/url\([^)]*\)/gi, 'none');
        if (name === 'class') return value.split(/\s+/).filter(cls => cls && !cls.startsWith('ext-') && !/url\(/.test(cls)).join(' ');
        if (/^(true|false|)$/.test(value)) return value;
        if (/[@\s]|:\/\//.test(value) && !PageReport.uuid.test(value)) return this.filler(value);
        if (PageReport.personalName.test(name)) return this.filler(value);
        return this.identifier(value);
    }

    private filler(text: string) {
        return text.replace(/\p{Lu}/gu, 'X').replace(/\p{L}|\p{M}/gu, char => (char === 'X' ? char : 'x')).replace(/\p{N}/gu, '0')
            .replace(/\p{Extended_Pictographic}/gu, 'x');
    }

    /** Keeps the words that say what a control is. */
    private label(text: string) {
        return text.replace(/\p{L}+/gu, word => (PageReport.vocabulary.has(word.toLowerCase()) ? word : this.filler(word))).replace(/\p{N}/gu, '0');
    }

    /** Keeps markup words, and maps ids so that equal ones stay equal. */
    private identifier(value: string) {
        return value.split(PageReport.uuid).map((part, i) => {
            if (i % 2) return this.fakeId(part.toLowerCase(), n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
            return part.replace(/[\p{L}\p{N}]+/gu, token => {
                const word = token.toLowerCase();
                if (PageReport.vocabulary.has(word)) return token;
                if (/^\p{N}+$/u.test(token)) return token.length > 4 ? this.fakeId(word, n => String(n).padStart(token.length, '0')) : token;
                if (/\p{N}/u.test(token) ? token.length >= 10 : token.length > 24) return this.fakeId(word, n => `id${String(n).padStart(token.length - 2, '0')}`);
                return (word.match(/\p{L}{2,}/gu) || []).some(run => this.pageWords.has(run)) ? this.filler(token) : token;
            });
        }).join('');
    }

    private fakeId(id: string, make: (n: number) => string) {
        if (!this.ids.has(id)) this.ids.set(id, make(this.ids.size + 1));
        return this.ids.get(id)!;
    }

    private link(href: string) {
        let url: URL;
        try { url = new URL(href, location.href); } catch { return '#'; }
        return url.origin === location.origin ? this.path(url.pathname) : 'https://example.invalid/';
    }

    /** Paths contain names of projects, so only known words and ids stay. */
    private path(path: string) {
        return path.split(PageReport.uuid).map((part, i) => {
            if (i % 2) return this.identifier(part);
            // After an id comes the name of what it is, which can be made of known words.
            let named = false;
            return part.replace(/\/|[\p{L}\p{N}]+/gu, token => {
                if (token === '/') { named = false; return token; }
                if (/\p{N}/u.test(token) && token.length >= 10) named = true;
                else if (PageReport.vocabulary.has(token.toLowerCase())) return named ? this.filler(token) : token;
                return /\p{N}/u.test(token) && token.length >= 10 ? this.identifier(token) : this.filler(token);
            });
        }).join('');
    }

    /** The layout rules, as far as the browser lets us read them. */
    private css() {
        let css = '';
        for (const sheet of [...Array.from(document.styleSheets), ...((document as any).adoptedStyleSheets || [])]) {
            let rules: CSSRule[] = [];
            try { rules = Array.from(sheet.cssRules); } catch { continue; }
            for (const rule of rules) {
                if (/^@(import|font-face)/.test(rule.cssText)) continue;
                css += `${rule.cssText.replace(/url\([^)]*\)/gi, 'none')}\n`;
                if (css.length > PageReport.maxCss) return css;
            }
        }
        return css;
    }
} // PageReport

(globalThis as any).PageReport = PageReport;
