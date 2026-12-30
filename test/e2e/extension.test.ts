/**
 * Loads the built extension into Chromium and drives it with real input on a synthetic
 * ChatGPT page. Needs `npm run build` and PUPPETEER_EXECUTABLE_PATH (Chromium or Chrome
 * for Testing; branded Chrome refuses unpacked extensions from the command line).
 * @jest-environment node
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';

const ROOT = path.resolve(__dirname, '../..');
const APP = fs.readFileSync(path.join(ROOT, 'test/fixtures/chatgpt-app.html'), 'utf8');
const APP_2026 = fs.readFileSync(path.join(ROOT, 'test/fixtures/chatgpt-app-2026.html'), 'utf8');
const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
/** A ZIP file as the sites make them. */
const zip = (files: Record<string, string>): Buffer => {
    const parts: Buffer[] = [];
    const list: Buffer[] = [];
    let offset = 0;
    Object.entries(files).forEach(([name, content]) => {
        const data = zlib.deflateRawSync(Buffer.from(content));
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0);
        head.writeUInt16LE(8, 8);
        head.writeUInt16LE(Buffer.byteLength(name), 26);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(8, 10);
        entry.writeUInt32LE(data.length, 20);
        entry.writeUInt32LE(Buffer.byteLength(content), 24);
        entry.writeUInt16LE(Buffer.byteLength(name), 28);
        entry.writeUInt32LE(offset, 42);
        parts.push(head, Buffer.from(name), data);
        list.push(entry, Buffer.from(name));
        offset += 30 + Buffer.byteLength(name) + data.length;
    });
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(Buffer.concat(list).length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, ...list, end]);
};
const sleep = (ms: number) => new Promise(res => setTimeout(res, ms));

(executablePath ? describe : describe.skip)('extension in Chromium', () => {
    jest.setTimeout(30000);
    let browser: any;
    let options: any;
    let page: any;
    let profile: string;
    let extensionId: string;
    let errors: string[] = [];

    const storage = (): Promise<Record<string, any>> =>
        options.evaluate(() => (globalThis as any).chrome.storage.local.get(null));
    const setStorage = (items: Record<string, any>) =>
        options.evaluate((v: any) => (globalThis as any).chrome.storage.local.set(v), items);

    /** What is stored for a chat, or for one message of it. */
    const chat = async (id: string) => (await storage())[`chat:chatgpt:${id}`];
    const mark = async (id: string, key: string): Promise<any> =>
        Object.values<any>((await chat(id))?.marks || {}).find(m => m.keys.includes(key));
    /** The saved texts, read from the extension's database. */
    const texts = (): Promise<any[]> => options.evaluate(() => new Promise((resolve, reject) => {
        const open = indexedDB.open('tagalyst', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const all = open.result.transaction('texts').objectStore('texts').getAll();
            all.onsuccess = () => { open.result.close(); resolve(all.result); };
        };
    }));

    /** Polls a page expression until it equals the expected value; reports the last value otherwise. */
    const until = async (read: () => Promise<any>, expected: any, timeout = 5000) => {
        const end = Date.now() + timeout;
        let last: any;
        do {
            last = await read();
            if (JSON.stringify(last) === JSON.stringify(expected)) break;
            await sleep(50);
        } while (Date.now() < end);
        expect(last).toEqual(expected);
    };

    const open = async (url: string) => {
        await prepare(await browser.newPage());
        await page.goto(`https://chatgpt.com${url}`);
    };

    /** Answers requests to the site with the synthetic page. */
    const prepare = async (tab: any) => {
        page = tab;
        await page.setViewport({ width: 1280, height: 900 });
        errors = [];
        page.on('pageerror', (err: Error) => errors.push(String(err)));
        page.on('console', (msg: any) => { if (msg.type() === 'error') errors.push(msg.text()); });
        await page.setRequestInterception(true);
        page.on('request', (req: any) => {
            if (!req.url().startsWith('https://chatgpt.com/')) return req.continue();
            if (req.resourceType() !== 'document') return req.respond({ status: 204, body: '' });
            return req.respond({ status: 200, contentType: 'text/html', body: req.url().includes('changed') ? APP.replaceAll('data-message-author-role', 'data-by') : req.url().includes('layout=2026') ? APP_2026 : APP });
        });
    };

    /** Finds an element in the page or in the extension's shadow root. */
    const FIND = `(sel => document.querySelector(sel) || document.querySelector('#tagalyst-overlay-host')?.shadowRoot?.querySelector(sel))`;
    const click = async (selector: string) => {
        const box = await page.evaluate(`(async () => {
            const el = ${FIND}(${JSON.stringify(selector)});
            if (!el) return null;
            if (!el.getRootNode().host) el.scrollIntoView({ block: 'center' });
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (!box) throw new Error(`not found: ${selector}`);
        await page.mouse.click(box.x, box.y);
    };
    const text = (selector: string) => page.evaluate(`${FIND}(${JSON.stringify(selector)})?.textContent ?? null`);
    const messagesWithToolbar = () => page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-message-id]'))
            .filter(el => el.querySelectorAll('.ext-toolbar-row').length === 1)
            .map(el => el.getAttribute('data-message-id')));
    const collapsed = () => page.evaluate(() =>
        Array.from(document.querySelectorAll('.ext-collapsed')).map(el => el.getAttribute('data-message-id')));
    const msg = (id: string) => `[data-message-id="${id}"]`;

    const ALPHA = ['a-u1', 'a-a1', 'a-u2', 'a-a2', 'a-u3', 'a-a3'];
    const BETA = ['b-u1', 'b-a1', 'b-a2', 'b-u2', 'b-a3'];
    const GAMMA = ['g-u1', 'g-a1'];

    beforeAll(async () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const puppeteer = require('puppeteer-core');
        profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tagalyst-e2e-'));
        browser = await puppeteer.launch({
            executablePath,
            headless: true,
            userDataDir: profile,
            enableExtensions: true,
            pipe: true,
            args: ['--no-sandbox'],
        });
        const id = extensionId = await browser.installExtension(ROOT);
        await browser.defaultBrowserContext().overridePermissions('https://chatgpt.com', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
        options = await browser.newPage();
        await options.goto(`chrome-extension://${id}/options/options.html`);
    });

    afterAll(async () => {
        await browser?.close();
        if (profile) fs.rmSync(profile, { recursive: true, force: true });
    });

    beforeEach(() => options.evaluate(() => (globalThis as any).chrome.storage.local.clear()));
    afterEach(async () => { await page?.close(); page = null; });

    it('puts one toolbar on every message, also when the thread mounts late', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await page.close();
        await open('/c/alpha?delay=2500');
        await until(messagesWithToolbar, ALPHA, 8000);
        expect(errors).toEqual([]);
    });

    it('stars any message by click, not only the tallest one', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await sleep(300);
        await click(`${msg('a-a1')} .ext-focus-button`);
        await until(() => text(`${msg('a-a1')} .ext-focus-button`), '★');
        await until(async () => (await mark('alpha', 'a-a1'))?.starred, true);
    });

    it('keeps marks when a chat moves into a project, also those saved by older versions', async () => {
        await setStorage({ '-g-g-p-1-name-c-alpha:a-a1': { starred: true } });
        const starred = () => page.evaluate(() => Array.from(document.querySelectorAll('.ext-starred')).map(el => el.getAttribute('data-message-id')));
        await open('/c/alpha');
        await until(starred, ['a-a1']);
        expect((await mark('alpha', 'a-a1')).starred).toBe(true);
        await page.close();
        await open('/g/g-p-2-other/c/alpha');
        await until(starred, ['a-a1']);
        expect(errors).toEqual([]);
    });

    it('page controls react to the mouse', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await click('#ext-collapse-all');
        await until(collapsed, ALPHA);
        await click('#ext-expand-all');
        await until(collapsed, []);
    });

    it('keeps starred pairs open when collapsing the rest', async () => {
        await setStorage({ '-c-alpha:a-a1': { starred: true } });
        await open('/c/alpha');
        await until(() => text(`${msg('a-a1')} .ext-focus-button`), '★');
        await click('#ext-collapse-unstarred');
        await until(collapsed, ALPHA.slice(2));
    });

    it('saves tags with the Save button', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await click(`${msg('a-u1')} .ext-tag`);
        await until(() => page.evaluate(`!!${FIND}('.ext-tag-editor')`), true);
        await page.keyboard.type('Foo, bar');
        await click('.ext-tag-editor-save');
        await until(async () => (await mark('alpha', 'a-u1'))?.tags, ['foo', 'bar']);
        await until(() => text('.ext-tag-list'), 'bar1foo1');
    });

    it('search marks every hit without editing the page', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await click('.ext-search-input');
        await page.keyboard.type('needle');
        await until(() => text('.ext-search-count'), '2 results');
        await until(() => page.evaluate(() => (CSS as any).highlights.get('tagalyst-search')?.size ?? 0), 3);
        expect(await page.evaluate(() => document.querySelectorAll('.markdown span, .whitespace-pre-wrap span').length)).toBe(0);
    });

    it('typing in the search field does not trigger shortcuts', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await click('.ext-search-input');
        await page.keyboard.type('ab');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.type('X');
        await sleep(200);
        expect(await collapsed()).toEqual([]);
        expect(await page.evaluate(`${FIND}('.ext-search-input').value`)).toBe('aXb');
    });

    it('leaves Cmd+C to the browser', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await sleep(300);
        const prevented = await page.evaluate(() => {
            const evt = new KeyboardEvent('keydown', { key: 'c', metaKey: true, bubbles: true, cancelable: true });
            document.body.dispatchEvent(evt);
            return evt.defaultPrevented;
        });
        expect(prevented).toBe(false);
    });

    it('is idle when nothing happens, also with highlights', async () => {
        await setStorage({ '-c-alpha:a-a1': { tags: ['x'], highlights: [{ id: 'h1', start: 0, end: 5, text: 'Short', annotation: 'n' }] } });
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await sleep(1500);
        const mutations = await page.evaluate(() => new Promise(resolve => {
            let n = 0;
            const mo = new MutationObserver(r => { n += r.length; });
            mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
            setTimeout(() => { mo.disconnect(); resolve(n); }, 1000);
        }));
        expect(mutations).toBe(0);
    });

    it('follows navigation between threads', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await click('nav a[href="/c/beta"]');
        await until(messagesWithToolbar, BETA);
        await click('nav a[href="/c/gamma"]');
        await until(messagesWithToolbar, GAMMA);
        await click('#ext-collapse-all');
        await until(collapsed, GAMMA);
        await click('nav a[href="/c/alpha"]');
        await until(messagesWithToolbar, ALPHA);
        await until(() => text('.ext-thread-meta-name'), 'alpha title');
        await sleep(1000);
        const chats = await Promise.all(['alpha', 'beta', 'gamma'].map(chat));
        const lengths = chats.map(c => c?.promptCount);
        const names = chats.map(c => c?.name);
        expect(lengths).toEqual([3, 2, 1]);
        expect(names).toEqual(['alpha title', 'beta title', 'gamma title']);
        expect(await text('.ext-thread-meta-length')).toBe('3 prompts');
        expect(errors).toEqual([]);
    });

    it('never stores one thread\'s counts under another while the next thread loads', async () => {
        await open('/c/alpha?delay=1200');
        await until(messagesWithToolbar, ALPHA);
        await options.evaluate(() => {
            const g = globalThis as any;
            g.seen = [];
            g.chrome.storage.onChanged.addListener((c: any) => {
                const v = c['chat:chatgpt:gamma']?.newValue?.promptCount;
                if (typeof v === 'number') g.seen.push(v);
            });
        });
        await click('nav a[href="/c/gamma"]');
        await until(messagesWithToolbar, GAMMA);
        await sleep(500);
        expect(await options.evaluate(() => Array.from(new Set((globalThis as any).seen)))).toEqual([1]);
    });

    it('keeps sidebar labels and removes thread UI off thread pages', async () => {
        await setStorage({ __tagalyst_thread__beta: { starred: true, length: 2 } });
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await click('nav a[href="/c/gamma"]');
        await until(messagesWithToolbar, GAMMA);
        for (const href of ['/g/g-p-1/project', '/']) {
            await click(`nav a[href="${href}"]`);
            await sleep(1500);
            expect(await text('nav a[href="/c/beta"] [data-ext="labels"]')).toBe('★(2)');
            expect(await page.evaluate(`!!${FIND}('#ext-page-controls')`)).toBe(false);
            expect(await page.evaluate(`!!${FIND}('#ext-thread-meta')`)).toBe(false);
        }
    });

    it('applies option changes live, off and on again', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        const has = (sel: string) => () => page.evaluate(`!!${FIND}(${JSON.stringify(sel)})`);
        const surfaces: Array<[string, string]> = [
            ['meta-toolbar-enable', '#ext-thread-meta'],
            ['nav-toolbar-enable', '#ext-page-controls'],
            ['overview-enable', '#ext-overview-ruler'],
            ['sidebar-labels-enable', '[data-ext="labels"]'],
        ];
        for (const [option, surface] of surfaces) {
            await until(has(surface), true);
            await options.evaluate((id: string) => (document.getElementById(id) as HTMLInputElement).click(), option);
            await until(has(surface), false);
            await options.evaluate((id: string) => (document.getElementById(id) as HTMLInputElement).click(), option);
            await until(has(surface), true);
        }
        await until(messagesWithToolbar, ALPHA);
    });

    it('copies the whole thread as Markdown', async () => {
        await open('/c/beta');
        await until(messagesWithToolbar, BETA);
        await click('#ext-export-all');
        await sleep(300);
        const md: string = await page.evaluate(() => navigator.clipboard.readText());
        expect(md).toContain('### 1. Prompt\n\nBeta question');
        expect(md).toContain('Interim beta message');
        expect(md).toContain('Final beta message');
        expect(md).toContain('### 2. Prompt\n\nBeta follow-up');
        await page.close();
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await click('#ext-export-all');
        await sleep(300);
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('First line\n  indented line\nneedle');
        expect(errors).toEqual([]);
    });

    it('keeps formulas, diagram source and drawings, in copies and in the library', async () => {
        await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
        await open('/c/rich');
        await until(messagesWithToolbar, ['r-u1', 'r-a1']);
        await click('#ext-export-all');
        await until(async () => (await page.evaluate(() => navigator.clipboard.readText())).includes('Show me $5'), true);
        const md: string = await page.evaluate(() => navigator.clipboard.readText());
        expect(md).toContain('Inline $E = mc^2$ costs \\$5 or snake\\_case.');
        expect(md).toContain('$$\n\\int_0^1 x\\,dx\n$$');
        expect(md).toContain('```mermaid\ngraph TD\n  A[Start] --> B[End]\n```');
        expect(md).toMatch(/```svg\n<svg [^>]*viewBox="0 0 200 80"[\s\S]*Only drawn[\s\S]*<\/svg>\n```/);
        expect(md.match(/<svg/g)).toHaveLength(1);
        await until(async () => (await texts()).find(t => t.key === 'r-a1')?.text === md.split('### 1. Response\n\n')[1], true, 8000);
        expect(errors).toEqual([]);

        const { library, failed, search, results, press } = await openLibrary();
        try {
            const card = (selector: string) => library.$$eval(`[data-id="chat:chatgpt:rich#r-a1"] ${selector}`, (els: Element[]) => els.length);
            await search('snake_case');
            await until(results, ['rich#r-a1']);
            await until(() => card('.katex'), 2);
            expect(await card('mark')).toBe(1);
            await press('rich#r-a1', 'Show all');
            await until(() => card('.katex'), 2);
            await until(() => library.$$eval('.drawing', (els: HTMLImageElement[]) => els.map(el => [el.alt, el.complete && el.naturalWidth > 50])), [['Start, End', true], ['Only drawn', true]], 15000);
            // The source of a drawing is not text.
            await search('viewBox');
            await until(results, []);
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    });

    it('follows the dark theme, and makes room for the panels in narrow windows', async () => {
        await open('/c/alpha?dark=1');
        await until(messagesWithToolbar, ALPHA);
        const look = () => page.evaluate(`(() => {
            const panel = ${FIND}('.ext-top-frame');
            const bright = value => value.match(/[\\d.]+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0) / 3;
            const { backgroundColor, color } = getComputedStyle(panel);
            const right = Math.max(...Array.from(document.querySelectorAll('.markdown, .ext-toolbar-row')).map(el => el.getBoundingClientRect().right));
            const left = Math.min(...['#ext-top-panels', '#ext-page-controls'].map(id => ${FIND}(id).getBoundingClientRect().left));
            return { surface: bright(backgroundColor), text: bright(color), free: left - right, room: !!document.querySelector('.ext-panel-room') };
        })()`);
        await until(async () => (await look()).surface < 80, true);
        expect((await look()).text).toBeGreaterThan(180);
        await until(async () => { const l = await look(); return l.free >= 0 && l.room; }, true);
        await page.evaluate(() => { document.body.style.background = 'white'; });
        await until(async () => (await look()).surface > 200, true);
        await page.setViewport({ width: 900, height: 900 });
        await until(async () => (await look()).free >= 0, true);
        await page.addStyleTag({ content: 'article { max-width: 500px; margin: auto; }' });
        await page.setViewport({ width: 1600, height: 900 });
        await until(async () => (await look()).room, false);
        expect((await look()).free).toBeGreaterThan(0);
        expect(errors).toEqual([]);
    });

    it('scrolls the thread from the overview ruler', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await sleep(300);
        const box = await page.evaluate(`(() => { const r = ${FIND}('#ext-overview-ruler').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom }; })()`);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.bottom).toBeLessThanOrEqual(900);
        const scrolled = () => page.evaluate(() => {
            const el = document.querySelector('.scroller')!;
            return Math.round(100 * el.scrollTop / (el.scrollHeight - el.clientHeight));
        });
        await page.mouse.click(box.x, box.bottom - 2);
        await sleep(900);
        expect(await scrolled()).toBeGreaterThan(90);
        await page.mouse.click(box.x, box.top + 2);
        await sleep(900);
        expect(await scrolled()).toBeLessThan(10);
    });

    const ruler = () => page.evaluate(`(() => {
        const root = ${FIND}('#ext-overview-ruler');
        if (!root) return null;
        const r = root.getBoundingClientRect();
        const all = sel => Array.from(root.querySelectorAll(sel));
        const view = root.querySelector('.ext-ruler-viewport').getBoundingClientRect();
        return {
            x: r.left + r.width / 2, top: r.top, bottom: r.bottom,
            ticks: all('.ext-overview-marker--message').map(el => parseFloat(el.style.top)),
            labels: all('.ext-overview-marker[data-label]').map(el => ({ y: parseFloat(el.style.top), n: Number(el.dataset.label) })),
            stars: all('.ext-overview-marker[data-kind="star"]').map(el => parseFloat(el.style.top)),
            view: { top: view.top - r.top, height: view.height },
        };
    })()`);

    it('keeps the overview readable and scrolling cheap with 500 prompts', async () => {
        await setStorage({ '-c-long:l-a400': { starred: true } });
        await open('/c/long');
        await until(async () => (await messagesWithToolbar()).length, 1000, 15000);
        await until(() => text('.ext-thread-meta-length'), '500 prompts');
        // In a long chat the bar follows the page with a delay of up to two seconds.
        await sleep(2300);
        const bar = await ruler();
        const height = bar.bottom - bar.top;
        const gaps = (ys: number[]) => Math.min(...ys.slice(1).map((y, i) => y - ys[i]));
        expect(bar.labels.length).toBeGreaterThan(10);
        expect(gaps(bar.labels.map((l: any) => l.y))).toBeGreaterThanOrEqual(12);
        expect(bar.ticks.length).toBeLessThanOrEqual(height / 3);
        // Labels sit where their prompts are.
        for (const { y, n } of bar.labels) expect(Math.abs(y / height - n / 500)).toBeLessThan(0.02);
        expect(bar.stars.length).toBe(1);
        expect(bar.view.height).toBeGreaterThanOrEqual(8);

        // Scrolling moves the viewport box and nothing else.
        const result: any = await page.evaluate(`(async () => {
            const root = ${FIND}('#ext-overview-ruler');
            const el = document.querySelector('.scroller');
            const changed = new Set();
            const mo = new MutationObserver(rs => rs.forEach(r => changed.add(r.target.className)));
            mo.observe(root, { subtree: true, childList: true, attributes: true });
            for (let i = 1; i <= 20; i++) {
                el.scrollTop = i / 20 * (el.scrollHeight - el.clientHeight);
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            }
            mo.disconnect();
            return [...changed];
        })()`);
        expect(result).toEqual(['ext-ruler-viewport']);
        const end = await ruler();
        expect(Math.abs(end.view.top + end.view.height - height)).toBeLessThan(4);

        // A click near the star lands on the starred message.
        await page.mouse.click(end.x, end.top + end.stars[0] + 3);
        await until(() => page.evaluate(() => {
            const r = document.querySelector('[data-message-id="l-a400"]')!.getBoundingClientRect();
            return r.top < innerHeight && r.bottom > 0;
        }), true);
        expect(errors).toEqual([]);
    });

    it('paints only the toolbars near the view, without moving the chat', async () => {
        await setStorage({});
        await open('/c/long');
        await until(async () => (await messagesWithToolbar()).length, 1000, 15000);
        await sleep(2300);
        const state = () => page.evaluate(() => {
            const rows = Array.from(document.querySelectorAll<HTMLElement>('.ext-toolbar-row'));
            const inView = rows.filter(row => {
                const { top, bottom } = row.getBoundingClientRect();
                return bottom > 0 && top < innerHeight;
            });
            return {
                height: document.querySelector('.scroller')!.scrollHeight,
                painted: rows.filter(row => (row.querySelector('.ext-toolbar') as HTMLElement).offsetHeight > 0).length,
                inView: inView.length,
                missing: inView.filter(row => !(row.querySelector('.ext-toolbar') as HTMLElement).offsetHeight).length,
            };
        });
        const { height } = await state();
        for (const ratio of [0, 0.3, 0.31, 0.7, 1, 0.5]) {
            await page.evaluate((r: number) => {
                const el = document.querySelector('.scroller')!;
                el.scrollTop = r * (el.scrollHeight - el.clientHeight);
            }, ratio);
            await sleep(200);
            const now = await state();
            expect(now.height).toBe(height);
            expect(now.inView).toBeGreaterThan(0);
            expect(now.missing).toBe(0);
            expect(now.painted).toBeLessThan(300);
        }

        // A star shows on the bar at once, also while the page keeps growing.
        const starred = page.evaluate(`(async () => {
            const root = ${FIND}('#ext-overview-ruler');
            const last = document.querySelector('[data-message-id="l-a500"]');
            const grow = setInterval(() => last.append(Object.assign(document.createElement('p'), { textContent: 'more' })), 30);
            await new Promise(r => setTimeout(r, 400));
            const row = Array.from(document.querySelectorAll('.ext-toolbar-row')).find(el => {
                const { top, bottom } = el.getBoundingClientRect();
                return top > 150 && bottom < innerHeight - 50;
            });
            const start = performance.now();
            row.querySelector('.ext-focus-button').click();
            while (!root.querySelector('[data-kind="star"]') && performance.now() - start < 5000) await new Promise(r => setTimeout(r, 10));
            clearInterval(grow);
            return performance.now() - start;
        })()`);
        expect(await starred).toBeLessThan(1000);
        expect(errors).toEqual([]);
    });

    it('follows an answer while it is written in a long chat, and saves all of it', async () => {
        await setStorage({});
        await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
        await open('/c/long');
        await until(async () => (await messagesWithToolbar()).length, 1000, 15000);
        await sleep(2300);
        const badge = () => page.evaluate(() => document.querySelector('[data-message-id="l-a500"] .ext-message-length')!.textContent);
        const lengths = [await badge()];
        for (let i = 0; i < 4; i++) {
            await page.evaluate(async () => {
                const last = document.querySelector('[data-message-id="l-a500"] .markdown')!;
                const p = document.createElement('p');
                last.append(p);
                for (let n = 0; n < 30; n++) {
                    p.append(' some more words');
                    await new Promise(r => setTimeout(r, 25));
                }
            });
            lengths.push(await badge());
        }
        expect(new Set(lengths).size).toBeGreaterThan(3);
        await page.evaluate(() => document.querySelector('[data-message-id="l-a500"] .markdown')!.append(Object.assign(document.createElement('p'), { textContent: 'the end' })));
        await until(async () => (await texts()).find(({ key }) => key === 'l-a500')?.text.slice(-24), 'some more words\n\nthe end', 15000);
        // The next prompt gets its toolbar and number.
        await page.evaluate(() => {
            const [prompt] = Array.from(document.querySelectorAll('[data-message-id="l-u500"]'));
            const next = prompt.cloneNode(true) as HTMLElement;
            next.dataset.messageId = 'l-u501';
            next.querySelectorAll('.ext-toolbar-row').forEach(el => el.remove());
            document.querySelector('[data-message-id="l-a500"]')!.after(next);
        });
        await until(() => page.evaluate(() => document.querySelector('[data-message-id="l-u501"] .ext-pair-number')?.textContent), '501.');
        await until(() => text('.ext-thread-meta-length'), '501 prompts');
        expect(errors).toEqual([]);
    });

    it('keeps the text of opened chats for the library, and describes old marks', async () => {
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await setStorage({ '-c-alpha:a-a1': { starred: true } });
        await send({ type: 'texts.clear' });
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        const saved = new Map((await texts()).map(t => [t.key, t]));
        expect(ALPHA.map(key => saved.get(key).ordinal)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(ALPHA.map(key => saved.get(key).prev)).toEqual([null, ...ALPHA.slice(0, -1)]);
        expect(saved.get('a-u1')).toMatchObject({ chat: 'chat:chatgpt:alpha', role: 'user', lasting: true, text: 'First line\n  indented line\nneedle' });
        expect(saved.get('a-a2').text).toContain('paragraph 1.\n\nLong answer paragraph 2.');
        expect(await mark('alpha', 'a-a1')).toMatchObject({ role: 'assistant', ordinal: 1, snippet: { text: 'Short needle answer needle paragraph 1.', by: 'logic:300' } });
        expect((await chat('alpha')).url).toBe('https://chatgpt.com/c/alpha');

        // Opening it again writes nothing; a shorter snippet is made from the saved text.
        await page.close();
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await sleep(3000);
        expect(await texts()).toEqual(Array.from(saved.values()));
        await options.evaluate(() => {
            const input = document.getElementById('snippet-size') as HTMLInputElement;
            input.value = '50';
            input.dispatchEvent(new Event('change'));
        });
        await until(async () => (await mark('alpha', 'a-a1')).snippet.by, 'logic:50');
        expect(errors).toEqual([]);
    });

    it('exports marks and texts to a file that brings everything back', async () => {
        await setStorage({ '-c-alpha:a-a1': { starred: true } });
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await send({ type: 'texts.clear' });
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        await until(async () => !!(await chat('alpha')).readAt, true); // the last thing that is saved
        const before = [await chat('alpha'), await texts()];
        const file: string = await options.evaluate(async () => {
            const g = globalThis as any;
            const parts: any[] = [];
            g.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (b: Blob) => { parts.push(b); }, close: async () => undefined }) });
            document.getElementById('export-storage')!.click();
            while (!parts.length) await new Promise(r => setTimeout(r, 50));
            return parts[0].text();
        });
        expect(Object.keys(JSON.parse(file)).filter(key => key.startsWith('-c-'))).toEqual([]);
        await page.close();
        await send({ type: 'storage.clear' });
        expect([await chat('alpha'), await texts()]).toEqual([undefined, []]);
        await options.evaluate((content: string) => {
            const transfer = new DataTransfer();
            transfer.items.add(new File([content], 'export.json'));
            const input = document.getElementById('import-file') as HTMLInputElement;
            input.files = transfer.files;
            input.dispatchEvent(new Event('change'));
        }, file);
        await until(() => options.$eval('#import-choice', (el: HTMLElement) => el.hidden), false);
        await options.$eval('#import-merge', (el: HTMLElement) => el.click());
        await until(async () => [await chat('alpha'), await texts()], before);
        page = null;
    });

    /** The library with these results shown, and what it does with a click on one. */
    const openLibrary = async () => {
        const library = await browser.newPage();
        const failed: string[] = [];
        library.on('pageerror', (err: Error) => failed.push(String(err)));
        library.on('console', (m: any) => { if (m.type() === 'error') failed.push(m.text()); });
        await library.setViewport({ width: 1100, height: 900 });
        await library.goto(`chrome-extension://${extensionId}/options/library.html`);
        await library.waitForFunction(() => !/Loading/.test(document.getElementById('count')!.textContent!));
        const search = (query: string) => library.$eval('#query', (el: HTMLInputElement, q: string) => {
            el.value = q;
            el.dispatchEvent(new Event('input'));
        }, query);
        const results = () => library.evaluate(() => Array.from(document.querySelectorAll('article')).map(el => (el as HTMLElement).dataset.id!.replace(/^chat:chatgpt:/, '')));
        const press = (id: string, label: string) => library.evaluate((key: string, name: string) => {
            const card = document.querySelector(`[data-id="chat:chatgpt:${key}"]`)!;
            const button = name === 'open' ? card.querySelector('.open') : Array.from(card.querySelectorAll('button')).find(b => b.textContent === name);
            (button as HTMLElement).click();
        }, id, label);
        return { library, failed, search, results, press };
    };

    it('finds messages in the library, narrows them down and edits their marks', async () => {
        await setStorage({ '-c-alpha:a-a1': { starred: true, tags: ['foo'] }, '-c-old:x-1': { note: 'needle from before' } });
        await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        const { library, failed, search, results, press } = await openLibrary();
        try {
            // Without a query: what is marked, also in chats that were not opened since.
            await until(async () => (await results()).length, 2);
            await search('needle');
            await until(async () => (await results()).includes('alpha#a-u1'), true);
            expect(await results()).toContain('alpha#a-a1');
            expect((await results()).some((id: string) => id.startsWith('old#'))).toBe(true);
            expect(await library.$$eval('[data-id="chat:chatgpt:alpha#a-u1"] .body mark', (els: Element[]) => els.map(el => el.textContent))).toEqual(['needle']);
            await library.click('[data-facet="mark:star"]');
            await until(results, ['alpha#a-a1']);
            await library.click('[data-facet="mark:star"]');
            await until(async () => (await results()).includes('alpha#a-u1'), true);

            // A mark made here shows up in the open chat, and the other way round.
            await press('alpha#a-u1', '☆');
            await until(async () => (await mark('alpha', 'a-u1'))?.starred, true);
            await page.bringToFront(); // hidden tabs are drawn when the user comes back
            await until(() => text(`${msg('a-u1')} .ext-focus-button`), '★');
            await library.bringToFront();
            await press('alpha#a-u1', 'Edit tags and note');
            await library.keyboard.type('Bar, foo');
            await library.focus('.editor textarea');
            await library.keyboard.type('a note');
            await library.click('.editor button');
            await until(async () => { const m = await mark('alpha', 'a-u1'); return [m?.tags, m?.note, m?.starred]; }, [['bar', 'foo'], 'a note', true]);
            await search('zebra');
            await until(results, []);
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    });

    it('finds messages by meaning, forgets them with their texts, and keeps nothing of a wrong download', async () => {
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await setStorage({ '-c-alpha:a-a1': { starred: true } });
        await send({ type: 'texts.clear' });
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        const { library, failed, search, results } = await openLibrary();
        const status = () => library.$eval('#meaning-status', (el: Element) => el.textContent);
        const pieces = () => library.evaluate(() => new (globalThis as any).MeaningStore().pieces().then((all: any[]) => all.length));
        const model = (name: string) => fs.readFileSync(path.join(ROOT, 'test/fixtures/meaning', name)).toString('base64');
        try {
            await until(status, 'It is off.');
            await library.click('#meaning-hint button');
            await library.setRequestInterception(true);
            const asked: string[] = [];
            const answer = (request: any) => {
                if (!request.url().startsWith('https:')) return request.continue();
                asked.push(new URL(request.url()).host);
                return request.respond({ headers: { 'Access-Control-Allow-Origin': '*' }, body: 'something else' });
            };
            library.on('request', answer);
            await library.click('#meaning-main');
            await until(async () => /not the expected one, so it was not kept/.test(await status()), true);
            expect(asked).toEqual(['huggingface.co']);
            expect(await library.evaluate(() => new (globalThis as any).MeaningStore().file('arctic-m-v2/model').then(String))).toBe('undefined');
            library.off('request', answer);
            await library.setRequestInterception(false);
            expect(failed.splice(0).every(line => /not the expected one/.test(line))).toBe(true);

            // The model of the tests, as if it had been downloaded.
            await library.evaluate(async (files: Record<string, string>) => {
                const blobs = await Promise.all(Object.entries(files).map(async ([name, data]) =>
                    [name, new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))])]));
                await new (globalThis as any).MeaningStore().putFiles(Object.fromEntries(blobs));
            }, { 'arctic-m-v2/model': model('model.onnx'), 'arctic-m-v2/tokenizer': model('tokenizer.json'), 'model': model('model.onnx') });
            await library.reload();
            await until(status, `It is on and knows all ${ALPHA.length} messages.`, 10000);
            expect(await library.evaluate(() => crossOriginIsolated)).toBe(true);
            // That of an earlier version is gone.
            expect(await library.evaluate(() => new (globalThis as any).MeaningStore().file('model').then(String))).toBe('undefined');
            expect(await library.$eval('#meaning-hint', (el: HTMLElement) => el.hidden)).toBe(true);
            // Another word for it. Nothing has the word itself.
            await search('ship');
            await sleep(600);
            expect(await results()).toEqual([]);
            await until(async () => /none is close in meaning/.test(await library.$eval('#empty', (el: Element) => el.textContent)), true);
            await search('nadel');
            await until(async () => (await results()).includes('alpha#a-u1'), true);
            expect(await library.$eval('.near-head h2', (el: Element) => el.textContent)).toBe('Close in meaning');
            expect(await library.$eval('#count', (el: Element) => el.textContent)).toBe('0 results with this word');
            expect((await library.$$('#results mark')).length).toBe(0);
            // What is less close is still there, and says so.
            const heads = () => library.$$eval('.near-head h2', (all: Element[]) => all.map(el => el.textContent));
            const found = await results();
            expect(await heads()).toEqual(['Close in meaning']);
            await library.evaluate('MEANING.clear = 2');
            await search('pin');
            await until(heads, ['Nothing is clearly close in meaning']);
            expect(await results()).toEqual(found);
            await library.evaluate('MEANING.clear = 0.28');
            // What has the word comes first, and only once.
            await search('needle');
            await until(async () => (await results()).length > 0, true);
            await sleep(500);
            const all = await results();
            expect(new Set(all).size).toBe(all.length);

            await library.click('#ask-start');
            await library.$eval('#ask-question', (el: HTMLTextAreaElement) => { el.value = 'nadel'; el.dispatchEvent(new Event('input')); });
            await until(async () => /by words or meaning/.test(await library.$eval('#ask-count', (el: Element) => el.textContent)), true);

            expect(await pieces()).toBe(ALPHA.length);
            await send({ type: 'texts.clear' });
            expect(await pieces()).toBe(0);
            await library.reload();
            await until(status, 'It is on and knows all 0 messages.');
            await library.click('#chats-start');
            await library.click('#meaning-remove');
            await until(status, 'It is off.');
            expect(await library.evaluate(() => new (globalThis as any).MeaningStore().file('arctic-m-v2/model').then(String))).toBe('undefined');
            expect(failed).toEqual([]);
        } finally {
            await library.evaluate(() => new (globalThis as any).MeaningStore().clear());
            await library.close();
        }
    });

    it('shows what was done last, also in projects and new chats, and says what has no date', async () => {
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await setStorage({});
        await send({ type: 'texts.clear' });
        await open('/c/beta');
        await until(async () => (await texts()).length, 5, 8000);
        await page.close();
        await open('/g/g-p-1/c/alpha');
        await until(async () => (await texts()).length, 5 + ALPHA.length, 8000);
        await sleep(1500);
        const write = (html: string) => page.evaluate((h: string) => document.querySelector('.thread')!.insertAdjacentHTML('beforeend', h), html);
        await write('<article><div data-message-author-role="user" data-message-id="a-u4"><div class="whitespace-pre-wrap">Which yeast is best?</div></div></article>');
        await sleep(400);
        await write('<article><div data-message-author-role="assistant" data-message-id="a-a4"><div class="markdown"><p>Fresh yeast.</p></div></div></article>');
        await until(async () => (await texts()).filter(({ writtenAt }) => writtenAt).map(({ key }) => key).sort(), ['a-a4', 'a-u4'], 8000);
        const alphaPage = page;
        // A chat that starts from the page for a new one, and an old one that is opened from there.
        await open('/');
        await sleep(1700);
        await page.evaluate(`threads.fresh = [['user', 'f-u1', 'Brand new question'], ['assistant', 'f-a1', '<p>Yes.</p>']]; go('/c/fresh')`);
        await until(async () => (await texts()).filter(({ writtenAt }) => writtenAt).length, 4, 8000);
        await click('nav a[href="/"]');
        await sleep(1700);
        await click('nav a[href="/c/gamma"]');
        await until(async () => (await texts()).some(({ key }) => key === 'g-a1'), true, 8000);
        expect((await texts()).filter(({ writtenAt }) => writtenAt).length).toBe(4);

        const { library, failed } = await openLibrary();
        try {
            await library.click('#history-start');
            const shown = (selector: string) => library.$$eval(selector, (all: Element[]) => all.map(el => el.textContent));
            expect(await shown('#history-days h2')).toEqual(['Today']);
            const lines = () => library.$$eval('#history-days li', (all: Element[]) => all.map(el => [(el as HTMLElement).dataset.chat, el.querySelector('p')!.textContent, el.querySelector('small')!.textContent]));
            expect(await lines()).toEqual([['chat:chatgpt:fresh', 'Brand new question', '1 prompt'], ['chat:chatgpt:alpha', 'Which yeast is best?', '1 prompt']]);
            expect(await shown('#history-days .place')).toEqual(['ChatGPT', 'ChatGPT · Project']);
            expect(await shown('#history-undated summary')).toEqual(['2 chats without a date']);
            await library.evaluate(() => (document.querySelector('[data-facet="project:Project"]') as HTMLElement).click());
            await until(async () => (await lines()).length, 1);
            // The title leads to the place in the chat, which is open in another tab.
            await library.click('#history-days .open');
            await until(() => alphaPage.evaluate(() => document.querySelector('.ext-jump-target')?.textContent?.includes('Fresh yeast.') ?? false), true, 8000);
            await library.bringToFront();
            await library.goto(`chrome-extension://${extensionId}/options/library.html?again#history`);
            await until(async () => (await lines()).length, 2);
            expect(failed).toEqual([]);
        } finally {
            await library.close();
            // Otherwise it would go on saving during the next test.
            await alphaPage.close();
        }
    });

    it('adds a ChatGPT history, and keeps what the page has saved', async () => {
        await setStorage({ '-c-alpha:a-a1': { starred: true }, '-c-old:o-a1': { tags: ['foo'] } });
        await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        const history = (id: string, messages: [string, string, string][]) => ({
            conversation_id: id, title: `${id} from history`, create_time: 1700000000, current_node: messages[messages.length - 1][0],
            mapping: Object.fromEntries(messages.map(([key, role, content], i) => [key, {
                id: key, parent: messages[i - 1]?.[0] ?? null,
                message: { id: key, author: { role }, create_time: 1700000000 + i, content: { content_type: 'text', parts: [content] } },
            }])),
        });
        const file = path.join(profile, 'history.zip');
        fs.writeFileSync(file, zip({
            'chat.html': '<html></html>',
            'conversations-000.json': JSON.stringify([history('alpha', [['a-u1', 'user', 'other'], ['a-a1', 'assistant', 'other']])]),
            'conversations-001.json': JSON.stringify([history('old', [['o-u1', 'user', 'A "quoted" zebra [question'], ['o-a1', 'assistant', 'About \\(x^2\\)']]), { broken: true }]),
        }));
        const { library, failed, search, results } = await openLibrary();
        try {
            await (await library.$('#history-file')).uploadFile(file);
            await until(() => library.$eval('#history-status', (el: Element) => el.textContent), 'Added 2 chats with 4 messages. 1 were empty or could not be read.');
            await search('zebra');
            await until(results, ['old#o-u1']);
            const saved = (await texts()).filter(t => ['a-a1', 'o-a1'].includes(t.key)).map(t => [t.text, t.savedAt]);
            expect(saved).toEqual([['Short needle answer needle paragraph 1.', 1700000001000], ['About \\(x^2\\)', 1700000001000]]);
            expect(await mark('old', 'o-a1')).toMatchObject({ tags: ['foo'], role: 'assistant', snippet: { text: 'About \\(x^2\\)' } });
            expect((await chat('old'))).toMatchObject({ title: 'old from history', url: 'https://chatgpt.com/c/old', promptCount: 1 });
            expect((await chat('alpha')).title).toBe('alpha title');
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    });

    it('adds what Claude and Google give out, and of Gemini only what is not here yet', async () => {
        await setStorage({});
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await send({ type: 'texts.clear' });
        const answer = 'Bread rises because yeast makes gas, and the dough holds it while it is warm.';
        await send({ type: 'texts.import', replace: false, texts: [{
            chat: 'chat:gemini:0123456789abcdef', key: 'r_1:assistant', role: 'assistant', text: `**${answer}**`, hash: '', prefix: '', lasting: true, savedAt: 1, updatedAt: 1,
        }] });
        const claude = path.join(profile, 'claude.zip');
        fs.writeFileSync(claude, zip({ 'users.json': '[]', 'conversations.json': JSON.stringify([{
            uuid: 'cl1', name: 'About boats', created_at: '2026-01-02T03:00:00Z', chat_messages: [
                { uuid: 'q', sender: 'human', text: '', content: [{ type: 'text', text: 'How to mend a hull?' }], created_at: '2026-01-02T03:00:00Z' },
                { uuid: 'r', sender: 'assistant', text: '', content: [{ type: 'thinking', thinking: 'zeppelin' }, { type: 'text', text: 'With *epoxy*.' }], created_at: '2026-01-02T03:00:01Z' },
            ],
        }]) }));
        const entry = (title: string, html: string, second: number) => ({
            header: 'Gemini Apps', products: ['Gemini Apps'], title, time: `2026-02-02T03:00:0${second}.000Z`, safeHtmlItem: [{ html }],
        });
        const takeout = path.join(profile, 'takeout.zip');
        fs.writeFileSync(takeout, zip({ 'Takeout/Meine Aktivitäten/Gemini-Apps/MeineAktivitäten.json': JSON.stringify([
            entry('Prompted why does bread rise', `<p>${answer}</p>`, 1), entry('Prompted what is tar', '<p>A dark <b>liquid</b> from epoxy times.</p><img src="https://example.com/x.png">', 2),
        ]) }));
        const pages = path.join(profile, 'pages.zip');
        fs.writeFileSync(pages, zip({ 'Takeout/My Activity/Gemini Apps/MyActivity.html': '<html></html>' }));
        const { library, failed, search, results } = await openLibrary();
        try {
            const status = () => library.$eval('#history-status', (el: Element) => el.textContent);
            await (await library.$('#history-file')).uploadFile(claude, takeout);
            await until(status, 'Added 2 chats with 4 messages. 1 were here already.');
            await search('epoxy');
            const time = Date.UTC(2026, 1, 2, 3, 0, 2);
            await until(async () => (await results()).sort(), ['chat:claude:cl1#r', `chat:gemini:activity-${time}#activity-${time}:assistant`]);
            await search('zeppelin');
            await until(results, []);
            // Without its address the text is still here.
            await search('liquid');
            await until(async () => (await results()).length, 1);
            await library.click('article .open');
            await until(() => library.$eval('#status', (el: Element) => /does not say which chat/.test(el.textContent!)), true);
            failed.splice(0, failed.length, ...failed.filter(text => !/which chat|JSHandle/.test(text)));
            expect(failed).toEqual([]);
            await (await library.$('#history-file')).uploadFile(pages);
            await until(async () => /Choose JSON/.test((await status())!), true);
        } finally {
            await library.close();
        }
    });

    it('fetches only the chats with new texts when the user comes back to the library', async () => {
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await setStorage({});
        await send({ type: 'texts.clear' });
        const add = (chat: string, key: string, text: string, updatedAt = 1) => send({ type: 'texts.import', replace: false, texts: [{
            chat: `chat:chatgpt:${chat}`, key, role: 'assistant', text, hash: '', prefix: '', lasting: true, savedAt: 1, updatedAt,
        }] });
        await add('one', 'a', 'first zebra');
        await add('two', 'b', 'second zebra');
        const { library, failed, search, results } = await openLibrary();
        try {
            await search('zebra');
            await until(async () => (await results()).sort(), ['one#a', 'two#b']);
            await library.evaluate(() => {
                const scope = globalThis as any;
                scope.reads = [];
                ['all', 'ofChat'].forEach(name => {
                    const read = scope.TextStore.prototype[name];
                    scope.TextStore.prototype[name] = function (...args: any[]) { scope.reads.push([name, ...args].join(' ')); return read.apply(this, args); };
                });
            });
            const comeBack = async () => {
                await sleep(2100);
                await library.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
            };
            const reads = () => library.evaluate(() => (globalThis as any).reads);
            await comeBack();
            await sleep(300);
            expect(await reads()).toEqual([]);
            await add('two', 'b', 'second giraffe', 2);
            await add('three', 'c', 'third zebra');
            await comeBack();
            await until(async () => (await results()).sort(), ['one#a', 'three#c']);
            expect((await reads()).sort()).toEqual(['ofChat chat:chatgpt:three', 'ofChat chat:chatgpt:two']);
            await send({ type: 'texts.clear' });
            await comeBack();
            await until(results, []);
            expect((await reads()).slice(2)).toEqual(['all']);
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    });

    it('copies the library to a folder, and gets it back from there after everything was deleted', async () => {
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await setStorage({ '-c-alpha:a-a1': { starred: true, note: 'keep me' } });
        await send({ type: 'texts.clear' });
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        const { library, failed } = await openLibrary();
        // The browser's private folder has the same interface, without the dialog.
        const choose = () => library.evaluate(async () => {
            const root = await navigator.storage.getDirectory();
            (window as any).showDirectoryPicker = () => root.getDirectoryHandle('My chats', { create: true });
            document.getElementById('folder')!.click();
        });
        const status = () => library.$eval('#folder-status', (el: Element) => el.textContent);
        const files = () => library.evaluate(async () => {
            const found: Record<string, string> = {};
            const walk = async (dir: any, at: string) => {
                for await (const entry of dir.values()) {
                    if (entry.kind === 'directory') await walk(entry, `${at}${entry.name}/`);
                    else {
                        // A file can be renamed or replaced while this is reading. The next look finds it.
                        const content = await entry.getFile().then((file: File) => file.text()).catch((err: Error) => {
                            if (!['NotFoundError', 'NotReadableError'].includes(err.name)) throw err;
                            return null;
                        });
                        if (content !== null) found[at + entry.name] = content;
                    }
                }
            };
            await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('My chats'), '');
            return found;
        });
        try {
            await choose();
            await until(status, '“My chats” is up to date (1 chat written).');
            const before = await files();
            expect(Object.keys(before).sort()).toEqual(['chats/chatgpt/alpha.json', 'markdown/chatgpt/alpha title (alpha).md']);
            expect(before['markdown/chatgpt/alpha title (alpha).md']).toMatch(/^## alpha title[\s\S]*### Prompt\n\nFirst line\n  indented line[\s\S]*Note: keep me[\s\S]*Closing answer/);

            // A change follows by itself.
            await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({
                type: 'chat.update', chat: { key: 'chat:chatgpt:alpha' }, change: { set: { name: 'New: name' } },
            }));
            await until(async () => Object.keys(await files()).sort(), ['chats/chatgpt/alpha.json', 'markdown/chatgpt/New name (alpha).md'], 8000);

            // Emptied: nothing in the folder may be lost, not even when the chat is opened again.
            await page.close();
            page = null;
            const kept = [await chat('alpha'), await texts()];
            await send({ type: 'storage.clear' });
            await library.reload();
            await until(() => library.$eval('#folder', (el: Element) => el.textContent), 'Join with “My chats”');
            await sleep(2000);
            expect(JSON.parse((await files())['chats/chatgpt/alpha.json']).texts).toHaveLength(ALPHA.length);
            // Says so on the search page, and leads there.
            await until(() => library.$eval('#folder-paused', (el: HTMLElement) => !el.hidden && el.querySelector('span')!.textContent), 'The copy in the folder “My chats” is paused.');
            await library.click('#folder-paused button');
            await library.click('#folder');
            await until(async () => [await chat('alpha'), await texts()], kept);
            await until(async () => /^Read 1 chats from the folder|up to date/.test(await status()), true);
            await library.click('#forget-folder');
            await until(() => library.$eval('#folder', (el: Element) => el.textContent), 'Keep a copy in a folder…');
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    });

    it('puts the messages with one label together in a document', async () => {
        await setStorage({
            '-c-rich:r-a1': { tags: ['report'] }, '-c-alpha:a-u2': { tags: ['report'] }, '-c-alpha:a-a1': { tags: ['report', 'x'] },
        });
        await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
        await open('/c/rich');
        await until(async () => (await texts()).length, 2, 8000);
        await page.close();
        await open('/c/alpha');
        await until(async () => (await texts()).length, 2 + ALPHA.length, 8000);
        const { library, failed } = await openLibrary();
        try {
            await library.click('#documents');
            const entries = () => library.$$eval('#document article', (els: HTMLElement[]) => els.map(el => el.dataset.id!.split('#')[1]));
            const press = (i: number, label: string) => library.$$eval('#document article', (els: Element[], n: number, name: string) =>
                (els[n].querySelector(`[aria-label^="${name}"]`) as HTMLElement).click(), i, label);
            await until(async () => (await entries()).length, 3);
            const start = await entries();
            expect(start.indexOf('a-u2')).toBe(start.indexOf('a-a1') + 1); // in the order of the chat
            await press(start.indexOf('a-u2'), 'Move up');
            const moved = start.map((id: string) => ({ 'a-a1': 'a-u2', 'a-u2': 'a-a1' })[id] || id);
            await until(entries, moved);
            await library.$eval('#document-title', (el: HTMLInputElement) => { el.value = 'My report'; el.dispatchEvent(new Event('change')); });
            await until(async () => (await storage())['doc:report']?.title, 'My report');
            await library.evaluate(() => {
                (navigator.clipboard as any).writeText = async (text: string) => { (window as any).copied = text; };
                document.getElementById('document-copy')!.click();
            });
            const md: string = await library.evaluate(() => (window as any).copied);
            expect(md).toMatch(/^# My report\n/);
            expect(md).toContain('Second question\n\nShort needle answer needle paragraph 1.\n\n*Source: [alpha title](https://chatgpt.com/c/alpha)*');
            expect(md).toContain('```mermaid');
            await library.evaluate(() => { window.print = () => { (window as any).printed = document.querySelectorAll('#document .drawing').length; }; document.getElementById('document-print')!.click(); });
            await until(() => library.evaluate(() => (window as any).printed), 2, 10000);
            await press(moved.indexOf('a-a1'), 'Remove the label');
            await until(async () => (await entries()).length, 2);
            expect((await mark('alpha', 'a-a1')).tags).toEqual(['x']);
            await library.click('#document-close');
            await until(() => library.$eval('.columns', (el: HTMLElement) => el.hidden), false);
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    });

    it('puts a question with excerpts from the library into a new chat, and leaves sending to the user', async () => {
        const send = (command: object) => options.evaluate((c: any) => (globalThis as any).chrome.runtime.sendMessage(c), command);
        await send({ type: 'texts.clear' });
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        const { library, failed, search } = await openLibrary();
        const field = () => page.evaluate(() => {
            const el = document.querySelector('#prompt-textarea[contenteditable]') as HTMLElement | null;
            return el ? el.innerText : null;
        });
        /** The new tab cannot be given the synthetic page before it loads, so load it again. */
        const ask = async (path: string) => {
            await page?.close();
            const created = new Promise<any>(resolve => browser.once('targetcreated', resolve));
            await library.bringToFront();
            await library.click('#ask-open');
            const target = await created;
            await prepare(await target.page());
            await page.goto(`https://chatgpt.com${path}`);
        };
        const waiting = () => options.evaluate(async () =>
            Object.keys(await (globalThis as any).chrome.storage.session.get(null)).filter(key => key.startsWith('ask:')).length);
        try {
            await search('Which needles did I ask for?');
            await library.click('#ask-start');
            const boxes = () => library.$$eval('#ask-sources article', (els: HTMLElement[]) => els.map(el => [
                el.dataset.id!.split('#')[1], (el.querySelector('input') as HTMLInputElement).checked]));
            await until(async () => (await boxes()).some(([id, on]: [string, boolean]) => id === 'a-a1' && on), true);
            const n = (await boxes()).filter(([, on]: [string, boolean]) => on).length;
            expect(await library.$eval('#ask-count', (el: Element) => el.textContent)).toMatch(new RegExp(`^${n} of `));

            await library.evaluate(() => {
                (navigator.clipboard as any).writeText = async (text: string) => { (window as any).copied = text; };
                document.getElementById('ask-copy')!.click();
            });
            await until(() => library.evaluate(() => /My question: Which needles did I ask for\?$/.test((window as any).copied)), true);
            const text: string = await library.evaluate(() => (window as any).copied);
            expect(text).toContain('Link: https://chatgpt.com/c/alpha\n');
            expect(text).toContain('Short needle answer needle paragraph 1.');

            await ask('/');
            // innerText counts empty lines twice.
            const lines = (value: string | null) => value?.replace(/\n+/g, '\n');
            await until(async () => lines(await field()), lines(text), 8000);
            await until(() => page.evaluate(`/Look them over/.test(${FIND}('#ext-notice')?.textContent || '')`), true);
            expect(page.url()).toBe('https://chatgpt.com/');
            await until(waiting, 0, 8000);
            // Reloading or a new chat in this tab does not ask again.
            await page.reload();
            await sleep(2500);
            expect((await field())!.trim()).toBe('');

            // A draft stays; what is unchecked is not sent.
            await library.$$eval('#ask-sources input', (els: HTMLInputElement[]) => els.slice(1).filter(el => el.checked).forEach(el => el.click()));
            await ask('/?draft=My%20draft');
            await until(async () => /^My draft\n+Answer the question[\s\S]*<excerpt 1>[\s\S]*My question: Which needles/.test(await field() || ''), true, 8000);
            expect(await field()).not.toContain('<excerpt 2>');

            // Without any words in common, ChatGPT still gets the question and the list of chats.
            await until(waiting, 0, 8000);
            await library.$eval('#ask-question', (el: HTMLTextAreaElement) => { el.value = ''; });
            await library.type('#ask-question', 'Zyxwv?');
            await until(() => library.$$eval('#ask-sources article', (els: Element[]) => els.length), 0);
            await page.close();
            const opened = new Promise<any>(resolve => browser.once('targetcreated', resolve));
            await library.bringToFront();
            await library.focus('#ask-question');
            await library.keyboard.press('Enter');
            await prepare(await (await opened).page());
            await page.goto('https://chatgpt.com/');
            await until(async () => (await field() || '').trim().endsWith('My question: Zyxwv?'), true, 8000);
            expect((await field())!.split('</chats>')[0].split('<chats>')[1]).toContain('- alpha title (');

            await until(waiting, 0, 8000);
            await library.bringToFront();
            expect(await library.$eval('#ask-status', (el: Element) => el.textContent)).toMatch(/^ChatGPT was opened in a new tab/);
            await library.click('#search-start');
            await until(() => library.$eval('#ask', (el: HTMLElement) => el.hidden), true);
            expect(errors).toEqual([]);
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    }, 60000);

    it('leads from the library to the message, in the open tab or a new one', async () => {
        await setStorage({ '-c-alpha:a-a3': { starred: true } });
        await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
        await open('/c/alpha');
        await until(async () => (await texts()).length, ALPHA.length, 8000);
        const { library, failed, results, press } = await openLibrary();
        const tabs = async () => (await browser.pages()).length;
        const inView = () => page.evaluate((sel: string) => {
            const el = document.querySelector(sel);
            const box = el?.getBoundingClientRect();
            return !!box && box.top < innerHeight && box.bottom > 0 && el!.classList.contains('ext-jump-target');
        }, msg('a-a3'));
        try {
            await until(results, ['alpha#a-a3']);
            const before = await tabs();
            await press('alpha#a-a3', 'open');
            await until(inView, true);
            expect(await tabs()).toBe(before);
            await until(() => page.evaluate(() => document.visibilityState), 'visible');

            // Closed: a new tab. It cannot be given the synthetic page before it loads, so load it again
            // with the target still waiting for it.
            await page.close();
            const created = new Promise<any>(resolve => browser.once('targetcreated', resolve));
            await press('alpha#a-a3', 'open');
            const target = await created;
            expect(target.url() === '' || target.url() === 'about:blank' || target.url().startsWith('https://chatgpt.com/c/alpha')).toBe(true);
            await prepare(await target.page());
            await page.goto('https://chatgpt.com/c/alpha');
            await until(inView, true, 8000);
            expect(failed).toEqual([]);
        } finally {
            await library.close();
        }
    });

    it('two tabs change the same message without losing anything', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        const first = page;
        await click(`${msg('a-a1')} .ext-note`);
        await until(() => page.evaluate(`!!${FIND}('.ext-note-editor')`), true);
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        await sleep(300);
        await click(`${msg('a-a1')} .ext-focus-button`);
        await until(async () => (await mark('alpha', 'a-a1'))?.starred, true);
        await page.close();
        page = first;
        await page.bringToFront();
        await page.keyboard.type('typed before the star');
        await click('.ext-note-save');
        await until(async () => (await mark('alpha', 'a-a1'))?.note, 'typed before the star');
        expect((await mark('alpha', 'a-a1')).starred).toBe(true);
        await until(() => text(`${msg('a-a1')} .ext-focus-button`), '★');
    });

    /** The icon as it is for the page's tab: badge and tooltip. */
    const icon = () => options.evaluate(async () => {
        const { tabs, action } = (globalThis as any).chrome;
        const tabId = (await tabs.query({ active: true, currentWindow: true }))[0].id;
        return [await action.getBadgeText({ tabId }), await action.getTitle({ tabId })];
    });
    /** The popup in a tab of its own, told that the page's tab is the active one. */
    const openPopup = async () => {
        await page.bringToFront();
        const tabId = await options.evaluate(async () => (await (globalThis as any).chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
        const popup = await browser.newPage();
        await popup.evaluateOnNewDocument((id: number) => {
            const { tabs } = (globalThis as any).chrome;
            tabs.query = async () => [{ id }];
            navigator.clipboard.writeText = async text => { (globalThis as any).copied = text; };
            const create = URL.createObjectURL;
            URL.createObjectURL = (blob: Blob) => { (globalThis as any).saved = blob; return create(blob); };
        }, tabId);
        await popup.goto(`chrome-extension://${extensionId}/options/popup.html`);
        return popup;
    };

    it('says on the icon and in the popup when the site has changed, keeps the marks, and recovers', async () => {
        await setStorage({ '-c-alpha:a-a1': { starred: true } });
        await open('/c/alpha?changed');
        await sleep(3000);
        expect((await icon())[0]).toBe('');
        await until(async () => (await icon())[0], '!', 12000);
        expect((await icon())[1]).toContain('ChatGPT seems to have changed its page');
        expect(await messagesWithToolbar()).toEqual([]);
        expect((await mark('alpha', 'a-a1')).starred).toBe(true);
        const popup = await openPopup();
        await until(() => popup.$eval('#status', (el: Element) => el.textContent), "ChatGPT: something doesn't work.");
        expect(await popup.$$eval('#problems .warn', (els: Element[]) => els.length)).toBe(1);
        await popup.close();
        await page.bringToFront();
        await page.evaluate(() => document.querySelectorAll('[data-by]').forEach(el =>
            el.setAttribute('data-message-author-role', el.getAttribute('data-by')!)));
        await until(messagesWithToolbar, ALPHA);
        await until(async () => (await icon())[0], '');
        expect(errors).toEqual([]);
    });

    it('copies the structure and saves the page from the popup, both without its text', async () => {
        await open('/c/alpha');
        await until(messagesWithToolbar, ALPHA);
        const words: string[] = await page.evaluate(() => Array.from(document.querySelectorAll('[data-message-id]'))
            .flatMap(el => (el as HTMLElement).innerText.match(/[a-z]{6,}/gi) || []));
        expect(words.length).toBeGreaterThan(5);
        const popup = await openPopup();
        await until(() => popup.$eval('#status', (el: Element) => el.textContent), 'ChatGPT: everything works.');
        await popup.click('#copy-structure');
        await until(() => popup.$eval('#done', (el: Element) => el.textContent), 'Copied. Nothing was sent.');
        const structure: string = await popup.evaluate(() => (globalThis as any).copied);
        await popup.click('#save-page');
        await until(() => popup.$eval('#done', (el: Element) => el.textContent), 'Saved. Nothing was sent.');
        const saved: string = await popup.evaluate(() => (globalThis as any).saved.text());
        await popup.close();
        expect(structure).toContain('data-message-author-role=assistant');
        const body = saved.slice(saved.indexOf('<body'));
        expect(body.match(/data-message-author-role="/g)).toHaveLength(ALPHA.length);
        expect(saved).not.toContain('tagalyst-overlay-host');
        const bare = body.replace(/<[^>]*>/g, ' ');
        expect(bare.match(/[a-wyz]/gi)).toBeNull();
        expect(errors).toEqual([]);
    });

    it('saves a page of a site it does not know, after a click on the icon', async () => {
        page = await browser.newPage();
        await page.setRequestInterception(true);
        page.on('request', (req: any) => req.respond({
            status: 200, contentType: 'text/html',
            headers: { 'content-security-policy': "default-src 'none'; require-trusted-types-for 'script'; trusted-types none" },
            body: '<title>Zanzibar - Claude</title><main><div data-testid="user-message">Zanzibar</div></main>',
        }));
        await page.goto('https://claude.ai/chat/1');
        await page.bringToFront();
        const opened = browser.waitForTarget((target: any) => target.url().endsWith('/options/popup.html'), { timeout: 8000 });
        await page.triggerExtensionAction((await browser.extensions()).get(extensionId));
        const popup = await (await opened).asPage();
        await until(() => popup.$eval('#report', (el: HTMLElement) => el.hidden), false);
        await popup.evaluate(() => {
            URL.createObjectURL = (blob: Blob) => { (globalThis as any).saved = blob; return '#'; };
        });
        for (let i = 0; i < 2; i++) {
            await popup.evaluate(() => { document.getElementById('done')!.textContent = ''; document.getElementById('save-page')!.click(); });
            await until(() => popup.$eval('#done', (el: Element) => el.textContent), 'Saved. Nothing was sent.');
        }
        const saved: string = await popup.evaluate(() => (globalThis as any).saved.text());
        expect(saved).toContain('<title>Xxxxxxxx - Claude</title>');
        expect(saved).toContain('<div data-testid="user-message">Xxxxxxxx</div>');
        expect(saved).toContain('charset="utf-8"');
    });

    it('the console script copies the structure of a page the extension does not know, also under Trusted Types', async () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        require('child_process').execFileSync('node', [path.join(ROOT, 'scripts/capture-script.js')]);
        page = await browser.newPage();
        await page.setRequestInterception(true);
        page.on('request', (req: any) => req.respond({
            status: 200, contentType: 'text/html',
            headers: { 'content-security-policy': "require-trusted-types-for 'script'; trusted-types none" },
            body: '<title>Zanzibar - Gemini</title><main><user-query data-turn="user">Zanzibar</user-query></main>',
        }));
        await page.goto('https://gemini.google.com/app/1');
        await page.evaluate(() => {
            URL.createObjectURL = (blob: Blob) => { (globalThis as any).saved = blob; return '#'; };
        });
        await page.evaluate(fs.readFileSync(path.join(ROOT, 'dist/capture-page.js'), 'utf8'));
        const saved: string = await page.evaluate(() => (globalThis as any).saved.text());
        expect(saved).toContain('<title>Xxxxxxxx - Gemini</title>');
        expect(saved).toContain('<user-query data-turn="user">Xxxxxxxx</user-query>');
    });

    it('puts the title bar in the page header, never into an answer with a heading', async () => {
        await open('/c/long?late=1500');
        await until(() => page.evaluate(`!!${FIND}('#ext-thread-meta')`), true, 15000);
        expect(await page.evaluate(() => !!document.querySelector('[data-message-id] #ext-thread-meta'))).toBe(false);
        await until(() => page.evaluate(() => !!document.querySelector('main header #ext-thread-meta')), true);
    });

    describe('with the page structure of autumn 2026', () => {
        const uuid = (n: number, role: string) => `00000000-0000-4000-8000-${role === 'user' ? '1' : '2'}${String(n).padStart(11, '0')}`;
        const scrollTo = (ratio: number) => page.evaluate((r: number) => {
            const el = document.querySelector('[data-app-action-timeline-scroll]')!;
            const range = el.scrollHeight - el.clientHeight;
            el.scrollTop = getComputedStyle(el).flexDirection === 'column-reverse' ? -(1 - r) * range : r * range;
        }, ratio);
        const units = () => page.evaluate(() => {
            const all = Array.from(document.querySelectorAll('[data-chatgpt-search-unit-key]'));
            return { all: all.length, tools: all.filter(el => el.querySelectorAll('.ext-toolbar-row').length === 1).length };
        });
        const allHaveToolbars = async () => { const u = await units(); return u.all > 0 && u.all === u.tools; };

        it('shows title bar, toolbars, sidebar labels and overview, with stars saved under the same ids', async () => {
            await setStorage({
                [`-c-virtual:${uuid(400, 'assistant')}`]: { starred: true },
                '__tagalyst_thread__virtual': { starred: true },
            });
            await open('/c/virtual?layout=2026');
            await until(allHaveToolbars, true);
            await until(() => page.evaluate(() => document.querySelectorAll('.ext-starred').length), 1);
            await until(() => page.evaluate(() => !!document.querySelector('header #ext-thread-meta')), true);
            await until(() => page.evaluate(() => (document.querySelector('nav [data-ext="labels"]')?.textContent || '')[0]), '★');
            const bar = await ruler();
            expect(bar.top).toBeGreaterThanOrEqual(0);
            expect(bar.bottom).toBeLessThanOrEqual(900);
            expect(Math.abs(bar.view.top + bar.view.height - (bar.bottom - bar.top))).toBeLessThan(4);
            expect(bar.stars.length).toBe(1);
            // The start of the chat is not loaded: no invented numbers.
            expect(await text('.ext-thread-meta-length')).toMatch(/^\d+\+ prompts$/);
            expect(await page.evaluate(() => document.querySelectorAll('.ext-pair-number').length)).toBe(0);
            expect(errors).toEqual([]);
        });

        it('knows chats by title when the sidebar has no links', async () => {
            await setStorage({
                '__tagalyst_thread__virtual': { starred: true },
                '__tagalyst_thread__x': { starred: true, title: 'twin' },
                '__tagalyst_thread__y': { starred: true, title: 'twin' },
                '__tagalyst_thread__z': { tags: ['t'], title: 'other chat title' },
            });
            await open('/c/virtual?layout=2026&nolinks=1');
            await until(() => text('.ext-thread-meta-name'), 'virtual title');
            const rows = () => page.evaluate(() => Array.from(document.querySelectorAll('nav[aria-label="History"] > div'))
                .map(el => el.textContent!.replace(/\(\d+\)$/, '')));
            await until(rows, ['virtual title★', 'twin', 'other chat titlet']);
            await sleep(1000);
            expect(await rows()).toEqual(['virtual title★', 'twin', 'other chat titlet']);
            expect(errors).toEqual([]);
        });

        it('has every message tool: tags, notes, highlights, search, collapse, shortcuts, focus export', async () => {
            const user = uuid(398, 'user');
            const answer = uuid(398, 'assistant');
            const q = `[data-chatgpt-search-message-ids="${user}"]`;
            const a = '[data-chatgpt-search-unit-key="turn-398:assistant"]';
            const saved = (id: string) => mark('virtual', id);
            await open('/c/virtual?layout=2026');
            await until(allHaveToolbars, true);
            await scrollTo(1);
            await sleep(1200); // the page header is replaced until then

            await click(`${q} .ext-tag`);
            await until(() => page.evaluate(`!!${FIND}('.ext-tag-editor')`), true);
            await page.keyboard.type('foo');
            await click('.ext-tag-editor-save');
            await until(async () => (await saved(user))?.tags, ['foo']);
            await until(() => text('.ext-tag-list'), 'foo1');

            await click(`${a} .ext-note`);
            await until(() => page.evaluate(`!!${FIND}('.ext-note-editor')`), true);
            await page.keyboard.type('my note');
            await click('.ext-note-save');
            await until(async () => (await saved(answer))?.note, 'my note');

            const word = await page.evaluate(async (sel: string) => {
                document.querySelector(`${sel} p`)!.scrollIntoView({ block: 'center' });
                await new Promise(r => setTimeout(r, 300));
                const r = document.querySelector(`${sel} p`)!.getBoundingClientRect();
                return { x: r.left + 10, y: r.top + r.height / 2 };
            }, a);
            await page.mouse.click(word.x, word.y, { count: 2 });
            await until(() => page.evaluate(`!!${FIND}('.ext-highlight-menu-btn')?.getBoundingClientRect().width`), true);
            await click('.ext-highlight-menu-btn');
            await until(async () => (await saved(answer))?.highlights?.map((h: any) => h.text), ['Answer']);

            await click(`${a} .ext-collapse`);
            const isCollapsed = () => page.evaluate((sel: string) => document.querySelector(sel)!.classList.contains('ext-collapsed'), a);
            await until(isCollapsed, true);
            await click(`${a} .ext-collapse`);
            await until(isCollapsed, false);

            await click('.ext-search-input');
            await page.keyboard.type('Question 398');
            await until(() => text('.ext-search-count'), '1 result');
            await page.keyboard.down('Control');
            await page.keyboard.press('a');
            await page.keyboard.up('Control');
            await page.keyboard.press('Backspace');
            await page.evaluate(`${FIND}('.ext-search-input').blur()`);

            // Nothing marked: say so, and leave the clipboard alone.
            await page.evaluate(() => navigator.clipboard.writeText('before'));
            await click('#ext-export-starred');
            await until(() => text('#ext-notice'), 'Nothing copied: no message is marked. Star some, choose a tag or search first.');
            expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('before');

            await click(`${a} .ext-focus-button`);
            await until(() => page.evaluate(() => document.querySelectorAll('.ext-starred').length), 1);
            await until(async () => (await saved(answer))?.starred, true);
            await page.keyboard.down('Control');
            await page.keyboard.down('Alt');
            await page.keyboard.press('KeyC');
            await page.keyboard.up('Alt');
            await page.keyboard.up('Control');
            await until(async () => /Answer 398/.test(await page.evaluate(() => navigator.clipboard.readText())), true);
            const copied: string = await page.evaluate(() => navigator.clipboard.readText());
            expect(copied).not.toContain('Answer 397');
            expect(copied).toMatch(/^### Prompt\n/); // no number: the start of the chat is not loaded

            // The star counts also after its message was unloaded.
            await scrollTo(0.5);
            await until(() => page.evaluate((sel: string) => !!document.querySelector(sel), a), false);
            await sleep(300);
            expect(await text('#ext-jump-star-next')).toBe('★↓');

            // On a dark page, text on our light surfaces stays dark.
            await page.evaluate(() => { document.body.style.color = 'rgb(255, 255, 255)'; });
            for (const sel of ['.ext-thread-meta-name', '#ext-page-controls', '.ext-top-label']) {
                expect(await page.evaluate(`getComputedStyle(${FIND}('${sel}')).color`)).not.toBe('rgb(255, 255, 255)');
            }
            expect(await page.evaluate(() => getComputedStyle(document.querySelector('.ext-message-length')!).color)).toBe('rgb(255, 255, 255)');
            expect(errors).toEqual([]);
        });

        it('remembers messages the page has unloaded', async () => {
            await setStorage({ [`-c-virtual:${uuid(400, 'assistant')}`]: { starred: true } });
            await open('/c/virtual?layout=2026&n=60');
            await until(allHaveToolbars, true);
            // Read upwards to the start, as a person would.
            for (let r = 1; r >= 0; r -= 0.02) { await scrollTo(r); await sleep(170); }
            await scrollTo(0);
            await until(() => text('.ext-thread-meta-length'), '60 prompts');
            await until(() => text('.ext-pair-number'), '1.');
            await until(async () => (await ruler()).view.top < 4, true);
            const bar = await ruler();
            const height = bar.bottom - bar.top;
            for (const { y, n } of bar.labels) expect(Math.abs(y / height - n / 60)).toBeLessThan(0.04);
            await click('#ext-export-all');
            await sleep(300);
            const md: string = await page.evaluate(() => navigator.clipboard.readText());
            expect((md.match(/^### \d+\. Prompt$/gm) || []).length).toBe(60);
            expect((md.match(/^### \d+\. Response$/gm) || []).length).toBe(60);
            expect(md).toContain('Question 60\n  indented');
            expect(errors).toEqual([]);
        });

        it('loads the whole chat before copying it, and returns to where it was', async () => {
            // Positions must be known without the overview.
            await setStorage({ __tagalyst_config: { overviewEnabled: false } });
            await open('/c/virtual?layout=2026&n=60');
            await until(allHaveToolbars, true);
            // The page's title bar comes late and moves everything down.
            await until(() => page.evaluate(() => !!document.querySelector('header')), true);
            await scrollTo(0.8);
            await sleep(500);
            const place = () => page.evaluate(() => {
                const el = Array.from(document.querySelectorAll('.turn')).find(turn => turn.getBoundingClientRect().bottom > 100)!;
                return [(el as HTMLElement).dataset.turnKey, Math.round(el.getBoundingClientRect().top / 10)];
            });
            const before = await place();
            await click('#ext-export-all');
            await until(async () => /^Copied 120 messages/.test(await text('#ext-notice') || ''), true, 20000);
            const md: string = await page.evaluate(() => navigator.clipboard.readText());
            const numbers = Array.from(md.matchAll(/^Question (\d+)$/gm)).map(m => Number(m[1]));
            expect(numbers).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
            expect(md.match(/^Answer \d+$/gm)).toHaveLength(60);
            await until(place, before);
            expect(errors).toEqual([]);
        });

        it('scrolls from the library to a message that is not loaded, and gives up when it is gone', async () => {
            await open('/c/virtual?layout=2026&n=120');
            await until(allHaveToolbars, true);
            const jump = (target: object) => options.evaluate(async (t: any) => {
                const { tabs } = (globalThis as any).chrome;
                const [tab] = await tabs.query({ url: 'https://chatgpt.com/*' });
                return tabs.sendMessage(tab.id, { type: 'tagalyst.jump', target: t });
            }, target);
            const wanted = '[data-chatgpt-search-unit-key="turn-12:assistant"]';
            const ranks = Object.fromEntries(Array.from({ length: 240 }, (_, i) =>
                [uuid(Math.floor(i / 2) + 1, i % 2 ? 'assistant' : 'user'), i - 23]));
            const shown = () => page.evaluate((sel: string) => {
                const box = document.querySelector(`${sel}.ext-jump-target`)?.getBoundingClientRect();
                return !!box && box.top >= 0 && box.top < innerHeight;
            }, wanted);
            await jump({ keys: [uuid(12, 'assistant')], ranks });
            await until(shown, true, 10000);
            // Also without knowing any neighbours: from the end upwards.
            await scrollTo(1);
            await sleep(3500);
            await jump({ keys: [uuid(100, 'assistant')], ranks: {} });
            await until(() => page.evaluate(() => !!document.querySelector('[data-chatgpt-search-unit-key="turn-100:assistant"].ext-jump-target')), true, 10000);
            await jump({ keys: ['gone'], ranks: { [uuid(100, 'user')]: -1, [uuid(100, 'assistant')]: 1 } });
            await until(async () => /not in the chat any more/.test(await text('#ext-notice') || ''), true, 5000);
            expect(errors).toEqual([]);
        });

        const simulate = async (id: string, options: string) => {
            page = await browser.newPage();
            await page.setViewport({ width: 1280, height: 900 });
            errors = [];
            page.on('pageerror', (err: Error) => errors.push(String(err)));
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const simulator = require('../../scripts/simulate.js');
            await simulator.serve(page, simulator.page('chatgpt'));
            await page.goto(`https://chatgpt.com/c/${id}?${options}`);
            await until(allHaveToolbars, true);
            await sleep(500);
        };

        it('simulator: numbers the overview after one loading, keeps them, and never moves the marks', async () => {
            await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
            await simulate('sim', 'n=50&batch=10');
            expect((await ruler()).labels).toEqual([]);
            await click('.ext-overview-load');
            await until(() => text('#ext-notice'), 'The chat has 50 prompts. Their numbers are kept for the next visit.', 20000);
            const labels = (await ruler()).labels;
            expect(labels.length).toBeGreaterThan(20);
            // What the notice says is true: the tab could be closed right now.
            const kept: any[] = (await texts()).filter(t => t.chat === 'chat:chatgpt:sim');
            expect(kept.length).toBe(100);
            expect(kept.filter(t => t.start).length).toBe(1);
            // Where each prompt really is, now that the site has shown them all.
            const real: number[] = await page.evaluate(`(() => {
                const heights = Array.from({ length: 50 }, (_, i) => panes.get('sim').measured.get(i));
                const all = heights.reduce((a, b) => a + b);
                let sum = 0;
                return heights.map(h => (sum += h) - h).map(at => at / all);
            })()`);
            expect(real.every(at => at >= 0)).toBe(true);
            await page.close();

            await simulate('sim', 'n=50&batch=10');
            await until(() => text('.ext-thread-meta-length'), '50 prompts');
            const before = await ruler();
            expect(before.labels.length).toBeGreaterThan(20);
            // The library knows the layout, before the site has loaded more than the end.
            const off = before.labels.map(({ y, n }: { y: number; n: number }) => Math.abs(y / (before.bottom - before.top) - real[n - 1]));
            if (process.env.SHOTS) console.info('overview off by', Math.max(...off));
            expect(Math.max(...off)).toBeLessThan(0.02);
            expect(before.view.top + before.view.height).toBeGreaterThan((before.bottom - before.top) * 0.95);
            // Older parts arrive and heights are corrected.
            for (let i = 0; i < 12; i++) {
                await page.evaluate(() => { document.querySelector('.scroller')!.scrollTop -= 800; });
                await sleep(250);
            }
            expect((await ruler()).labels).toEqual(before.labels);
            expect((await ruler()).view.top).toBeLessThan(before.view.top - 20);
            expect(errors).toEqual([]);
        }, 60000);

        it('simulator: collapses and expands also what is not loaded, in place', async () => {
            await simulate('fold', 'n=40');
            const open = () => page.evaluate(() => {
                const all = Array.from(document.querySelectorAll<HTMLElement>('[data-chatgpt-search-unit-key]'));
                const seen = all.find(el => el.getBoundingClientRect().bottom > 120);
                return { open: all.filter(el => !el.classList.contains('ext-collapsed')).length, all: all.length, at: seen?.dataset.chatgptSearchUnitKey };
            });
            await scrollTo(0.5);
            await sleep(600);
            const { at } = await open();
            await click('#ext-collapse-all');
            // The site fills the free room in several steps.
            await until(async () => { const { open: n, at: now } = await open(); return [n, now]; }, [0, at]);
            await sleep(2600);
            expect(await open()).toMatchObject({ open: 0, at });
            // Its text can be read, not only its toolbar.
            expect(await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.ext-collapsed [data-user-message-bubble]')).every(el =>
                el.getBoundingClientRect().top + 15 < el.closest('.ext-collapsed')!.getBoundingClientRect().bottom))).toBe(true);
            await scrollTo(0.2);
            await sleep(600);
            await until(async () => (await open()).open, 0);
            await click('#ext-expand-all');
            await sleep(2600);
            await scrollTo(0.6);
            await sleep(600);
            await until(async () => { const s = await open(); return s.all > 0 && s.open === s.all; }, true);
            // Nothing marked: say so instead of doing nothing.
            await click('#ext-collapse-unstarred');
            await until(() => text('#ext-notice'), 'No message is marked. Star some, choose a tag or search first.');
            expect(errors).toEqual([]);
        });

        it('simulator: never mixes the chats that the page keeps', async () => {
            await options.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'texts.clear' }));
            await simulate('one', 'n=8&lag=900');
            const prompts = async (id: string): Promise<string[]> => (await texts())
                .filter(t => t.chat === `chat:chatgpt:${id}` && t.role === 'user').map(t => t.text.match(/in (\w+) about/)[1]);
            await until(async () => (await prompts('one')).length > 0, true, 8000);
            await page.click('nav a[href="/c/other"]');
            await until(() => page.evaluate(() => document.querySelectorAll('main').length), 2);
            await until(async () => (await prompts('other')).length > 0, true, 8000);
            // Back: the first pane is shown again, the other one hidden.
            await page.click('nav a[href="/c/one"]');
            await sleep(4000);
            expect(await page.evaluate(`${FIND}('.ext-thread-meta-name').textContent`)).toBe('one title');
            await scrollTo(0);
            await sleep(4000);
            expect(new Set(await prompts('one'))).toEqual(new Set(['one']));
            expect(new Set(await prompts('other'))).toEqual(new Set(['other']));
            expect(errors).toEqual([]);
        }, 60000);

        it('simulator: the title bar floats beside the title, and nothing covers text or header', async () => {
            await simulate('place', 'n=8');
            await sleep(600);
            const box = (sel: string) => page.evaluate(`(() => { const r = ${FIND}('${sel}').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
            const [title, bar, share, ruler, message, panel] = await Promise.all([
                '[data-chat-title-menu]', '#ext-thread-meta', '[data-chat-share-button]', '#ext-overview-ruler', '[data-chatgpt-search-unit-key]', '#ext-top-panels'].map(box));
            expect(bar.left).toBeGreaterThan(title.right);
            expect(bar.right).toBeLessThan(share.left);
            expect(bar.bottom).toBeLessThanOrEqual(52);
            expect(ruler.top).toBeGreaterThanOrEqual(52);
            expect(ruler.right).toBeLessThan(message.left);
            expect(panel.top).toBeGreaterThan(share.bottom);
            // Narrow: the text gives way.
            await page.setViewport({ width: 900, height: 900 });
            await sleep(600);
            expect((await box('#ext-overview-ruler')).right).toBeLessThan((await box('[data-chatgpt-search-unit-key]')).left);
        });

        it('simulator: offers a button when the browser refuses the clipboard', async () => {
            await simulate('copy', 'n=6');
            const session = await page.createCDPSession();
            await session.send('Browser.setPermission', { permission: { name: 'clipboard-write' }, setting: 'denied', origin: 'https://chatgpt.com' });
            await click('#ext-export-all');
            await until(async () => /^The text is ready\./.test(await text('#ext-notice') || ''), true, 15000);
            await session.send('Browser.setPermission', { permission: { name: 'clipboard-write' }, setting: 'granted', origin: 'https://chatgpt.com' });
            await click('#ext-notice button');
            await until(() => text('#ext-notice'), 'Copied 12 messages.');
        });

        it('jumps from the overview to any place', async () => {
            await open('/c/virtual?layout=2026');
            await until(allHaveToolbars, true);
            const bar = await ruler();
            await page.mouse.click(bar.x, bar.top + (bar.bottom - bar.top) * 0.25);
            await sleep(1500);
            const at = await page.evaluate(() => {
                const el = document.querySelector('[data-app-action-timeline-scroll]')!;
                return (el.scrollHeight + el.scrollTop - el.clientHeight / 2) / el.scrollHeight;
            });
            expect(Math.abs(at - 0.25)).toBeLessThan(0.02);
            await until(allHaveToolbars, true);
        });
    });
});
