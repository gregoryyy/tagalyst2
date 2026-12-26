/// <reference path="./search.ts" />

declare const markdownit: any;
declare const katex: any;
declare const mermaid: any;

/**
 * Shows the Markdown of a message, with formulas, Mermaid diagrams and drawings. The text comes
 * from web pages and files: HTML in it stays text, drawings are shown as pictures, in which
 * nothing can run, and nothing is loaded from the internet.
 */
namespace MarkdownView {
    let parser: any = null;
    let mermaidReady: Promise<void> | null = null;
    let diagrams = 0;
    let watcher: IntersectionObserver | null = null;
    const pending = new WeakMap<Element, () => Promise<void>>();

    /** Prompts are plain text, unless they contain a block of code or a formula. */
    const isPlain = (text: string, role: string) => role === 'user' && !/^(```|\$\$|\\\[)/m.test(text);

    export function render(into: HTMLElement, text: string, role: string, terms: string[] = []) {
        if (isPlain(text, role)) {
            into.textContent = text;
            into.classList.add('plain');
        } else {
            into.classList.remove('plain');
            const template = document.createElement('template');
            template.innerHTML = markdown().render(text, { });
            const content = template.content;
            links(content);
            content.querySelectorAll<HTMLElement>('.math').forEach(formula);
            content.querySelectorAll<HTMLElement>('pre > code.language-svg').forEach(code => drawing(code.parentElement!, code.textContent || ''));
            const sources = Array.from(content.querySelectorAll<HTMLElement>('pre > code.language-mermaid'));
            into.replaceChildren(content);
            sources.forEach(code => later(code.parentElement!, () => diagram(code)));
        }
        if (terms.length) markWords(into, terms);
    }

    /** Draws what waits for being scrolled to, for example before printing. */
    export async function finish(root: HTMLElement) {
        await Promise.all(Array.from(root.querySelectorAll('pre')).map(el => pending.get(el)?.()));
    }

    function markdown() {
        if (parser) return parser;
        parser = markdownit({ html: false, linkify: true });
        parser.inline.ruler.before('escape', 'math', inlineMath);
        parser.block.ruler.before('fence', 'math', blockMath, { alt: ['paragraph', 'blockquote', 'list'] });
        const show = (tokens: any[], i: number) =>
            `<${tokens[i].tag} class="math" data-display="${tokens[i].meta}">${parser.utils.escapeHtml(tokens[i].content)}</${tokens[i].tag}>`;
        parser.renderer.rules.math_inline = show;
        parser.renderer.rules.math_block = show;
        return parser;
    }

    function inlineMath(state: any, silent: boolean) {
        const { src, pos } = state;
        const [open, close] = [['$$', '$$'], ['\\(', '\\)'], ['\\[', '\\]'], ['$', '$']].find(([mark]) => src.startsWith(mark, pos)) || [];
        if (!open) return false;
        const from = pos + open.length;
        let end = src.indexOf(close, from);
        while (end > 0 && src[end - 1] === '\\' && close[0] === '$') end = src.indexOf(close, end + 1);
        if (end <= from) return false;
        // "$5 and $6" is about money.
        if (open === '$' && (/\s/.test(src[from]) || /\s/.test(src[end - 1]) || /\d/.test(src[end + 1] || ''))) return false;
        if (!silent) {
            const token = state.push('math_inline', 'span', 0);
            token.content = src.slice(from, end);
            token.meta = open === '$$' || open === '\\[';
        }
        state.pos = end + close!.length;
        return true;
    }

    function blockMath(state: any, startLine: number, endLine: number, silent: boolean) {
        const line = (n: number) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]).trimEnd();
        const first = line(startLine);
        const [open, close] = [['$$', '$$'], ['\\[', '\\]']].find(([mark]) => first.startsWith(mark)) || [];
        if (!open || state.sCount[startLine] - state.blkIndent >= 4) return false;
        let last = startLine;
        const closes = (n: number) => line(n).endsWith(close!) && (n > startLine || first.length >= open.length + close!.length);
        while (!closes(last)) if (++last >= endLine) return false;
        if (silent) return true;
        const token = state.push('math_block', 'div', 0);
        token.content = Array.from({ length: last - startLine + 1 }, (_, i) => line(startLine + i)).join('\n').slice(open.length, -close!.length).trim();
        token.meta = true;
        token.map = [startLine, last + 1];
        state.line = last + 1;
        return true;
    }

    function links(root: DocumentFragment) {
        root.querySelectorAll('a').forEach(link => {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
        });
        root.querySelectorAll('img').forEach(image => {
            if (image.src.startsWith('data:')) return;
            const link = document.createElement('a');
            Object.assign(link, { href: image.src, target: '_blank', rel: 'noopener noreferrer', textContent: `[Image${image.alt ? `: ${image.alt}` : ''}]` });
            if (image.closest('a')) image.replaceWith(link.textContent!);
            else image.replaceWith(link);
        });
    }

    function formula(el: HTMLElement) {
        const source = el.textContent || '';
        try {
            katex.render(source, el, { displayMode: el.dataset.display === 'true', throwOnError: false, trust: false, maxExpand: 500, maxSize: 50 });
        } catch {
            el.textContent = source;
        }
    }

    function picture(source: string): HTMLImageElement | null {
        const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
        if (svg.localName !== 'svg' || svg.querySelector('parsererror')) return null;
        const box = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
        const image = document.createElement('img');
        image.className = 'drawing';
        image.alt = Array.from(svg.querySelectorAll('text')).map(el => el.textContent?.trim()).filter(Boolean).join(', ') || 'Drawing';
        if (box[2] > 0 && box[3] > 0) {
            svg.setAttribute('width', String(box[2]));
            svg.setAttribute('height', String(box[3]));
        }
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
        return image;
    }

    function drawing(block: HTMLElement, source: string) {
        const image = picture(source);
        if (image) block.replaceWith(image);
    }

    function later(block: Element, draw: () => Promise<void>) {
        watcher ||= new IntersectionObserver(entries => entries.forEach(({ isIntersecting, target }) => {
            if (isIntersecting) pending.get(target)?.();
        }), { rootMargin: '400px' });
        pending.set(block, () => {
            pending.delete(block);
            watcher!.unobserve(block);
            return draw();
        });
        watcher.observe(block);
    }

    async function diagram(code: HTMLElement) {
        try {
            mermaidReady ||= new Promise<void>((resolve, reject) => {
                const script = document.createElement('script');
                script.src = 'vendor/mermaid.min.js';
                script.onload = () => resolve();
                script.onerror = () => reject(new Error('Mermaid could not be loaded'));
                document.head.append(script);
            });
            await mermaidReady;
            const dark = matchMedia('(prefers-color-scheme: dark)').matches && !document.body.classList.contains('printing');
            mermaid.initialize({
                startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false,
                flowchart: { htmlLabels: false }, theme: dark ? 'dark' : 'default',
            });
            const { svg } = await mermaid.render(`diagram-${++diagrams}`, code.textContent || '');
            const image = picture(svg);
            if (!image) return;
            image.title = 'Click to see the source';
            const block = code.parentElement!;
            image.addEventListener('click', () => image.replaceWith(block));
            block.addEventListener('click', () => { if (!getSelection()?.toString()) block.replaceWith(image); });
            block.replaceWith(image);
        } catch (err) {
            // Not valid, or cut off: the source stays.
            console.info('[tagalyst] diagram not drawn', err);
        }
    }

    function markWords(root: HTMLElement, terms: string[]) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        while (walker.nextNode()) {
            if (!walker.currentNode.parentElement?.closest('.katex')) nodes.push(walker.currentNode as Text);
        }
        nodes.forEach(node => {
            const spans = LibrarySearch.findAll(node.data, terms);
            if (spans.length) node.replaceWith(...LibrarySearch.highlight(node.data, spans));
        });
    }
}

(globalThis as any).MarkdownView = MarkdownView;
