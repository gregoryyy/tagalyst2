/// <reference path="./shadow-host.ts" />
/// <reference path="./thread-index.ts" />
/// <reference path="../dom/thread-dom.ts" />
/// <reference path="../../sites/current.ts" />

/** Tells the stylesheet whether the page is dark, by its color and not by the site's class names. */
class ThemeService {
    private readonly attribute = 'data-ext-theme';

    constructor(private readonly chatArea: () => Element | null) { }

    start() {
        this.update();
        const later = Utils.debounce(() => this.update(), 100);
        const observer = new MutationObserver(later);
        [document.documentElement, document.body].forEach(el => observer.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] }));
        window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', later);
    }

    update() {
        const theme = this.isDark() ? 'dark' : 'light';
        if (document.documentElement.getAttribute(this.attribute) !== theme) document.documentElement.setAttribute(this.attribute, theme);
    }

    private isDark(): boolean {
        for (const el of [this.chatArea(), document.body, document.documentElement]) {
            const [r, g, b, a = 1] = (el ? getComputedStyle(el).backgroundColor.match(/^rgba?\((.*)\)/)?.[1].split(/[ ,/]+/).map(Number) : null) || [0, 0, 0, 0];
            if (a > 0.5) return 0.299 * r + 0.587 * g + 0.114 * b < 128;
        }
        // Without a background the browser paints its own, by the scheme the page has asked for.
        const scheme = getComputedStyle(document.documentElement).colorScheme || '';
        return /dark/.test(scheme) && (!/light/.test(scheme) || !!window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    }
} // ThemeService

/**
 * Keeps messages from running under the panels at the right: where the window is too narrow for
 * both, the chat gets a margin.
 */
class PanelRoom {
    private static readonly gap = 12;
    private static readonly minWidth = 340;
    private observer: ResizeObserver | null = null;
    private container: HTMLElement | null = null;
    private target: HTMLElement | null = null;
    private width = 0;
    /** From the left edge: the overview and some space. */
    private static readonly ruler = 38;

    watch(container: HTMLElement) {
        this.reset();
        this.container = container;
        this.target = ScrollSpace.findScroller(container) || container;
        if (typeof ResizeObserver === 'undefined') return;
        this.observer = new ResizeObserver(() => {
            // The margin itself does not change the outer width.
            if (this.target && this.target.offsetWidth !== this.width) this.update();
        });
        this.observer.observe(this.target, { box: 'border-box' });
    }

    reset() {
        this.observer?.disconnect();
        this.observer = null;
        this.target?.classList.remove('ext-panel-room');
        this.target?.style.removeProperty('--ext-panel-room');
        this.target?.classList.remove('ext-ruler-room');
        this.target?.style.removeProperty('--ext-ruler-room');
        this.target = this.container = null;
        this.width = 0;
    }

    /** Call when panels have come or gone. */
    update() {
        const { target, container } = this;
        if (!target || !container) return;
        this.width = target.offsetWidth;
        const scrollTop = target.scrollTop;
        target.classList.remove('ext-panel-room', 'ext-ruler-room');
        const room = this.measure(target, container);
        if (room) {
            target.style.setProperty('--ext-panel-room', `${room}px`);
            target.classList.add('ext-panel-room');
        } else {
            target.style.removeProperty('--ext-panel-room');
        }
        this.makeRoomForRuler(target, container);
        if (target.scrollTop !== scrollTop) target.scrollTop = scrollTop;
    }

    /** The overview is at the left edge, where the text starts if the window is narrow. */
    private makeRoomForRuler(target: HTMLElement, container: HTMLElement) {
        target.style.removeProperty('--ext-ruler-room');
        if (!shadowHostService.getById('ext-overview-ruler')) return;
        const messages = ThreadDom.defaultEnumerateMessages(container).slice(-12);
        if (!messages.length) return;
        const wanted = container.getBoundingClientRect().left + PanelRoom.ruler;
        let padding = parseFloat(getComputedStyle(target).paddingLeft) || 0;
        // A centered column moves by less than the room given.
        for (let i = 0; i < 3; i++) {
            const missing = wanted - Math.min(...messages.map(el => el.getBoundingClientRect().left));
            if (missing <= 0) return;
            padding = Math.ceil(padding + missing);
            target.style.setProperty('--ext-ruler-room', `${padding}px`);
            target.classList.add('ext-ruler-room');
        }
    }

    private measure(target: HTMLElement, container: HTMLElement): number {
        const panels = ['ext-top-panels', 'ext-page-controls']
            .map(id => shadowHostService.getById(id)?.getBoundingClientRect()).filter(box => box?.width).map(box => box!.left);
        const rights = ThreadDom.defaultEnumerateMessages(container).slice(-12)
            .map(el => Math.max(...[sitePage.messageBodies(el)[0], el.querySelector('.ext-toolbar-row')].map(part => part?.getBoundingClientRect().right || 0)));
        if (!panels.length || !rights.length) return 0;
        const limit = Math.min(...panels) - PanelRoom.gap;
        const overlap = Math.max(...rights) - limit;
        const strip = target.getBoundingClientRect().right - limit;
        if (overlap <= 0 || target.clientWidth - strip < PanelRoom.minWidth) return 0;
        // A centered column moves by half of the margin.
        return Math.ceil(Math.min(2 * overlap, strip));
    }
} // PanelRoom

Object.assign(globalThis as any, { ThemeService, PanelRoom });
