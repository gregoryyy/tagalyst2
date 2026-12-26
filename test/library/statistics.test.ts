import { LibraryStatistics } from '../test-exports';

const of = (...texts: Array<[string, string]>) => LibraryStatistics.ofTexts(texts.map(([role, text]) => ({ role, text })));

describe('LibraryStatistics', () => {
    it('counts prompts, words, code, formulas and drawings', () => {
        expect(of(
            ['user', "Don't fold Größe 3.5 twice"],
            ['assistant', 'Yes.\n\n```js\nconst a = 1;\n```\n\n- a step:\n  ```mermaid\n  graph TD\n  ```\n\nEnergy \\(E = mc^2\\) and\n\n\\[\nx^2\n\\]\n'],
        )).toEqual({ messages: 2, prompts: 1, words: 10, code: 1, formulas: 2, drawings: 1 });
    });

    it('takes code without an end up to the end of the text, and no fences inside', () => {
        expect(of(['assistant', 'One\n````md\n```js\nx\n```\n````\ntwo\n```\nthree'])).toMatchObject({ words: 2, code: 2 });
        expect(of()).toEqual({ messages: 0, prompts: 0, words: 0, code: 0, formulas: 0, drawings: 0 });
    });

    it('counts again only what has changed', async () => {
        const counter = new LibraryStatistics.Counter();
        const text = (updatedAt: number, words: string) => ({ role: 'user', text: words, updatedAt });
        const first = await counter.count(new Map([['a', [text(1, 'one two')]]]), () => true);
        const same = await counter.count(new Map([['a', [text(1, 'one two')]]]), () => true);
        expect(same.get('a')).toBe(first.get('a'));
        expect((await counter.count(new Map([['a', [text(2, 'one')]]]), () => true)).get('a').words).toBe(1);
    });
});
