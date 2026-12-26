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

/** A copy of the built extension that may run on all sites. Chrome has to ask for the optional ones otherwise. */
function everywhere() {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'tagalyst-everywhere-'));
    ['content', 'options', 'icons'].forEach(name => fs.cpSync(path.join(ROOT, name), path.join(copy, name), { recursive: true }));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    manifest.host_permissions.push(...manifest.optional_host_permissions);
    delete manifest.optional_host_permissions;
    fs.writeFileSync(path.join(copy, 'manifest.json'), JSON.stringify(manifest));
    process.on('exit', () => fs.rmSync(copy, { recursive: true, force: true }));
    return copy;
}

/** Answers every request to the site itself; nothing reaches the real one. */
async function serve(tab, { definition, html }, headers = {}) {
    await tab.setRequestInterception(true);
    tab.on('request', request => {
        if (!request.url().startsWith(definition.origin)) return request.url().startsWith('chrome') ? request.continue() : request.abort();
        if (request.resourceType() !== 'document') return request.respond({ status: 204, body: '' });
        return request.respond({ status: 200, contentType: 'text/html', headers, body: html });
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
    await browser.installExtension(everywhere());
    const [tab] = await browser.pages();
    await serve(tab, simulated);
    await tab.goto(`${simulated.definition.origin}${simulated.definition.path}simulated?${options}`);
}

module.exports = { page, serve, everywhere };
if (require.main === module) main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exit(1); });
