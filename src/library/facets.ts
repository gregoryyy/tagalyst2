/// <reference path="./documents.ts" />
/// <reference path="../sites/hosts.ts" />

/** A way to narrow the results down. To add one, add an entry to `libraryFacets`. */
type Facet = {
    name: string;
    label: string;
    /** The values a document has. None: it is not found under this facet. */
    values(doc: LibraryDoc, now: number): string[];
    /** How a value is shown; default: as it is. */
    show?(value: string): string;
    /** Fixed order of the values; default: most frequent first. */
    order?: string[];
};

const PERIODS: [string, number][] = [['Today', 1], ['Last 7 days', 7], ['Last 30 days', 30], ['Last year', 365]];

const libraryFacets: Facet[] = [
    {
        name: 'mark',
        label: 'Marks',
        values: doc => {
            const value = LibraryDocs.valueOf(doc);
            const kinds = [value.starred && 'star', value.tags?.length && 'tag', value.note && 'note', value.highlights?.length && 'highlight'];
            return kinds.filter(Boolean) as string[];
        },
        show: value => ({ star: 'Starred', tag: 'Tagged', note: 'With a note', highlight: 'Highlighted' })[value] || value,
        order: ['star', 'tag', 'note', 'highlight'],
    },
    { name: 'tag', label: 'Tags', values: doc => LibraryDocs.valueOf(doc).tags || [] },
    { name: 'site', label: 'Site', values: doc => [doc.chat.site], show: value => SITES[value]?.label || value },
    { name: 'project', label: 'Project', values: doc => (doc.chat.project ? [doc.chat.project] : []) },
    {
        name: 'role',
        label: 'Type',
        values: doc => [doc.kind === 'chat' ? 'chat' : doc.text?.role || doc.mark?.role || 'unknown'],
        show: value => ({ chat: 'Whole chats', user: 'Prompts', assistant: 'Answers', unknown: 'Not opened yet' })[value] || value,
        order: ['user', 'assistant', 'chat', 'unknown'],
    },
    {
        name: 'period',
        label: 'Marked or saved',
        values: (doc, now) => {
            if (!doc.time) return ['No date'];
            const days = (now - doc.time) / 86400000;
            return [PERIODS.find(([, limit]) => days < limit)?.[0] || 'Older'];
        },
        order: [...PERIODS.map(([name]) => name), 'Older', 'No date'],
    },
];

(globalThis as any).libraryFacets = libraryFacets;
