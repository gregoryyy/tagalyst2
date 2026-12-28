/// <reference path="../content/utils.ts" />
/// <reference path="../content/constants.ts" />
/// <reference path="./hosts.ts" />

type MessagePlace = { at: number; of: number };

/** How a site marks up its messages. Selectors and small functions only: no state, no page changes. */
type MessagesVariant = {
    name: string;
    /** Matches exactly the message elements. */
    select: string;
    role(el: Element): string | null;
    /** An id that is the same for the message on every visit, or null. Never made up. */
    id(el: Element): string | null;
    /** The text of a message without the site's buttons. */
    body: string;
    /** What a message has besides its body is about the message and not its text. */
    bodyOnly?: boolean;
    /** Parts inside the body that are not text of the message, such as labels for screen readers. */
    skip?: string;
    /** Which message of how many it is, from 1, if the page says so. */
    place?(el: Element): MessagePlace | null;
    /** Distant messages leave the page, so the place among siblings means nothing. */
    unloads?: boolean;
};

type ChatRow = { el: HTMLElement; chatId: string };
/** `rows: null`: the list is there but does not say which chat a row is. */
type ChatList = { root: Element; rows: ChatRow[] | null };
type ChatListVariant = { name: string; find(): ChatList | null };
type HeaderVariant = { name: string; find(page: PageModel): HTMLElement | null };

/** Everything the extension knows about one site's page. See doc/SITES.md. */
type SiteDefinition = SiteInfo & {
    site: string;
    projectId(path: string): string | null;
    isProjectPage(path: string): boolean;
    /** Each list: the first variant that fits the page is used. */
    messages: MessagesVariant[];
    header: HeaderVariant[];
    chatList: ChatListVariant[];
    /** The list of chats on a project's page. */
    projectChats(): ChatList | null;
    /** The part of the page with the open chat, if that is not simply <main>. */
    main?: string;
    /** The site's name in the title of the browser tab, if it is another than `label`. */
    tabLabel?: string;
    chatRow(chatId: string): HTMLElement | null;
    projectRow(projectId: string | null): HTMLElement | null;
    /** Between project and chat in a row's title. */
    titleSeparator?: string;
    /** Scrollers that only keep the messages near the viewport. */
    unloadingScroller: string;
    /** Id of the chat a message is in, if the page says so. */
    chatOf?(message: Element): string | null;
    /** Whether messages below are not loaded; null if the page doesn't say. */
    moreBelow?(scroller: Element): boolean | null;
    pageHeader: string;
    /** What comes before the free room in a page header that has none inside for our title bar. */
    headerTitle?: string;
    /** Buttons at the top right that our panels must not cover. */
    headerActions: string;
    composer: string;
    /** Elements in which line breaks and spaces are part of the text. */
    preformatted: string;
    isAttachment(node: Element): boolean;
};

type PageKind = 'chat' | 'project' | 'other';
type HealthState = 'none' | 'waiting' | 'ok' | 'reduced' | 'unknown';
type PageHealth = Record<'messages' | 'messageIds' | 'messageBody' | 'chatList', HealthState>;

const siteDefinitions: SiteDefinition[] = [];

/**
 * The page of an AI site as the rest of the extension sees it. Nothing outside src/sites
 * knows a site's name, addresses or selectors.
 */
class PageModel {
    /** Kept while it finds something, so that the choice doesn't flip while a page changes. */
    private active: MessagesVariant | null = null;
    /** Chats that were open in this tab. */
    private readonly opened = new Set<string>();
    private static readonly loadLimitMs = 10000;

    constructor(readonly site: SiteDefinition) { }

    static forHost(host: string): PageModel | null {
        const site = siteDefinitions.find(({ hosts }) => hosts.includes(host));
        return site ? new PageModel(site) : null;
    }

    /** Chooses variants anew; call when the page has been replaced. */
    reset() {
        this.active = null;
    }

    // Address

    kind(): PageKind {
        if (this.chatId()) return 'chat';
        return this.site.isProjectPage(location.pathname) ? 'project' : 'other';
    }

    chatId(): string | null {
        return this.site.chatId(location.pathname || '');
    }

    /** Key of the chat's record in storage. A chat keeps it when it moves between projects. */
    threadKey(chatId = this.chatId() || ''): string {
        return `chat:${this.site.site}:${chatId}`;
    }

    projectId(): string | null {
        return this.site.projectId(location.pathname || '');
    }

    /** The part of the page with the messages, without lists and menus around it. */
    contentRoot(): HTMLElement {
        return this.chatArea() || document.body;
    }

    /** Whether it is laid out. A site can keep other chats in the page, hidden, and before the open one. */
    static isShown(el: Element): boolean {
        const check = (el as any).checkVisibility;
        if (check) return check.call(el) || getComputedStyle(el).display === 'contents';
        for (let at: Element | null = el; at; at = at.parentElement) if (getComputedStyle(at).display === 'none') return false;
        return true;
    }

    /** The first match that is laid out, or else the first. */
    private static shown(selector: string, accept: (el: HTMLElement) => boolean = () => true): HTMLElement | null {
        const all = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(accept);
        return all.find(el => PageModel.isShown(el)) || all[0] || null;
    }

    // Messages

    /** The variant in use for messages, or null while none fits. */
    get messagesVariant() {
        return this.active?.name || null;
    }

    /** The first one, without looking at the others: for what is asked all the time. */
    firstMessage(root: ParentNode): HTMLElement | null {
        if (this.active) {
            const first = root.querySelector<HTMLElement>(this.active.select);
            if (first && PageModel.isShown(first) && !this.isOfPreviousChat(first)) return first;
            for (const el of Array.from(root.querySelectorAll<HTMLElement>(this.active.select))) {
                if (PageModel.isShown(el) && !this.isOfPreviousChat(el)) return el;
            }
        }
        return this.findMessages(root)[0] || null;
    }

    /** Messages in document order, without those of a previous chat that the site keeps hidden. */
    findMessages(root: ParentNode): HTMLElement[] {
        const find = (variant: MessagesVariant) => Array.from(root.querySelectorAll<HTMLElement>(variant.select))
            .filter(el => PageModel.isShown(el) && !this.isOfPreviousChat(el));
        const current = this.active ? find(this.active) : [];
        if (current.length) return current;
        for (const variant of this.site.messages) {
            const found = find(variant);
            if (!found.length || !PageModel.fits(variant, found)) continue;
            this.active = variant;
            return found;
        }
        return [];
    }

    /**
     * The address changes before the messages do. Only chats that were open before count as others:
     * a new chat may get its id in the address and in the page at different times.
     */
    private isOfPreviousChat(el: Element) {
        const current = this.chatId();
        if (current) this.opened.add(current);
        const owner = this.site.chatOf?.(el);
        return !!owner && !!current && owner !== current && this.opened.has(owner);
    }

    /** Whether the site says that it has more messages below what is loaded; null if it doesn't say. */
    hasMoreBelow(scroller: Element): boolean | null {
        return this.site.moreBelow?.(scroller) ?? null;
    }

    /** Whether what a variant found can be the messages of a chat. Better none than wrong ones. */
    private static fits(variant: MessagesVariant, found: HTMLElement[]) {
        if (!found.some(el => ['user', 'assistant'].includes(variant.role(el) || ''))) return false;
        if (!found.some(el => el.textContent?.trim())) return false;
        if (found.some(el => el.parentElement?.closest(variant.select))) return false;
        const ids = found.map(el => variant.id(el)).filter(Boolean);
        // The same id again and again is the id of something else. A single repetition is tolerated.
        return ids.length < 2 || new Set(ids).size > ids.length / 2;
    }

    private get variants() {
        return this.active ? [this.active, ...this.site.messages.filter(v => v !== this.active)] : this.site.messages;
    }

    closestMessage(node: Node | null): HTMLElement | null {
        const el = node instanceof Element ? node : node?.parentElement;
        for (const { select } of this.variants) {
            const message = el?.closest<HTMLElement>(select);
            if (message) return message;
        }
        return null;
    }

    isMessage(el: Element) {
        return this.variants.some(({ select }) => el.matches(select));
    }

    messageRole(el: Element): string {
        for (const variant of this.variants) {
            const role = variant.role(el);
            if (role) return role;
        }
        return 'unknown';
    }

    messageId(el: Element | null): string | null {
        if (!el?.getAttribute) return null;
        for (const variant of this.variants) {
            const id = variant.id(el);
            if (id) return id;
        }
        return null;
    }

    /** The site's id, or else a hash that lasts as long as the text does. */
    messageKey(el: HTMLElement): string {
        const id = this.messageId(el);
        if (id) return id;
        const text = Utils.normalizeText(el.innerText).slice(0, 4000); // perf cap
        const place = this.variantOf(el)?.unloads
            ? this.messageRole(el)
            : Array.prototype.indexOf.call(el.parentElement?.children || [], el);
        return Utils.hashString(`${text}|${place}`);
    }

    /** Whether `key` is the site's own id. An unloaded message only has the key left. */
    hasLastingId(el: Element, key: string) {
        return el.isConnected ? this.messageId(el) === key : !/^[0-9a-f]{8}$/.test(key);
    }

    /** Text parts of a message (or a copy of one), outermost only. Empty if none is recognised. */
    messageBodies(el: HTMLElement): HTMLElement[] {
        for (const { body } of this.variants) {
            const found = Array.from(el.querySelectorAll<HTMLElement>(body))
                .filter(block => !block.parentElement?.closest(body));
            if (found.length) return found;
        }
        return [];
    }

    /** The elements with a message's text, or the message itself if they are not to be told apart. */
    textRoots(el: HTMLElement): HTMLElement[] {
        const bodies = this.variantOf(el)?.bodyOnly ? this.messageBodies(el) : [];
        return bodies.length ? bodies : [el];
    }

    /** Whether it is inside a message without being part of its text. */
    isSkipped(el: Element) {
        return this.variants.some(({ skip }) => !!skip && el.matches(skip));
    }

    messagePlace(el: Element): MessagePlace | null {
        return this.variantOf(el)?.place?.(el) || null;
    }

    private variantOf(el: Element) {
        return this.variants.find(({ select }) => el.matches(select));
    }

    isPreformatted(el: Element) {
        return !!el.matches?.(this.site.preformatted) && !el.querySelector('p, pre, ul, ol, table');
    }

    isAttachment(node: Element) {
        return this.site.isAttachment(node);
    }

    /** Messages far from the view are taken out of the page, so there are never many. */
    get removesMessages() {
        return !!this.active?.unloads;
    }

    /** Only a part of the chat may be in the page: messages are removed, or older ones not loaded yet. */
    unloadsMessages(scroller: Element) {
        return scroller.matches(this.site.unloadingScroller);
    }

    // Around the messages

    /** Where the title bar goes: right after this element. */
    headerAnchor(): HTMLElement | null {
        for (const variant of this.site.header) {
            const found = variant.find(this);
            if (found) return found;
        }
        return null;
    }

    /** What the messages are painted on. */
    chatArea(): HTMLElement | null {
        return PageModel.shown(this.site.main || 'main');
    }

    pageHeader(): HTMLElement | null {
        return PageModel.shown(this.site.pageHeader, el => !this.closestMessage(el));
    }

    /** Free room in the page header beside the site's own title, for a bar that floats there. */
    headerRoom(): { left: number; right: number; middle: number } | null {
        const title = this.site.headerTitle ? PageModel.shown(this.site.headerTitle) : null;
        const header = title?.closest<HTMLElement>(this.site.pageHeader);
        if (!title || !header || !PageModel.isShown(title)) return null;
        const before = Array.from(header.querySelectorAll(this.site.headerTitle!)).filter(el => PageModel.isShown(el));
        const box = header.getBoundingClientRect();
        const actions = PageModel.shown(this.site.headerActions, el => header.contains(el));
        return {
            left: Math.max(...before.map(el => el.getBoundingClientRect().right)) + 12,
            right: (actions?.getBoundingClientRect().left ?? box.right) - 12,
            middle: box.top + box.height / 2,
        };
    }

    hasHeaderActions() {
        return !!document.querySelector(this.site.headerActions);
    }

    composer(): HTMLElement | null {
        const input = PageModel.shown(this.site.composer);
        return input?.closest('form, fieldset') || input;
    }

    /** Where the user types. The page may have others, hidden or for the time until it has started. */
    messageField(): HTMLElement | null {
        const find = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector))
            .filter(el => (el.isContentEditable || el instanceof HTMLTextAreaElement) && el.getClientRects().length);
        let fields = find(this.site.composer);
        // Where a new chat starts the page can be built differently. An only text box must be the one.
        if (!fields.length && this.kind() !== 'chat') {
            const others = find('[contenteditable="true"][role="textbox"]').filter(el => !Utils.isExtensionNode(el));
            if (others.length === 1) fields = others;
        }
        return fields.find(el => el.isContentEditable) || fields[0] || null;
    }

    chatList(): ChatList | null {
        for (const variant of this.site.chatList) {
            const found = variant.find();
            if (found) return found;
        }
        return null;
    }

    projectChats() {
        return this.site.projectChats();
    }

    /** Titles as the chat list shows them. */
    listedTitles(chatId: string): { chat: string | null; project: string | null } {
        const read = (el: HTMLElement | null) => {
            if (!el) return null;
            const clone = el.cloneNode(true) as HTMLElement;
            clone.querySelectorAll('[data-ext]').forEach(badge => badge.remove());
            return clone.textContent?.trim() || null;
        };
        const projectId = this.site.projectId(location.pathname || '');
        let chat = chatId ? read(this.site.chatRow(chatId)) : null;
        let project: string | null = null;
        if (!projectId) return { chat, project };
        const { titleSeparator } = this.site;
        if (chat && titleSeparator && chat.includes(titleSeparator)) {
            const parts = chat.split(titleSeparator).map(part => part.trim()).filter(Boolean);
            if (parts.length >= 2) {
                project = parts[0];
                chat = parts.slice(1).join(` ${titleSeparator} `);
            }
        }
        return { chat, project: project || read(this.site.projectRow(projectId)) };
    }

    /** All chats the page links to, whichever list they are in. */
    listedChats(): Array<{ el: HTMLElement; chatId: string; path: string; title: string }> {
        const found = new Map<string, { el: HTMLElement; chatId: string; path: string; title: string }>();
        document.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(el => {
            const url = new URL(el.href, location.href);
            const chatId = url.host === location.host && this.site.chatId(url.pathname);
            if (!chatId || found.has(chatId) || Utils.isExtensionNode(el)) return;
            const clone = el.cloneNode(true) as HTMLElement;
            clone.querySelectorAll('[data-ext]').forEach(badge => badge.remove());
            const text = clone.textContent?.replace(/\s+/g, ' ').trim() || '';
            const { titleSeparator } = this.site;
            const at = titleSeparator ? text.indexOf(titleSeparator) : -1;
            found.set(chatId, { el, chatId, path: url.pathname, title: at > 0 ? text.slice(at + titleSeparator!.length).trim() : text });
        });
        return Array.from(found.values());
    }

    /** The title of the browser tab without the site's name. */
    tabTitle(): string | null {
        const label = this.site.tabLabel || this.site.label;
        let title = document.title.trim();
        for (const dash of [' - ', ' – ', ' | ']) {
            if (title.startsWith(label + dash)) title = title.slice(label.length + dash.length).trim();
            if (title.endsWith(dash + label)) title = title.slice(0, -label.length - dash.length).trim();
        }
        return title && title !== label ? title : null;
    }

    // Health

    /** `mounted`: messages were found. `waitedMs`: since the chat was opened. */
    health(mounted: boolean, waitedMs: number): PageHealth {
        const health: PageHealth = { messages: 'none', messageIds: 'none', messageBody: 'none', chatList: 'none' };
        const list = this.chatList();
        if (list) health.chatList = list.rows ? 'ok' : 'reduced';
        if (this.kind() !== 'chat') return health;
        if (!mounted) {
            const loaded = !!this.composer() || (this.contentRoot().textContent?.trim().length || 0) > 200;
            health.messages = waitedMs > PageModel.loadLimitMs && loaded ? 'unknown' : 'waiting';
            return health;
        }
        health.messages = 'ok';
        const messages = this.findMessages(document);
        const withId = messages.filter(el => this.messageId(el)).length;
        health.messageIds = withId * 2 >= messages.length ? 'ok' : 'reduced';
        const answers = messages.filter(el => this.messageRole(el) === 'assistant' && el.textContent?.trim()).slice(0, 5);
        health.messageBody = !answers.length || answers.some(el => this.messageBodies(el).length) ? 'ok' : 'reduced';
        return health;
    }
} // PageModel

(globalThis as any).siteDefinitions = siteDefinitions;
(globalThis as any).PageModel = PageModel;
