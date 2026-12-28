import { MarkdownSerializer } from '../test-exports';

const md = (html: string) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    return new MarkdownSerializer((el: Element) => (globalThis as any).sitePage.isPreformatted(el)).toMarkdown(root);
};

describe('MarkdownSerializer', () => {
    it('keeps line breaks and indentation of prompts', () => {
        expect(md('<div class="whitespace-pre-wrap">a\n  b\n\nc</div>')).toBe('a\n  b\n\nc');
    });

    it('nests lists so that they parse as nested', () => {
        expect(md('<ol><li>one<ul><li>two</li></ul></li></ol>')).toMatch(/^1\. one\n+ {3}- two$/);
    });

    it('escapes pipes in table cells', () => {
        expect(md('<table><tr><th>h</th></tr><tr><td>a|b</td></tr></table>')).toContain('a\\|b');
    });

    it('fences code that contains fences', () => {
        expect(md('<pre><code>```\nx\n```</code></pre>')).toMatch(/^````[^`]*\n```\nx\n```\n````$/);
        expect(md('<p><code>a`b</code></p>')).toBe('``a`b``');
    });

    it('prefixes nested quotes once per level', () => {
        expect(md('<blockquote><p>a</p><blockquote><p>b</p></blockquote></blockquote>')).toMatch(/^> a\n(>\n)?> > b$/);
    });
});
