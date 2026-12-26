/// <reference path="./shared/config.ts" />
/// <reference path="./shared/storage.ts" />
/// <reference path="./shared/records.ts" />
/// <reference path="./shared/snippets.ts" />
/// <reference path="./worker/text-store.ts" />
/// <reference path="./sites/hosts.ts" />

/**
 * Reads the persisted feature config, merging in defaults for missing fields.
 */
function getConfig(): Promise<TagalystConfig> {
    return tagalystStorage.read([TAGALYST_CONFIG_STORAGE_KEY]).then(async data => {
        const stored = data?.[TAGALYST_CONFIG_STORAGE_KEY] as Partial<TagalystConfig> | undefined;
        const merged = { ...TAGALYST_DEFAULT_CONFIG, ...(stored || {}) };
        const changed = !stored || Object.keys(TAGALYST_DEFAULT_CONFIG).some(key => (stored as any)[key] !== (merged as any)[key]);
        if (changed) {
            await tagalystStorage.write({ [TAGALYST_CONFIG_STORAGE_KEY]: merged });
        }
        return merged;
    });
}

/**
 * Persists config overrides for the Search/Tag panels.
 */
function saveConfig(partial: Partial<TagalystConfig>): Promise<void> {
    return getConfig().then(current => {
        const merged = { ...current, ...(partial || {}) };
        return tagalystStorage.write({ [TAGALYST_CONFIG_STORAGE_KEY]: merged });
    });
}

/**
 * Calculates an approximate storage footprint for all extension keys.
 */
function getStorageUsage(): Promise<number> {
    return tagalystStorage.readAll().then(data => {
        let bytes = 0;
        for (const key in data) {
            if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
            const val = data[key];
            const serialized = typeof val === 'string' ? val : JSON.stringify(val);
            bytes += key.length + (serialized ? serialized.length : 0);
        }
        return bytes;
    });
}

/** Chats and texts are changed by the service worker only. */
async function sendToStore(command: { type: string } & Record<string, unknown>): Promise<any> {
    const answer: any = await chrome.runtime!.sendMessage!(command);
    if (!answer?.ok) throw new Error(answer?.error || 'The extension did not answer');
    return answer.value;
}

/** What Export writes: the current records, and on request the texts of the chats. */
async function buildExport(withTexts: boolean, texts: TextStore): Promise<Blob> {
    const data = await tagalystStorage.readAll();
    Object.keys(data).filter(key => Records.isOld(key) || key === Records.ID_KEY).forEach(key => delete data[key]);
    if (!withTexts) return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    // Written in parts: one string for all texts could exceed what the browser allows.
    const parts: string[] = [JSON.stringify(data, null, 2).replace(/\n?}$/, ''), `${Object.keys(data).length ? ',' : ''}\n  "${Records.TEXTS_KEY}": [`];
    let first = true;
    await texts.each(ofChat => ofChat.forEach(text => {
        parts.push(`${first ? '' : ','}\n    ${JSON.stringify(text)}`);
        first = false;
    }));
    return new Blob([...parts, '\n  ]\n}\n'], { type: 'application/json' });
}

/**
 * Updates a status element with a transient message.
 */
function setStatus(el: HTMLElement | null, msg: string, timeoutMs = 1800) {
    if (!el) return;
    el.textContent = msg;
    setTimeout(() => { el.textContent = ''; }, timeoutMs);
}

/**
 * Renders the formatted storage usage value within the supplied element.
 */
async function renderStorageUsage(el: HTMLElement | null): Promise<void> {
    if (!el) return;
    const bytes = await getStorageUsage();
    el.textContent = `${bytes.toLocaleString()} bytes`;
}

/**
 * Normalizes button widths based on delete confirmation label sizing.
 */
function normalizeButtonWidths(buttons: HTMLButtonElement[], deleteBtn: HTMLButtonElement, confirmLabel = 'Delete Ok?', baseLabel = 'Delete') {
    const tempSpan = document.createElement('span');
    tempSpan.textContent = confirmLabel;
    tempSpan.style.visibility = 'hidden';
    tempSpan.style.position = 'absolute';
    tempSpan.style.whiteSpace = 'nowrap';
    const btnStyles = window.getComputedStyle(deleteBtn);
    tempSpan.style.font = btnStyles.font;
    document.body.appendChild(tempSpan);
    const confirmWidth = tempSpan.getBoundingClientRect().width;
    tempSpan.remove();
    const baseWidth = deleteBtn.offsetWidth || confirmWidth;
    const targetWidth = Math.ceil(Math.max(confirmWidth, baseWidth) + 32);
    buttons.forEach(btn => {
        btn.style.width = `${targetWidth}px`;
        btn.style.minWidth = `${targetWidth}px`;
    });
    deleteBtn.dataset.baseLabel = baseLabel;
    deleteBtn.dataset.confirmLabel = confirmLabel;
    return { baseLabel, confirmLabel };
}

/**
 * Options page controller that owns UI bindings and interactions.
 */
class OptionsController {
    private searchEnable!: HTMLInputElement;
    private searchExpand!: HTMLInputElement;
    private tagsEnable!: HTMLInputElement;
    private tagsExpand!: HTMLInputElement;
    private overviewEnable!: HTMLInputElement;
    private overviewExpand!: HTMLInputElement;
    private metaToolbarEnable!: HTMLInputElement;
    private navToolbarEnable!: HTMLInputElement;
    private sidebarLabelsEnable!: HTMLInputElement;
    private statusEl!: HTMLElement;
    private storageSizeEl!: HTMLElement;
    private viewBtn!: HTMLButtonElement;
    private importBtn!: HTMLButtonElement;
    private exportBtn!: HTMLButtonElement;
    private importInput!: HTMLInputElement;
    private clearStorageBtn!: HTMLButtonElement;
    private readonly texts = new TextStore();
    private importData: any = null;
    private confirmDelete = false;
    private deleteLabels = { baseLabel: 'Delete', confirmLabel: 'Delete Ok?' };

    async init(): Promise<void> {
        this.cacheDom();
        await this.showSites();
        this.deleteLabels = normalizeButtonWidths([this.viewBtn, this.importBtn, this.exportBtn, this.clearStorageBtn], this.clearStorageBtn);
        await this.loadConfig();
        await this.renderUsage();
        this.bindEvents();
        this.bindLibraryEvents();
    }

    /** The sites Tagalyst works on. Chrome asks before it gives access to an optional one. */
    private async showSites() {
        const list = document.getElementById('sites');
        const { permissions } = (globalThis as any).chrome;
        if (!list || !permissions) return;
        const rows = await Promise.all(Object.keys(SITES).map(async site => {
            const { label, optional } = SITES[site];
            const row = document.createElement('label');
            const name = document.createElement('span');
            const box = document.createElement('input');
            row.className = 'storage-row';
            name.textContent = label;
            box.type = 'checkbox';
            box.dataset.site = site;
            box.disabled = !optional;
            const access = { origins: sitePatterns(site) };
            box.checked = !optional || await permissions.contains(access);
            box.addEventListener('change', async () => {
                // Chrome only asks right after a click.
                const done = await (box.checked ? permissions.request(access) : permissions.remove(access));
                if (!done) box.checked = !box.checked;
                else this.statusEl.textContent = `Reload open pages of ${label} for this to take effect.`;
            });
            row.append(name, box);
            return row;
        }));
        list.replaceChildren(...rows);
    }

    private cacheDom() {
        this.searchEnable = document.getElementById('search-enable') as HTMLInputElement;
        this.searchExpand = document.getElementById('search-expand') as HTMLInputElement;
        this.tagsEnable = document.getElementById('tags-enable') as HTMLInputElement;
        this.tagsExpand = document.getElementById('tags-expand') as HTMLInputElement;
        this.overviewEnable = document.getElementById('overview-enable') as HTMLInputElement;
        this.overviewExpand = document.getElementById('overview-expand') as HTMLInputElement;
        this.metaToolbarEnable = document.getElementById('meta-toolbar-enable') as HTMLInputElement;
        this.navToolbarEnable = document.getElementById('nav-toolbar-enable') as HTMLInputElement;
        this.sidebarLabelsEnable = document.getElementById('sidebar-labels-enable') as HTMLInputElement;
        this.statusEl = document.getElementById('status') as HTMLElement;
        this.storageSizeEl = document.getElementById('storage-size') as HTMLElement;
        this.viewBtn = document.getElementById('view-storage') as HTMLButtonElement;
        this.importBtn = document.getElementById('import-storage') as HTMLButtonElement;
        this.exportBtn = document.getElementById('export-storage') as HTMLButtonElement;
        this.importInput = document.getElementById('import-file') as HTMLInputElement;
        this.clearStorageBtn = document.getElementById('clear-storage') as HTMLButtonElement;
    }

    private async loadConfig() {
        const cfg = await getConfig();
        this.setToggleState(cfg);
    }

    private bindEvents() {
        const onChange = async () => {
            const next = {
                searchEnabled: this.searchEnable.checked,
                tagsEnabled: this.tagsEnable.checked,
                searchExpands: !!this.searchExpand?.checked,
                tagsExpands: !!this.tagsExpand?.checked,
                overviewEnabled: !!this.overviewEnable?.checked,
                overviewExpands: !!this.overviewExpand?.checked,
                metaToolbarEnabled: !!this.metaToolbarEnable?.checked,
                navToolbarEnabled: !!this.navToolbarEnable?.checked,
                sidebarLabelsEnabled: !!this.sidebarLabelsEnable?.checked,
            };
            await saveConfig(next);
            setStatus(this.statusEl, 'Saved');
        };

        [
            this.searchEnable,
            this.tagsEnable,
            this.searchExpand,
            this.tagsExpand,
            this.overviewEnable,
            this.overviewExpand,
            this.metaToolbarEnable,
            this.navToolbarEnable,
            this.sidebarLabelsEnable,
        ].filter(Boolean).forEach(el => el?.addEventListener('change', onChange));

        this.viewBtn.addEventListener('click', async () => {
            const data = await tagalystStorage.readAll();
            const serialized = JSON.stringify(data, null, 2);
            const newWin = window.open('', 'tagalystStorageView');
            if (!newWin) {
                setStatus(this.statusEl, 'Popup blocked');
                return;
            }
            const pre = newWin.document.createElement('pre');
            pre.style.cssText = 'font-family:monospace;white-space:pre;margin:0;padding:16px;';
            pre.textContent = serialized;
            newWin.document.body.replaceChildren(pre);
            newWin.document.title = 'Tagalyst Storage';
        });

        this.exportBtn.addEventListener('click', async () => {
            const withTexts = !!(document.getElementById('export-texts') as HTMLInputElement)?.checked;
            const savePicker = (window as any).showSaveFilePicker;
            if (savePicker) {
                try {
                    const handle = await savePicker({
                        suggestedName: `tagalyst-storage-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
                        types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
                    });
                    const writable = await handle.createWritable();
                    await writable.write(await buildExport(withTexts, this.texts));
                    await writable.close();
                    setStatus(this.statusEl, 'Exported');
                    return;
                } catch (err) {
                    if ((err as any).name === 'AbortError') return;
                    console.error('Export failed', err);
                    setStatus(this.statusEl, 'Export failed');
                    return;
                }
            }
            const blob = await buildExport(withTexts, this.texts);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `tagalyst-storage-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            setStatus(this.statusEl, 'Exported');
        });

        this.importBtn.addEventListener('click', () => {
            this.importInput.value = '';
            this.importInput.click();
        });

        this.importInput.addEventListener('change', async (evt) => {
            const input = evt.target as HTMLInputElement;
            const file = input.files?.[0];
            if (!file) return;
            try {
                this.importData = JSON.parse(await file.text());
                Records.readExport(this.importData); // a wrong file is refused before there is a choice
                document.getElementById('import-name')!.textContent = `${file.name}:`;
                document.getElementById('import-choice')!.hidden = false;
            } catch (err) {
                console.error('Import failed', err);
                setStatus(this.statusEl, `Import failed: ${(err as Error).message}`, 6000);
            }
        });
        const choose = (id: string, action: () => Promise<void>) => document.getElementById(id)?.addEventListener('click', async () => {
            document.getElementById('import-choice')!.hidden = true;
            try {
                await action();
            } catch (err) {
                console.error('Import failed', err);
                setStatus(this.statusEl, `Import failed: ${(err as Error).message}`, 6000);
            }
            this.importData = null;
        });
        choose('import-merge', () => this.importFile(false));
        choose('import-replace', () => this.importFile(true));
        choose('import-cancel', async () => undefined);

        this.clearStorageBtn.addEventListener('click', async () => {
            if (!this.confirmDelete) {
                this.confirmDelete = true;
                this.clearStorageBtn.classList.add('danger');
                this.clearStorageBtn.textContent = this.deleteLabels.confirmLabel || this.clearStorageBtn.dataset.confirmLabel || 'Delete Ok?';
                setTimeout(() => {
                    if (this.confirmDelete) this.resetDeleteButton();
                }, 2500);
                return;
            }
            await sendToStore({ type: 'storage.clear' });
            await saveConfig({ ...TAGALYST_DEFAULT_CONFIG });
            this.setToggleState(TAGALYST_DEFAULT_CONFIG);
            await this.renderUsage();
            setStatus(this.statusEl, 'Storage cleared');
            this.resetDeleteButton();
        });
    }

    private async importFile(replace: boolean) {
        const { [Records.TEXTS_KEY]: texts, ...data } = this.importData;
        setStatus(this.statusEl, 'Importing…', 600000);
        const { chats } = await sendToStore({ type: 'storage.import', data, replace });
        // In parts, because a message to the worker has a size limit. A file without texts leaves them alone.
        let part: TextRecord[] = [];
        let size = 0;
        let first = replace;
        const flush = async () => {
            if (!part.length) return;
            await sendToStore({ type: 'texts.import', texts: part, replace: first });
            first = false;
            part = [];
            size = 0;
        };
        for (const text of Array.isArray(texts) ? texts as TextRecord[] : []) {
            part.push(text);
            size += text?.text?.length || 0;
            if (size > 5_000_000) await flush();
        }
        await flush();
        this.setToggleState(await getConfig());
        await this.renderUsage();
        setStatus(this.statusEl, `Imported ${chats} chats`, 4000);
    }

    private async renderUsage() {
        await renderStorageUsage(this.storageSizeEl);
        const el = document.getElementById('texts-size');
        if (!el) return;
        const count = await this.texts.count();
        el.textContent = `${count.toLocaleString()} messages`;
    }

    private bindLibraryEvents() {
        const keep = document.getElementById('keep-texts') as HTMLInputElement | null;
        const strategy = document.getElementById('snippet-strategy') as HTMLSelectElement | null;
        strategy?.append(...Object.entries(snippetStrategies).map(([name, { label }]) => new Option(label, name)));
        strategy?.addEventListener('change', async () => {
            await saveConfig({ snippetStrategy: strategy.value });
            setStatus(this.statusEl, 'Saved');
        });
        const size = document.getElementById('snippet-size') as HTMLInputElement | null;
        keep?.addEventListener('change', async () => {
            await saveConfig({ keepTexts: keep.checked });
            setStatus(this.statusEl, keep.checked ? 'Saved' : 'Saved. Texts already kept are still here; Delete texts removes them.', 5000);
        });
        size?.addEventListener('change', async () => {
            const value = Math.round(Math.min(5000, Math.max(50, Number(size.value) || TAGALYST_DEFAULT_CONFIG.snippetSize)));
            size.value = String(value);
            await saveConfig({ snippetSize: value });
            setStatus(this.statusEl, 'Saved');
        });
        const clear = document.getElementById('clear-texts');
        clear?.addEventListener('click', async () => {
            if (!confirm('Delete the texts of all chats from this computer? Your marks stay.')) return;
            await sendToStore({ type: 'texts.clear' });
            await this.renderUsage();
            setStatus(this.statusEl, 'Texts deleted');
        });
    }

    private setToggleState(cfg: TagalystConfig) {
        this.searchEnable.checked = !!cfg.searchEnabled;
        this.tagsEnable.checked = !!cfg.tagsEnabled;
        if (this.searchExpand) this.searchExpand.checked = !!cfg.searchExpands;
        if (this.tagsExpand) this.tagsExpand.checked = !!cfg.tagsExpands;
        if (this.overviewEnable) this.overviewEnable.checked = !!cfg.overviewEnabled;
        if (this.overviewExpand) this.overviewExpand.checked = !!cfg.overviewExpands;
        if (this.metaToolbarEnable) this.metaToolbarEnable.checked = cfg.metaToolbarEnabled !== false;
        if (this.navToolbarEnable) this.navToolbarEnable.checked = cfg.navToolbarEnabled !== false;
        if (this.sidebarLabelsEnable) this.sidebarLabelsEnable.checked = cfg.sidebarLabelsEnabled !== false;
        const keep = document.getElementById('keep-texts') as HTMLInputElement | null;
        const size = document.getElementById('snippet-size') as HTMLInputElement | null;
        if (keep) keep.checked = cfg.keepTexts !== false;
        if (size) size.value = String(cfg.snippetSize);
        const strategy = document.getElementById('snippet-strategy') as HTMLSelectElement | null;
        if (strategy) strategy.value = cfg.snippetStrategy;
    }

    private resetDeleteButton() {
        this.confirmDelete = false;
        this.clearStorageBtn.classList.remove('danger');
        this.clearStorageBtn.textContent = this.deleteLabels.baseLabel || this.clearStorageBtn.dataset.baseLabel || 'Delete';
    }
}

(globalThis as any).OptionsController = OptionsController;

document.addEventListener('DOMContentLoaded', () => {
    const controller = new OptionsController();
    controller.init();
});
