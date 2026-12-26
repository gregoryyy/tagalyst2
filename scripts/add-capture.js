/**
 * Prepares a page saved with "Save page without its text" for the repository, which is public.
 * node scripts/add-capture.js <saved page or structure> <target file>
 * Needs PUPPETEER_EXECUTABLE_PATH: Chromium or Chrome for Testing.
 *
 * - Mixes the filler words, so that neither the order of word lengths nor names keep their shape.
 * - Removes attributes that tell something about the visitor, and the names of projects in addresses.
 * - Reduces the site's stylesheets to the layout rules that apply to this page.
 * Read the result before you commit it.
 */
const fs = require('fs');
const path = require('path');

const LAYOUT = /^(--.+|display|position|inset.*|top|right|bottom|left|overflow.*|float|clear|clip.*|visibility|contain.*|content-visibility|z-index|(min-|max-)?(width|height|inline-size|block-size)|box-sizing|aspect-ratio|flex.*|grid.*|order|gap|row-gap|column-gap|align-.*|justify-.*|place-.*|margin.*|padding.*|border(-(top|right|bottom|left))?-width|font(-size|-weight|-family)?|line-height|white-space|word-break|overflow-wrap|text-overflow|table-layout|border-collapse|transform|translate|scrollbar-.*|scroll-(padding|margin).*)$/;

const mixer = texts => {
    const words = texts.flatMap(text => text.match(/[xX]{2,}/g) || []);
    for (let i = words.length - 1; i > 0; i--) {
        const k = Math.floor(Math.random() * (i + 1));
        [words[i], words[k]] = [words[k], words[i]];
    }
    return text => text.replace(/[xX]{2,}/g, () => words.pop());
};
const VISITOR = 'ved|hveid|gtm-[\\w-]*|ogsr-[\\w-]*|[\\w-]*-country|[\\w-]*-build-[\\w-]*|build[\\w-]*|git-hash|version|[\\w-]*extension-status|gramm';
const anonymous = text => text
    .replace(new RegExp(`\\[data-(${VISITOR})=[^\\]]*\\]`, 'g'), '')
    .replace(/(g-p-id(?:\d+|N))-[\w-]+/g, '$1-xxxxxx')
    .replace(/[xX.]+@[xX.]+/g, 'xxxx@xxxx.xxx')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}]\uFE0F?/gu, 'x');

/** Runs in the page. */
function reduce(layout, visitor) {
    const personal = new RegExp(`^data-(${visitor})$`);
    const wanted = new RegExp(layout);
    document.querySelectorAll('*').forEach(el => {
        for (const { name } of [...el.attributes]) {
            if (personal.test(name)) el.removeAttribute(name);
        }
        if (el.getAttribute('aria-description')?.startsWith('Project')) el.setAttribute('aria-description', 'Project');
    });
    const declarations = text => {
        const parts = [];
        let depth = 0, quote = '', from = 0;
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (quote) { if (c === quote) quote = ''; continue; }
            if (c === '"' || c === "'") quote = c;
            else if (c === '(') depth++;
            else if (c === ')') depth--;
            else if (c === ';' && !depth) { parts.push(text.slice(from, i)); from = i + 1; }
        }
        return [...parts, text.slice(from)].map(part => part.trim()).filter(part => wanted.test(part.split(':')[0].trim()) || part.startsWith('--'));
    };
    const applies = selector => {
        const plain = selector.replace(/::[\w-]+(\([^)]*\))?/g, '').replace(/:(hover|focus|focus-visible|focus-within|active)\b/g, '');
        try { return !!document.querySelector(plain.trim() || '*'); } catch { return true; }
    };
    const print = (rule, nested) => {
        const inner = rule.cssRules ? [...rule.cssRules].map(child => print(child, nested || !!rule.selectorText)).join('') : '';
        if (rule.selectorText !== undefined) {
            if (!nested && !applies(rule.selectorText)) return '';
            const own = declarations(rule.style.cssText);
            return own.length || inner ? `${rule.selectorText}{${own.join(';')}${own.length && inner ? ';' : ''}${inner}}\n` : '';
        }
        if (rule.cssRules && !/^@(-webkit-)?keyframes/.test(rule.cssText)) return inner ? `${rule.cssText.slice(0, rule.cssText.indexOf('{'))}{${inner}}\n` : '';
        if (rule.constructor.name === 'CSSNestedDeclarations') return `${declarations(rule.style.cssText).join(';')};`;
        return /^@(property|layer)/.test(rule.cssText) ? `${rule.cssText}\n` : '';
    };
    const style = document.querySelector('style');
    let css = [...style.sheet.cssRules].map(rule => print(rule, false)).join('');
    // Variables that nothing uses any more. Dropping one can free others.
    for (let size = 0; size !== css.length;) {
        size = css.length;
        const used = new Set([...`${css}${document.body.outerHTML}`.matchAll(/var\(\s*(--[\w-]+)/g)].map(m => m[1]));
        css = css.replace(/(?<=[{;])\s*(--[\w-]+):[^;{}]*(;|(?=\}))/g, (all, name) => (used.has(name) ? all : ''))
            .replace(/@property (--[\w-]+) \{[^}]*\}\n?/g, (all, name) => (used.has(name) ? all : ''))
            .replace(/[^{};\n]+\{\s*\}\n?/g, '');
    }
    style.textContent = css;
    return document.documentElement.outerHTML;
}

async function main([from, to]) {
    let source = fs.readFileSync(from, 'utf8');
    if (!source.startsWith('<!DOCTYPE')) {
        source = anonymous(source);
        source = mixer([source])(source);
    } else {
        // Marks of Angular's styles; pages saved before 0.8.6 have them in the rules but not on the elements.
        // Rules with nothing but a mark are lost, since they would now fit everything.
        if (!/<\w[^>]* _ng(content|host)/.test(source.slice(source.indexOf('</style>')))) {
            source = source.replace(/(?<=[\w\])-])\[_ng(content|host)[\w-]*\]/g, '').replace(/\[_ng(content|host)[\w-]*\]/g, '[data-lost]');
        }
        const [, comment] = source.match(/^<!DOCTYPE html>\n(<!--.*?-->)/);
        const browser = await require('puppeteer-core').launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH, args: ['--no-sandbox'] });
        const page = await browser.newPage();
        await page.setOfflineMode(true);
        await page.setContent(source);
        const html = await page.evaluate(reduce, LAYOUT.source, VISITOR);
        await browser.close();
        const at = html.indexOf('</style>');
        const [head, body] = [html.slice(0, at), anonymous(html.slice(at))];
        // Text, and the attributes that are texts.
        const texts = /(?<=>)[^<]+|(?<= (?:title|alt|placeholder|aria-label|aria-description|data-tip|data-cds-row-title|data-morph-key|data-math|data-placeholder)=")[^"]+/g;
        const mix = mixer(body.match(texts));
        source = `<!DOCTYPE html>\n${anonymous(comment)}\n${head}${body.replace(texts, mix)}\n`;
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, source);
    console.log(`${to}: ${Math.round(source.length / 1000)} kB`);
}

main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exit(1); });
