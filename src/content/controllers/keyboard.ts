/// <reference path="../../sites/current.ts" />
/// <reference path="../services/config.ts" />
/// <reference path="../services/storage.ts" />
/// <reference path="../dom/thread-dom.ts" />
/// <reference path="../state/focus.ts" />
/// <reference path="../controllers/thread-actions.ts" />
/// <reference path="../controllers/export.ts" />
/// <reference path="../state/message-meta.ts" />
/// <reference path="./top-panel.ts" />

type Shortcut = {
    function: keyof KeyboardController['actionHandlers'];
    description: string;
    key: string;
    modifiers?: string[] | null;
};

type KeyboardDeps = {
    threadDom: ThreadDom;
    focusService: FocusService;
    focusController: FocusController;
    threadActions: ThreadActions;
    exportController: any;
    storageService: StorageService;
    messageMetaRegistry: MessageMetaRegistry;
    topPanelController: TopPanelController;
    requestRender: () => void;
    /** Also reaches messages the site has unloaded. */
    scrollToMessage: (adapter: MessageAdapter) => void;
};

class KeyboardController {
    private container: HTMLElement | null = null;
    private shortcuts: Shortcut[] | null = null;
    private loading = false;

    constructor(private readonly deps: KeyboardDeps) { }

    attach(container: HTMLElement) {
        this.container = container;
        this.ensureKeymap();
        document.removeEventListener('keydown', this.onKeyDown, true);
        document.addEventListener('keydown', this.onKeyDown, true);
    }

    detach() {
        document.removeEventListener('keydown', this.onKeyDown, true);
        this.container = null;
    }

    private onKeyDown = (evt: KeyboardEvent) => {
        const container = this.container;
        if (!container) return;
        if (this.shouldIgnore(evt)) return;
        if (!this.shortcuts) return;
        const match = this.shortcuts.find(sc => this.matches(sc, evt));
        const handler = match && this.actionHandlers[match.function];
        if (!handler) return;
        evt.preventDefault();
        handler(container);
    };

    private shouldIgnore(evt: KeyboardEvent) {
        const target = Utils.eventOrigin(evt) as HTMLElement | null;
        if (!target) return false;
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return true;
        // Widgets of the site that use the arrow keys themselves.
        return !!target.closest('[role="menu"], [role="listbox"], [role="dialog"], [role="tablist"], [role="slider"], [role="radiogroup"]');
    }

    private scrollTo(target: HTMLElement | null | undefined) {
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    private step(container: HTMLElement, delta: number) {
        const nodes = this.deps.threadDom.getNavigationNodes(container);
        if (!nodes.length) return;
        this.scrollTo(nodes[Math.max(0, Math.min(this.findNearestIndex(nodes) + delta, nodes.length - 1))]);
    }

    private stepMarked(container: HTMLElement, delta: number) {
        const matches = this.deps.focusController.getMatches();
        if (!matches.length) return this.step(container, delta);
        const target = matches[this.deps.focusService.adjustNav(delta, matches.length)];
        if (target) this.deps.scrollToMessage(target);
    }

    private jump(container: HTMLElement, end: 'first' | 'last') {
        const nodes = this.deps.threadDom.getNavigationNodes(container);
        this.scrollTo(end === 'first' ? nodes[0] : nodes[nodes.length - 1]);
    }

    private collapseCurrent(container: HTMLElement, collapsed: boolean) {
        const current = this.getCurrentMessage(container);
        if (current) this.deps.threadActions.collapse(current, collapsed);
    }

    private focusSearchInput() {
        const panel = this.deps.topPanelController.getElement() || this.deps.topPanelController.ensurePanels();
        const input = panel ? panel.querySelector('.ext-search-input') as HTMLInputElement | null : null;
        if (input) {
            input.focus();
            input.select();
        }
    }

    private toggleStarOnCurrent(container: HTMLElement) {
        const el = this.getCurrentMessage(container);
        if (!el) return;
        const registry = this.deps.messageMetaRegistry;
        const meta = registry.get(el);
        const key = meta?.key;
        if (!key) return;
        const before = meta?.value || {};
        const value = { ...before, starred: !before.starred };
        const adapter = registry.resolveAdapter(el);
        // Shown at once; taken back if it could not be saved.
        this.deps.storageService.writeMessage(sitePage.threadKey(), adapter, value, before)
            .catch(() => { registry.update(el, { value: before }); this.deps.requestRender(); });
        registry.update(el, { value });
        this.deps.focusController.refreshButtons();
        this.deps.requestRender();
    }

    private findNearestIndex(nodes: HTMLElement[]) {
        const midpoint = window.scrollY + window.innerHeight / 2;
        let bestIdx = 0;
        let bestDist = Number.POSITIVE_INFINITY;
        nodes.forEach((el, idx) => {
            const rect = el.getBoundingClientRect();
            const top = rect.top + window.scrollY;
            const dist = Math.abs(top - midpoint);
            if (dist < bestDist) {
                bestDist = dist;
                bestIdx = idx;
            }
        });
        return bestIdx;
    }

    private getCurrentMessage(container: HTMLElement) {
        const nodes = this.deps.threadDom.getNavigationNodes(container);
        if (!nodes.length) return null;
        return nodes[this.findNearestIndex(nodes)] || null;
    }

    /**
     * Requires exactly the listed modifiers, so that Cmd+C and the like stay with the browser.
     * Shift is ignored for symbols such as "*", which need it on many layouts.
     */
    private matches(shortcut: Shortcut, evt: KeyboardEvent) {
        const listed = shortcut.modifiers || [];
        const mods = (Array.isArray(listed) ? listed : String(listed).split(','))
            .map(mod => mod.trim().toLowerCase())
            .filter(Boolean);
        if (evt.ctrlKey !== mods.includes('ctrl')) return false;
        if (evt.altKey !== mods.includes('alt')) return false;
        if (evt.metaKey !== mods.includes('meta')) return false;
        const isLetter = /^[a-z]$/i.test(shortcut.key);
        const isSymbol = shortcut.key.length === 1 && !isLetter;
        if (!isSymbol && evt.shiftKey !== mods.includes('shift')) return false;
        if (evt.key === shortcut.key) return true;
        // With Alt, macOS reports the composed character ("ç") instead of the letter.
        return isLetter && evt.altKey && evt.code === `Key${shortcut.key.toUpperCase()}`;
    }

    private async ensureKeymap() {
        if (this.shortcuts || this.loading) return;
        this.loading = true;
        try {
            this.shortcuts = await this.loadKeymap();
        } catch {
            this.shortcuts = null;
        } finally {
            this.loading = false;
        }
    }

    private async loadKeymap(): Promise<Shortcut[]> {
        try {
            const url = chrome.runtime.getURL('content/keymap.yaml');
            const res = await fetch(url);
            if (!res.ok) throw new Error('fetch failed');
            const text = await res.text();
            const parsed = this.parseYaml(text);
            return parsed.length ? parsed : this.defaultShortcuts();
        } catch {
            return this.defaultShortcuts();
        }
    }

    private parseYaml(text: string): Shortcut[] {
        const lines = text.split(/\r?\n/);
        const shortcuts: Shortcut[] = [];
        let current: any = null;
        for (const raw of lines) {
            const line = raw.trim();
            if (!line || line.startsWith('#')) continue;
            if (line.startsWith('- ')) {
                if (current) shortcuts.push(current);
                current = {};
                const rest = line.slice(2).trim();
                if (rest) {
                    const [k, v] = rest.split(':').map(s => s.trim());
                    if (k && v) current[k] = this.cleanValue(v);
                }
            } else if (current) {
                const [k, v] = line.split(':').map(s => s.trim());
                if (!k) continue;
                if (v && v.startsWith('[') && v.endsWith(']')) {
                    const inner = v.slice(1, -1).trim();
                    current[k] = inner ? inner.split(',').map(s => s.trim()) : [];
                } else {
                    current[k] = this.cleanValue(v);
                }
            }
        }
        if (current) shortcuts.push(current);
        return shortcuts as Shortcut[];
    }

    private cleanValue(v?: string | null) {
        if (!v) return '';
        return v.replace(/^['"]|['"]$/g, '');
    }

    private defaultShortcuts(): Shortcut[] {
        return [
            { function: 'prevMessage', description: 'prev message', key: 'ArrowUp' },
            { function: 'nextMessage', description: 'next message', key: 'ArrowDown' },
            { function: 'prevMarked', description: 'prev marked', key: 'ArrowUp', modifiers: ['Ctrl', 'Alt'] },
            { function: 'nextMarked', description: 'next marked', key: 'ArrowDown', modifiers: ['Ctrl', 'Alt'] },
            { function: 'firstMessage', description: 'first message', key: 'ArrowUp', modifiers: ['Ctrl', 'Alt', 'Meta'] },
            { function: 'lastMessage', description: 'last message', key: 'ArrowDown', modifiers: ['Ctrl', 'Alt', 'Meta'] },
            { function: 'expandCurrent', description: 'expand', key: 'ArrowLeft' },
            { function: 'collapseCurrent', description: 'collapse', key: 'ArrowRight' },
            { function: 'expandUnmarked', description: 'expand others', key: 'ArrowLeft', modifiers: ['Ctrl', 'Alt'] },
            { function: 'collapseUnmarked', description: 'collapse others', key: 'ArrowRight', modifiers: ['Ctrl', 'Alt'] },
            { function: 'expandAll', description: 'expand all', key: 'ArrowLeft', modifiers: ['Ctrl', 'Alt', 'Meta'] },
            { function: 'collapseAll', description: 'collapse all', key: 'ArrowRight', modifiers: ['Ctrl', 'Alt', 'Meta'] },
            { function: 'copyMarked', description: 'copy marked', key: 'c', modifiers: ['Ctrl', 'Alt'] },
            { function: 'copyAll', description: 'copy all', key: 'c', modifiers: ['Ctrl', 'Alt', 'Meta'] },
            { function: 'focusSearch', description: 'focus search', key: 's', modifiers: ['Ctrl', 'Alt'] },
            { function: 'toggleStar', description: 'toggle star', key: '*', modifiers: ['Ctrl', 'Alt'] },
        ];
    }

    private actionHandlers: Record<string, (container: HTMLElement) => void> = {
        prevMessage: container => this.step(container, -1),
        nextMessage: container => this.step(container, 1),
        prevMarked: container => this.stepMarked(container, -1),
        nextMarked: container => this.stepMarked(container, 1),
        firstMessage: container => this.jump(container, 'first'),
        lastMessage: container => this.jump(container, 'last'),
        collapseCurrent: container => this.collapseCurrent(container, true),
        expandCurrent: container => this.collapseCurrent(container, false),
        collapseUnmarked: container => this.deps.threadActions.collapseByFocus(container, 'out', true),
        expandUnmarked: container => this.deps.threadActions.collapseByFocus(container, 'out', false),
        collapseAll: container => this.deps.threadActions.toggleAll(container, true),
        expandAll: container => this.deps.threadActions.toggleAll(container, false),
        copyMarked: container => this.deps.exportController.copyThread(container, true),
        copyAll: container => this.deps.exportController.copyThread(container, false),
        focusSearch: () => this.focusSearchInput(),
        toggleStar: container => this.toggleStarOnCurrent(container),
    };
}

// Expose for tests
(globalThis as any).KeyboardController = KeyboardController;
