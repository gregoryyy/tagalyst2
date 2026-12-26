import { snippetStrategies, splitSnippets } from '../test-exports';

const cut = async (text: string, size = 60) =>
    (await splitSnippets(text, { snippetStrategy: 'logic', snippetSize: size })).map(({ start, end }: any) => text.slice(start, end));

describe('logical snippets', () => {
    it('joins short paragraphs, and starts anew at a heading, which stays with its text', async () => {
        const text = '# Title\n\n## Part\n\nOne.\n\nTwo.\n\n## Next\n\n- a\n- b';
        expect(await cut(text)).toEqual(['# Title\n\n## Part\n\nOne.\n\nTwo.', '## Next\n\n- a\n- b']);
    });

    it('never cuts code, formulas or tables, also with empty lines and fences inside', async () => {
        const code = `\`\`\`\`js\n${'line();\n\n'.repeat(20)}\`\`\`\n\`\`\`\``;
        const math = `$$\n${'x + '.repeat(40)}\n\ny\n$$`;
        const table = `| a | b |\n| --- | --- |\n${'| 1 | 2 |\n'.repeat(20)}`.trim();
        expect(await cut(['Before.', code, math, '\\[ z \\]', table, 'After.'].join('\n\n'))).toEqual(['Before.', code, math, '\\[ z \\]', table, 'After.']);
    });

    it('cuts long paragraphs between words, and loses nothing', async () => {
        const text = `# Long\n\n${'some words here '.repeat(30).trim()}\n\nEnd.`;
        const parts = await cut(text);
        expect(parts.length).toBeGreaterThan(5);
        expect(parts[0]).toMatch(/^# Long\n\nsome words/);
        expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(text.replace(/\s+/g, ' '));
    });

    it.each(['', '\n\n', '```js\nnot closed', '$$', '#', '$$ x $$'])('copes with %j', async text => {
        expect((await cut(text)).join('')).toBe(text.trim());
    });

    it('has a name for every way', () => {
        Object.values<any>(snippetStrategies).forEach(({ label }) => expect(label).toBeTruthy());
    });
});
