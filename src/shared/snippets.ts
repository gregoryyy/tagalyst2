/// <reference path="./config.ts" />

/** A part of a text, as positions in it. */
type SnippetSpan = { start: number; end: number };

/**
 * Cuts a text into the pieces that are shown and searched. Snippets are always made from the
 * stored text, so a strategy can be changed or added without losing anything. `split` may take
 * its time: a strategy that asks a model returns a promise.
 */
type SnippetStrategy = {
    label: string;
    split(text: string, size: number): SnippetSpan[] | Promise<SnippetSpan[]>;
};

type SnippetConfig = Pick<TagalystConfig, 'snippetStrategy' | 'snippetSize'>;

const snippetStrategies: Record<string, SnippetStrategy> = {
    /** Pieces of at most `size` characters, cut between words where possible. */
    chars: {
        label: 'By length',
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
    /** Whole paragraphs, lists, tables, code blocks and formulas, up to `size` characters together. */
    logic: {
        label: 'By paragraphs, lists and code blocks',
        split(text, size) {
            const spans: SnippetSpan[] = [];
            let open: SnippetSpan | null = null;
            let afterHeading = false;
            const close = () => { if (open) spans.push(open); open = null; };
            markdownBlocks(text).forEach(({ kind, start, end }) => {
                // A heading belongs to what follows it.
                if (open && (kind === 'heading' ? !afterHeading : end - open.start > size && !afterHeading)) close();
                afterHeading = kind === 'heading';
                if (kind === 'text' && end - start > size * 1.5) {
                    const parts = (snippetStrategies.chars.split(text.slice(start, end), size) as SnippetSpan[])
                        .map(part => ({ start: part.start + start, end: part.end + start }));
                    if (open) parts[0].start = (open as SnippetSpan).start;
                    open = null;
                    spans.push(...parts);
                    return;
                }
                if (open) open.end = end;
                else open = { start, end };
            });
            close();
            return spans;
        },
    },
};

type MarkdownBlock = SnippetSpan & { kind: 'heading' | 'text' | 'whole' };

/** The blocks of a Markdown text. `whole`: cutting it would break it, like code or a table. */
function markdownBlocks(text: string): MarkdownBlock[] {
    const blocks: MarkdownBlock[] = [];
    let current: MarkdownBlock | null = null;
    let fence = '';
    let at = 0;
    for (const line of text.split('\n')) {
        const start = at;
        const end = start + line.length;
        at = end + 1;
        const add = (kind: MarkdownBlock['kind']) => {
            if (current?.kind === kind && kind !== 'heading') current.end = end;
            else blocks.push(current = { kind, start, end });
        };
        const trimmed = line.trim();
        if (fence) {
            current!.end = end;
            if (fence[0] === '`' || fence[0] === '~' ? trimmed.startsWith(fence) && !trimmed.slice(fence.length).trim().replace(/[`~]/g, '') : trimmed.endsWith(fence)) {
                fence = '';
                current = null;
            }
            continue;
        }
        const code = trimmed.match(/^(`{3,}|~{3,})/)?.[1];
        const math = !code && (trimmed.startsWith('$$') ? '$$' : trimmed.startsWith('\\[') ? '\\]' : '');
        if (code || (math && !(trimmed.length > 3 && trimmed.endsWith(math)))) {
            fence = code || math as string;
            blocks.push(current = { kind: 'whole', start, end });
        } else if (!trimmed) {
            current = null;
        } else if (/^#{1,6}\s/.test(trimmed)) {
            add('heading');
        } else {
            add(math || trimmed.startsWith('|') ? 'whole' : 'text');
        }
    }
    return blocks;
}

/** Names the way a snippet was made, to see when it is out of date. */
const snippetMethod = ({ snippetStrategy, snippetSize }: SnippetConfig) => `${snippetStrategy}:${snippetSize}`;

async function splitSnippets(text: string, { snippetStrategy, snippetSize }: SnippetConfig): Promise<SnippetSpan[]> {
    const strategy = snippetStrategies[snippetStrategy] || snippetStrategies.chars;
    return strategy.split(text, Math.max(20, Number(snippetSize) || 300));
}

Object.assign(globalThis as any, { snippetStrategies, snippetMethod, splitSnippets, markdownBlocks });
