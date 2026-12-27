/**
 * The optional sites, on simulated pages: Claude and Gemini. Needs `npm run build` and
 * PUPPETEER_EXECUTABLE_PATH, like extension.test.ts.
 * @jest-environment node
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const simulator = require('../../scripts/simulate.js');
const ROOT = path.resolve(__dirname, '../..');
const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
const sleep = (ms: number) => new Promise(res => setTimeout(res, ms));
/** Also looks into the extension's own shadow root. */
const FIND = `((sel) => { for (const root of [document, ...Array.from(document.querySelectorAll('*')).map(el => el.shadowRoot).filter(Boolean)]) { const el = root.querySelector(sel); if (el) return el; } return null; })`;

const launch = async (extension: string) => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tagalyst-sites-'));
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const browser = await require('puppeteer-core').launch({ executablePath, headless: true, userDataDir, enableExtensions: true, pipe: true, args: ['--no-sandbox'] });
    const id = await browser.installExtension(extension);
    const options = await browser.newPage();
    await options.goto(`chrome-extension://${id}/options/options.html`);
    return { browser, options, id, close: async () => { await browser.close(); fs.rmSync(userDataDir, { recursive: true, force: true }); } };
};
const until = async (read: () => Promise<unknown>, expected: unknown, ms = 10000) => {
    const end = Date.now() + ms;
    let value = await read();
    while (JSON.stringify(value) !== JSON.stringify(expected) && Date.now() < end) {
        await sleep(100);
        value = await read();
    }
    expect(value).toEqual(expected);
};

(executablePath ? describe : describe.skip)('optional sites in Chromium', () => {
    jest.setTimeout(60000);

    describe('switched on', () => {
        let run: any;
        let page: any;
        let errors: string[];
        beforeAll(async () => {
            run = await launch(simulator.everywhere());
            // The worker registers the sites a moment after the installation.
            await until(() => run.options.evaluate(async () => (await (globalThis as any).chrome.scripting.getRegisteredContentScripts()).map((s: any) => s.id).sort()), ['claude', 'gemini']);
        });
        afterAll(() => run?.close());
        afterEach(() => page?.close());

        const open = async (site: string, address: string) => {
            page = await run.browser.newPage();
            await page.setViewport({ width: 1300, height: 900 });
            errors = [];
            page.on('pageerror', (err: Error) => errors.push(String(err)));
            const simulated = simulator.page(site);
            // The page's own script has no trouble with it, and ours must not either.
            await simulator.serve(page, simulated, { 'Content-Security-Policy': "require-trusted-types-for 'script'; trusted-types default" });
            await page.evaluateOnNewDocument("window.trustedTypes?.createPolicy('default', { createHTML: s => s, createScript: s => s, createScriptURL: s => s })");
            await page.goto(`${simulated.definition.origin}${simulated.definition.path}${address}`);
        };
        const text = (sel: string) => page.evaluate(`${FIND}('${sel}')?.textContent ?? null`);
        const click = (sel: string) => page.evaluate(`${FIND}('${sel}').click()`);
        const texts = (chat: string): Promise<any[]> => run.options.evaluate((wanted: string) => new Promise(resolve => {
            const db = indexedDB.open('tagalyst', 1);
            db.onsuccess = () => {
                const all = db.result.transaction('texts').objectStore('texts').getAll();
                all.onsuccess = () => { db.result.close(); resolve(all.result.filter((t: any) => t.chat === wanted)); };
            };
        }), chat);
        const storage = () => run.options.evaluate(() => (globalThis as any).chrome.storage.local.get(null));

        it.each([
            ['claude', '3f2b8c1e-9a47-4d10-b6de-1c5a7f90e244', '[data-transcript-row]'],
            ['gemini', '5d0c1b2a3f4e6789', '.conversation-container > *'],
        ])('%s: finds, numbers, marks and saves the messages', async (site, id, message) => {
            await open(site, `${id}?n=30&batch=10`);
            await until(() => page.evaluate((sel: string) => {
                const all = Array.from(document.querySelectorAll(sel));
                return all.length > 1 && all.every(el => el.querySelectorAll('.ext-toolbar-row').length === 1);
            }, message), true);
            await until(() => text('.ext-thread-meta-name'), `${id} title`);

            await click('.ext-overview-load');
            await until(() => text('#ext-notice'), 'The chat has 30 prompts. Their numbers are kept for the next visit.', 30000);
            await until(() => text('.ext-thread-meta-length'), '30 prompts');
            const chat = `chat:${site}:${id}`;
            await until(async () => (await texts(chat)).length, 60);
            const saved = await texts(chat);
            // Only what was written: no labels, lines about steps, dates or citations.
            expect(saved.filter(t => /responded|said|Looked at|Checked it|Mar 3|Retry|Edit/.test(t.text))).toEqual([]);
            const prompts = saved.filter(t => t.role === 'user').map(t => Number(t.text.match(/^Question (\d+) in/)[1])).sort((a, b) => a - b);
            expect(prompts).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
            if (site === 'claude') expect(saved.filter(t => t.role === 'assistant').every(t => /Second part\.$/.test(t.text))).toBe(true);

            const [star] = await page.$$(`${message} .ext-focus-button`);
            await star.evaluate((el: HTMLElement) => el.click());
            await until(async () => Object.values<any>((await storage())[chat]?.marks || {}).filter(m => m.starred).length, 1);
            expect(errors).toEqual([]);
        });

        it('claude: loads a long chat from the end to the start, although the site keeps the last messages', async () => {
            await open('claude', '3f2b8c1e-9a47-4d10-b6de-1c5a7f90e246?n=60');
            await page.setViewport({ width: 800, height: 600 });
            await until(() => text('.ext-thread-meta-name'), '3f2b8c1e-9a47-4d10-b6de-1c5a7f90e246 title');
            await click('.ext-overview-load');
            await until(() => text('#ext-notice'), 'The chat has 60 prompts. Their numbers are kept for the next visit.', 40000);
            // The library then knows that it has all of it.
            await until(async () => !!(await storage())['chat:claude:3f2b8c1e-9a47-4d10-b6de-1c5a7f90e246'].readAt, true);
        });

        it.each([
            ['claude', '3f2b8c1e-9a47-4d10-b6de-1c5a7f90e245', '[data-testid="chat-title-menu"]', '[data-action="share"]'],
            ['gemini', '5d0c1b2a3f4e6780', '.left-section', '.right-section'],
        ])('%s: puts the title bar into the free room of the header, and collapses', async (site, id, before, after) => {
            await open(site, `${id}?n=6`);
            await until(() => text('.ext-thread-meta-name'), `${id} title`);
            await sleep(700);
            const box = (sel: string) => page.evaluate(`(() => { const r = ${FIND}('${sel}').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
            const [left, bar, right] = await Promise.all([before, '#ext-thread-meta', after].map(box));
            expect(bar.left).toBeGreaterThan(left.right);
            expect(bar.right).toBeLessThan(right.left);
            expect(bar.bottom).toBeLessThanOrEqual(53);
            await click('#ext-collapse-all');
            await until(() => page.evaluate(() => {
                const all = Array.from(document.querySelectorAll('.ext-collapsed'));
                return all.length > 1 && all.every(el => el.getBoundingClientRect().height <= 141);
            }), true);
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${site}.png` });
            expect(errors).toEqual([]);
        });
    });

    describe('asked from the library', () => {
        let run: any;
        let library: any;
        beforeAll(async () => {
            run = await launch(simulator.everywhere());
            await until(() => run.options.evaluate(async () => (await (globalThis as any).chrome.scripting.getRegisteredContentScripts()).length), 2);
            library = await run.browser.newPage();
            await library.goto(`chrome-extension://${run.id}/options/library.html`);
            await library.click('#ask-start');
            await library.type('#ask-question', 'How do I fold a paper boat?');
        });
        afterAll(() => run?.close());

        const choices = () => library.$$eval('#ask-site option', (els: HTMLOptionElement[]) => els.map(el => el.textContent));
        /** The new tab cannot be given the simulated page before it loads, so load it again. */
        const ask = async (site: string, search = '') => {
            await library.bringToFront();
            await library.select('#ask-site', site);
            const opened = new Promise<any>(resolve => run.browser.once('targetcreated', resolve));
            await library.click('#ask-open');
            const target = await opened;
            const page = await target.page();
            const simulated = simulator.page(site);
            await simulator.serve(page, simulated);
            await page.goto(`${simulated.definition.origin}${simulated.definition.newChat}${search}`);
            return page;
        };
        const field = (page: any) => page.evaluate(() => (document.querySelector('[contenteditable="true"]') as HTMLElement | null)?.innerText || '');
        const notice = (page: any) => page.evaluate(`${FIND}('#ext-notice')?.textContent || ''`);

        it('offers all sites, and names the chosen one', async () => {
            expect(await choices()).toEqual(['ChatGPT', 'Claude', 'Gemini']);
            await library.select('#ask-site', 'gemini');
            expect(await library.$eval('#ask-open', (el: Element) => el.textContent)).toBe('Ask Gemini');
            expect(await library.$eval('#ask-note', (el: Element) => el.textContent)).toMatch(/^Opens a new chat at Gemini/);
            await library.reload();
            await library.click('#ask-start');
            expect(await library.$eval('#ask-site', (el: HTMLSelectElement) => el.value)).toBe('gemini');
            await library.type('#ask-question', 'How do I fold a paper boat?');
        });

        it.each(['claude', 'gemini'])('%s: has the question in a new chat, behind a draft', async site => {
            const page = await ask(site, '?draft=My%20draft');
            await until(async () => /^My draft\s+Answer the question[\s\S]*My question: How do I fold a paper boat\?\s*$/.test(await field(page)), true);
            await until(async () => /Look them over, then send/.test(await notice(page)), true);
            await page.close();
        });

        it('says so when the field takes only a part, and does not add it again', async () => {
            const page = await ask('gemini', '?limit=200');
            await until(async () => /or not all of it/.test(await notice(page)), true);
            expect((await field(page)).length).toBeLessThanOrEqual(200);
            expect((await field(page)).match(/Answer the question/g)).toHaveLength(1);
            await page.close();
        });

        it('opens nothing when Chrome gets no permission', async () => {
            await library.bringToFront();
            await library.select('#ask-site', 'claude');
            await library.evaluate(() => { (globalThis as any).chrome.permissions.request = async () => false; });
            const pages = (await run.browser.pages()).length;
            await library.click('#ask-open');
            await until(() => library.$eval('#ask-status', (el: Element) => el.textContent), 'Chrome has no access to Claude, so nothing was opened. “Copy instead” works without it.');
            expect(await run.browser.pages()).toHaveLength(pages);
        });
    });

    /** The library beside a simulated Claude, whose chats it can read one by one. */
    const besideClaude = async (use: (page: any) => Promise<void>) => {
        const run = await launch(simulator.everywhere());
        try {
            const worker = await (await run.browser.waitForTarget((t: any) => t.type() === 'service_worker')).worker();
            await worker.evaluate(() => { (globalThis as any).ChatReader.pauseMs = [500, 500]; });
            const library = await run.browser.newPage();
            const failed: string[] = [];
            library.on('pageerror', (err: Error) => failed.push(String(err)));
            await library.goto(`chrome-extension://${run.id}/options/library.html`);
            await library.click('#scope-more');
            const status = () => library.$eval('#read-status', (el: Element) => el.textContent);
            const start = async (query = '', prompts = 3) => {
                await library.bringToFront();
                const opened = new Promise<any>(resolve => run.browser.once('targetcreated', resolve));
                await library.click('#index-sites tr[data-site="claude"] button');
                const page = await (await opened).page();
                const simulated = simulator.page('claude');
                // Later addresses have no options: short chats for all.
                await simulator.serve(page, { ...simulated, html: simulated.html.replace("get('n') || 80", `get('n') || ${prompts}`) });
                // The new window cannot be given the simulated page before it loads, so load it again.
                await page.goto(`${simulated.definition.origin}/chats?list=25${query}`);
                return page;
            };
            const chats = () => run.options.evaluate(async () => Object.entries<any>(await (globalThis as any).chrome.storage.local.get(null))
                .filter(([key]) => key.startsWith('chat:claude:')).map(([, chat]) => chat));

            await use({ run, library, status, start, chats, failed });
        } finally {
            await run.close();
        }
    };

    it('reads the chats of a site one by one, stops, and goes on from there', () => besideClaude(async ({ run, library, status, start, chats, failed }) => {
        await start();
        // Two in the list from the start and 25 that come with scrolling.
        await until(async () => /^Claude: 2 chats indexed\. 25 to go\. Now: \S+ title$/.test(await status()), true, 60000);
        await library.click('#index-sites tr[data-site="claude"] button');
        await until(async () => /^Stopped\. \d+ chats indexed\./.test(await status()), true);
        const all = await chats();
        expect(all).toHaveLength(27);
        expect(all.every((chat: any) => chat.title && chat.url)).toBe(true);
        const read = all.filter((chat: any) => chat.readAt).length;
        expect(read).toBeGreaterThanOrEqual(2);

        await until(async () => /^27 chats, \d in the index as a whole\./.test(await library.$eval('#chats-summary', (el: Element) => el.textContent)), true);
        expect(await library.$$eval('#chats-body tr', (els: Element[]) => els.length)).toBe(27);
        if (process.env.SHOTS) await library.screenshot({ path: `${process.env.SHOTS}/chats.png` });

        await start();
        await until(async () => new RegExp(`^Claude: 1 chat indexed \\(1 read again\\)\\. ${26 - Math.max(0, read - 5)} to go`).test(await status()), true, 60000);
        const pages = await run.browser.pages();
        await pages.find((p: any) => p.url().startsWith('https://claude.ai')).close();
        await until(async () => /^Its window was closed\./.test(await status()), true);
        expect(failed).toEqual([]);
    }), 100000);

    it('reads chats again that have gone on elsewhere', () => besideClaude(async ({ run, library, status, start, chats, failed }) => {
        await start();
        await until(async () => /^Claude: 1 chat indexed\. 26 to go/.test(await status()), true, 60000);
        await library.click('#index-sites tr[data-site="claude"] button');
        await until(async () => /^Stopped\./.test(await status()), true);
        // All are in the index. Then number 20 goes on elsewhere, and the two above it.
        const before = await run.options.evaluate(async () => {
            const { storage } = (globalThis as any).chrome;
            const now = Date.now();
            const all = Object.entries<any>(await storage.local.get(null)).filter(([key]) => key.startsWith('chat:claude:'));
            await storage.local.set(Object.fromEntries(all.map(([key, chat]) => [key, { ...chat, readAt: now }])));
            return now;
        });
        const texts = (chat: string) => run.options.evaluate((wanted: string) => new Promise(resolve => {
            const db = indexedDB.open('tagalyst', 1);
            db.onsuccess = () => {
                const found = db.result.transaction('texts').objectStore('texts').index('chat').count(wanted);
                found.onsuccess = () => { db.result.close(); resolve(found.result); };
            };
        }), chat);
        await start('&first=20', 5);
        await until(async () => /^Claude: 1 chat indexed \(1 read again\)\. 4 to go/.test(await status()), true, 60000);
        const later = (await chats()).filter((chat: any) => chat.changedAt > before);
        expect(later).toHaveLength(3);
        expect(later.map((chat: any) => chat.chatId)).toContain('aaaa1020bbbb');
        const [first] = (await chats()).filter((chat: any) => chat.readAt > before);
        // It had three prompts with their answers.
        expect(await texts(`chat:claude:${first.chatId}`)).toBe(10);
        await library.click('#index-sites tr[data-site="claude"] button');
        await until(async () => /^Stopped\./.test(await status()), true);
        expect(failed).toEqual([]);
    }), 100000);

    it('is off until the user allows it, and the popup and Options offer it', async () => {
        const run = await launch(ROOT);
        try {
            const sites = () => run.options.evaluate(() => Array.from(document.querySelectorAll<HTMLInputElement>('#sites input')).map(el => [el.dataset.site, el.checked, el.disabled]));
            await until(sites, [['chatgpt', true, true], ['claude', false, false], ['gemini', false, false]]);
            expect(await run.options.evaluate(() => (globalThis as any).chrome.scripting.getRegisteredContentScripts())).toEqual([]);
            const page = await run.browser.newPage();
            const simulated = simulator.page('claude');
            await simulator.serve(page, simulated);
            await page.goto(`${simulated.definition.origin}/chat/abc?n=3`);
            await sleep(1500);
            expect(await page.evaluate(() => document.querySelectorAll('.ext-toolbar-row').length)).toBe(0);

            const popup = await run.browser.newPage();
            // As if it was opened on that page.
            await popup.evaluateOnNewDocument(() => {
                const { tabs, permissions } = (globalThis as any).chrome;
                tabs.query = async () => [{ id: 999999, url: 'https://claude.ai/chat/abc' }];
                permissions.request = async (wanted: any) => { (globalThis as any).asked = wanted; return true; };
            });
            await popup.goto(`chrome-extension://${run.id}/options/popup.html`);
            await until(() => popup.evaluate(() => { const el = document.getElementById('allow')!; return el.hidden ? null : el.textContent; }), 'Use Tagalyst on Claude');
            await popup.click('#allow');
            await until(() => popup.evaluate(() => (globalThis as any).asked), { origins: ['https://claude.ai/*'] });
            expect(await popup.evaluate(() => document.getElementById('done')!.textContent)).toBe('Switched on. Reload the page to start.');
        } finally {
            await run.close();
        }
    });
});
