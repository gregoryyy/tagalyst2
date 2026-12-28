/// <reference path="./documents.ts" />

/** What the search knows about a hit when it ranks it. */
type HitFacts = {
    doc: LibraryDoc;
    /** For each word of the query: how often it is in each field. */
    counts: Partial<Record<LibraryField, number>>[];
    now: number;
};

/**
 * How well a hit fits, larger is better. This is the only place that decides it: change the
 * weights, or replace the function.
 */
const RANKING = {
    fields: { title: 3, project: 1, tags: 4, note: 3, highlights: 3, text: 1.5 } as Record<LibraryField, number>,
    /** Added when the user marked the message or chat. */
    marked: 1,
    /** Added for something new; half of it after `halfLifeDays`. */
    recent: 1,
    halfLifeDays: 60,
    /** Length of a text, in characters, from which on a word counts less. */
    typicalLength: 1500,
};

function rankHit({ doc, counts, now }: HitFacts): number {
    let score = 0;
    counts.forEach(count => Object.entries(count).forEach(([field, n]) => {
        const length = field === 'text' ? LibraryDocs.bodyOf(doc).length / RANKING.typicalLength : 1;
        // The second mention says less than the first, and one in a long text less than in a short one.
        score += RANKING.fields[field as LibraryField] * n! / (n! + 0.3 + 0.7 * length);
    }));
    if (!Records.isEmpty(LibraryDocs.valueOf(doc))) score += RANKING.marked;
    if (doc.time) score += RANKING.recent * 0.5 ** ((now - doc.time) / 86400000 / RANKING.halfLifeDays);
    return score;
}

Object.assign(globalThis as any, { RANKING, rankHit });
