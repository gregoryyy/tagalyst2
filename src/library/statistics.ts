/// <reference path="./documents.ts" />

/** Counted from the saved texts whenever it is needed, not stored. */
type ChatStatistics = {
    messages: number;
    prompts: number;
    words: number;
    code: number;
    formulas: number;
    drawings: number;
};

namespace LibraryStatistics {
    const DRAWINGS = /^(mermaid|svg|dot|graphviz|plantuml)\b/i;

    export function ofTexts(texts: Pick<TextRecord, 'role' | 'text'>[]): ChatStatistics {
        const sum: ChatStatistics = { messages: texts.length, prompts: 0, words: 0, code: 0, formulas: 0, drawings: 0 };
        texts.forEach(({ role, text }) => {
            if (role === 'user') sum.prompts += 1;
            // Code and drawings are counted as such, not by their words.
            const prose = text.replace(/^([ \t]*)(`{3,}|~{3,})([^\n]*)\n[\s\S]*?(?:^[ \t]*\2[ \t]*$|$(?![\s\S]))/gm, (_all, _indent, _fence, language: string) => {
                if (DRAWINGS.test(language.trim())) sum.drawings += 1;
                else sum.code += 1;
                return ' ';
            }).replace(/\]\(data:[^)]*\)/g, ']');
            const words = prose.replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/g, () => { sum.formulas += 1; return ' '; });
            sum.words += words.match(/[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu)?.length || 0;
        });
        return sum;
    }

    /** Keeps what was counted until a chat has other texts. */
    export class Counter {
        private readonly known = new Map<string, { state: string; statistics: ChatStatistics }>();

        /** In small steps, so that the page stays usable; `isCurrent` false gives up. */
        async count(chats: Map<string, TextRecord[]>, isCurrent: () => boolean): Promise<Map<string, ChatStatistics> | null> {
            let sliceEnd = performance.now() + 30;
            const result = new Map<string, ChatStatistics>();
            for (const [key, texts] of chats) {
                if (performance.now() > sliceEnd) {
                    await new Promise(resolve => { setTimeout(resolve); });
                    if (!isCurrent()) return null;
                    sliceEnd = performance.now() + 30;
                }
                const state = `${texts.length}:${texts.reduce((last, text) => Math.max(last, text.updatedAt), 0)}`;
                let entry = this.known.get(key);
                if (entry?.state !== state) this.known.set(key, entry = { state, statistics: ofTexts(texts) });
                result.set(key, entry.statistics);
            }
            return result;
        }
    }
}

(globalThis as any).LibraryStatistics = LibraryStatistics;
