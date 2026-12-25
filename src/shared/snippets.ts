/// <reference path="./config.ts" />

/** A part of a text, as positions in it. */
type SnippetSpan = { start: number; end: number };

/**
 * Cuts a text into the pieces that are shown and searched. Snippets are always made from the
 * stored text, so a strategy can be changed or added without losing anything. `split` may take
 * its time: a strategy that asks a model returns a promise.
 */
type SnippetStrategy = {
    split(text: string, size: number): SnippetSpan[] | Promise<SnippetSpan[]>;
};

type SnippetConfig = Pick<TagalystConfig, 'snippetStrategy' | 'snippetSize'>;

const snippetStrategies: Record<string, SnippetStrategy> = {
    /** Pieces of at most `size` characters, cut between words where possible. */
    chars: {
        split(text, size) {
            const spans: SnippetSpan[] = [];
            let start = 0;
            while (start < text.length) {
                let end = Math.min(start + size, text.length);
                if (end < text.length) {
                    const window = text.slice(start, end + 1);
                    const space = window.search(/\s\S*$/);
                    if (space > size * 0.8) end = start + space;
                    else if (/[\uD800-\uDBFF]/.test(text[end - 1]) && end - start > 1) end -= 1; // not inside an emoji
                }
                spans.push({ start, end });
                start = end;
                while (start < text.length && /\s/.test(text[start])) start += 1;
            }
            return spans;
        },
    },
};

/** Names the way a snippet was made, to see when it is out of date. */
const snippetMethod = ({ snippetStrategy, snippetSize }: SnippetConfig) => `${snippetStrategy}:${snippetSize}`;

async function splitSnippets(text: string, { snippetStrategy, snippetSize }: SnippetConfig): Promise<SnippetSpan[]> {
    const strategy = snippetStrategies[snippetStrategy] || snippetStrategies.chars;
    return strategy.split(text, Math.max(20, Number(snippetSize) || 300));
}

Object.assign(globalThis as any, { snippetStrategies, snippetMethod, splitSnippets });
