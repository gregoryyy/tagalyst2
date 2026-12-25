import { describe, expect, it, beforeEach, jest } from '@jest/globals';
import { TAGALYST_CONFIG_STORAGE_KEY, TAGALYST_DEFAULT_CONFIG, TagalystStore } from '../test-exports';
import '../../src/shared/storage';
import '../../src/options';
import chromeMock from '../mocks/chrome';

const buildDom = () => {
    document.body.innerHTML = `
    <main>
        <input type="checkbox" id="search-enable" />
        <input type="checkbox" id="search-expand" />
        <input type="checkbox" id="tags-enable" />
        <input type="checkbox" id="tags-expand" />
        <input type="checkbox" id="overview-enable" />
        <input type="checkbox" id="overview-expand" />
        <span id="status"></span>
        <span id="storage-size"></span>
        <button id="view-storage" type="button">View</button>
        <button id="import-storage" type="button">Import</button>
        <button id="export-storage" type="button">Export</button>
        <button id="clear-storage" type="button">Delete</button>
        <input type="file" id="import-file" />
        <div id="import-choice" hidden><span id="import-name"></span>
        <button id="import-merge"></button><button id="import-replace"></button><button id="import-cancel"></button></div>
    </main>
    `;
};

// OptionsController is attached to window in options.ts bootstrap.
const getController = () => (window as any).OptionsController as any;

describe('OptionsController', () => {
    beforeEach(async () => {
        (global as any).chrome = chromeMock;
        chromeMock.storage.local.clear(() => undefined);
        const store = new TagalystStore({ clear: async () => undefined });
        (chromeMock as any).runtime = {
            sendMessage: (command: any) => store.handle(command, { own: true })
                .then((value: any) => ({ ok: true, value }), (err: any) => ({ ok: false, error: err.message })),
        };
        buildDom();
        const Controller = getController();
        const controller = new Controller();
        jest.spyOn(window, 'getComputedStyle').mockReturnValue({
            font: '16px Arial',
        } as any);
        await controller.init();
    });

    it('loads defaults into toggles', async () => {
        const searchEnable = document.getElementById('search-enable') as HTMLInputElement;
        const overviewEnable = document.getElementById('overview-enable') as HTMLInputElement;
        expect(searchEnable.checked).toBe(TAGALYST_DEFAULT_CONFIG.searchEnabled);
        expect(overviewEnable.checked).toBe(TAGALYST_DEFAULT_CONFIG.overviewEnabled);
    });

    it('saves config on toggle change', async () => {
        const searchEnable = document.getElementById('search-enable') as HTMLInputElement;
        searchEnable.checked = !searchEnable.checked;
        searchEnable.dispatchEvent(new Event('change'));
        await new Promise(resolve => setTimeout(resolve, 0));
        const data = await new Promise(resolve => chrome.storage.local.get([TAGALYST_CONFIG_STORAGE_KEY], resolve as any));
        expect((data as any)[TAGALYST_CONFIG_STORAGE_KEY].searchEnabled).toBe(searchEnable.checked);
    });

    it('merges updates without dropping other flags', async () => {
        // Rebuild with a preloaded non-default config
        document.body.innerHTML = '';
        chrome.storage.local.clear(() => undefined);
        await new Promise(resolve => chrome.storage.local.set({
            [TAGALYST_CONFIG_STORAGE_KEY]: { ...TAGALYST_DEFAULT_CONFIG, tagsEnabled: false },
        }, () => resolve(null)));
        buildDom();
        const Controller = getController();
        const controller = new Controller();
        jest.spyOn(window, 'getComputedStyle').mockReturnValue({ font: '16px Arial' } as any);
        await controller.init();

        const searchEnable = document.getElementById('search-enable') as HTMLInputElement;
        searchEnable.checked = !searchEnable.checked;
        searchEnable.dispatchEvent(new Event('change'));
        await new Promise(resolve => setTimeout(resolve, 0));
        const data = await new Promise(resolve => chrome.storage.local.get([TAGALYST_CONFIG_STORAGE_KEY], resolve as any));
        const stored = (data as any)[TAGALYST_CONFIG_STORAGE_KEY];
        expect(stored.searchEnabled).toBe(searchEnable.checked);
        expect(stored.tagsEnabled).toBe(false);
    });

    it('renders storage usage', async () => {
        const storageSize = document.getElementById('storage-size') as HTMLElement;
        expect(storageSize.textContent).toContain('bytes');
    });

    const settle = () => new Promise(resolve => setTimeout(resolve, 20));
    const choose = async (content: string) => {
        const input = document.getElementById('import-file') as HTMLInputElement;
        Object.defineProperty(input, 'files', { value: [{ name: 'data.json', text: async () => content }], configurable: true });
        input.dispatchEvent(new Event('change'));
        await settle();
    };
    const all = () => new Promise<any>(resolve => chrome.storage.local.get(null, resolve as any));

    it('asks whether to add or replace, and does that', async () => {
        await new Promise(resolve => chrome.storage.local.set({ '-c-1:a': { note: 'here' } }, () => resolve(null)));
        await choose(JSON.stringify({ '-c-2:b': { starred: true } }));
        expect(document.getElementById('import-choice')!.hidden).toBe(false);
        expect(Object.keys(await all())).not.toContain('chat:chatgpt:2');
        document.getElementById('import-merge')!.click();
        await settle();
        expect(Object.keys(await all())).toEqual(expect.arrayContaining(['chat:chatgpt:1', 'chat:chatgpt:2']));
        await choose(JSON.stringify({ '-c-3:b': { starred: true }, foo: 'bar' }));
        document.getElementById('import-replace')!.click();
        await settle();
        expect(Object.keys(await all()).sort()).toEqual(['__tagalyst_config', '__tagalyst_schema__', 'chat:chatgpt:3', 'foo']);
    });

    it('refuses a wrong file without touching anything', async () => {
        const before = await all();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await choose('[]');
        expect(document.getElementById('import-choice')!.hidden).toBe(true);
        expect(document.getElementById('status')!.textContent).toContain('Not a Tagalyst export');
        expect(await all()).toEqual(before);
    });

    it('clears storage via clear button', async () => {
        await new Promise(resolve => chrome.storage.local.set({ foo: 'bar' }, () => resolve(null)));
        const clearBtn = document.getElementById('clear-storage') as HTMLButtonElement;
        clearBtn.click(); // prime confirmation
        await new Promise(resolve => setTimeout(resolve, 0));
        clearBtn.click(); // confirm delete
        await new Promise(resolve => setTimeout(resolve, 0));
        const all = await new Promise(resolve => chrome.storage.local.get(null, resolve as any));
        expect((all as any).foo).toBeUndefined();
    });
});
