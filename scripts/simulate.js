/**
 * Opens a browser with the built extension on a simulated site.
 * npm run simulate -- [site] [address options, e.g. "n=200&batch=20"]
 * Needs PUPPETEER_EXECUTABLE_PATH: Chromium or Chrome for Testing.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const dir = path.join(ROOT, 'test', 'simulator');

function page(site) {
    const definition = JSON.parse(fs.readFileSync(path.join(dir, 'sites', `${site}.json`), 'utf8'));
    const html = fs.readFileSync(path.join(dir, 'simulator.html'), 'utf8')
        .replace(/\/\*SITE\*\/.*\/\*END\*\//, () => JSON.stringify(definition).replace(/</g, '\\u003c'));
    return { definition, html };
}

/** Answers every request to the site itself; nothing reaches the real one. */
async function serve(tab, { definition, html }) {
    await tab.setRequestInterception(true);
    tab.on('request', request => {
        if (!request.url().startsWith(definition.origin)) return request.url().startsWith('chrome') ? request.continue() : request.abort();
        if (request.resourceType() !== 'document') return request.respond({ status: 204, body: '' });
        return request.respond({ status: 200, contentType: 'text/html', body: html });
    });
}

async function main([site = 'chatgpt', options = 'n=120&batch=20']) {
    const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
    if (!executablePath) throw new Error('Set PUPPETEER_EXECUTABLE_PATH to Chromium or Chrome for Testing');
    const simulated = page(site);
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tagalyst-simulate-'));
    const browser = await require('puppeteer-core').launch({
        executablePath, headless: false, userDataDir, enableExtensions: true, pipe: true, defaultViewport: null,
    });
    browser.on('disconnected', () => fs.rmSync(userDataDir, { recursive: true, force: true }));
    await browser.installExtension(ROOT);
    const [tab] = await browser.pages();
    await serve(tab, simulated);
    await tab.goto(`${simulated.definition.origin}${simulated.definition.path}simulated?${options}`);
}

module.exports = { page, serve };
if (require.main === module) main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exit(1); });
