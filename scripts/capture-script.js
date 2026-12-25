/**
 * Writes dist/capture-page.js: "Save page without its text" for the DevTools console,
 * for sites the extension does not run on yet. Needs `npm run build`.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const report = fs.readFileSync(path.join(ROOT, 'content/content/services/page-report.js'), 'utf8');
const script = `(() => {
const EXT_ATTR = 'data-ext-owned';
const label = ['Claude', 'Gemini', 'ChatGPT'].find(name => location.host.includes(name.toLowerCase())) || location.host;
const sitePage = { site: { site: location.host, label }, messagesVariant: null };
${report}
const link = document.createElement('a');
link.href = URL.createObjectURL(new Blob([new PageReport().capture()], { type: 'text/html' }));
link.download = 'tagalyst-page.html';
link.click();
})();
`;
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'dist/capture-page.js'), script);
console.log('dist/capture-page.js: paste it into the DevTools console of an open chat.');
