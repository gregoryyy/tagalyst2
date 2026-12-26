/** Knowledge about a site belongs in src/sites. See doc/SITES.md. */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..');
const ALLOWED = [
    'src/sites/',
    'src/shared/records.ts', // converts keys of old versions, all of them ChatGPT's
    'src/content/services/page-report.ts', // its word list
];
const SITE_KNOWLEDGE = /chat-?gpt|openai|claude|gemini|data-(message|turn|testid|user-message|markdown-text|app-action)|model-switcher|prompt-textarea|textdoc|\/c\/|\/g\/|\bnav\b[ ,'"`]|querySelector\w*(<[^>]*>)?\(['"`](nav|main|header|article|aside)\b/i;

const files = (dir: string): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap(entry => (entry.isDirectory() ? files(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
const code = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

it('keeps site knowledge in src/sites', () => {
    const found = [...files('src'), 'content/content.css', 'options/popup.html']
        .filter(file => !ALLOWED.some(allowed => file.startsWith(allowed)))
        .flatMap(file => code(file).split('\n').filter(line => SITE_KNOWLEDGE.test(line)).map(line => `${file}: ${line.trim()}`));
    expect(found).toEqual([]);
});

it('starts on exactly the hosts that are defined', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { siteDefinitions } = require('../test-exports');
    const hosts = (optional: boolean) => siteDefinitions.filter((site: any) => !!site.optional === optional)
        .flatMap((site: any) => site.hosts.map((host: string) => `https://${host}/*`)).sort();
    expect([...manifest.host_permissions].sort()).toEqual(hosts(false));
    expect([...manifest.content_scripts[0].matches].sort()).toEqual(hosts(false));
    expect([...manifest.optional_host_permissions].sort()).toEqual(hosts(true));
    expect([...manifest.web_accessible_resources[0].matches].sort()).toEqual([...hosts(false), ...hosts(true)].sort());
});
