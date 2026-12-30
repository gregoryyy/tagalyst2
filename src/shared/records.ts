/// <reference path="./storage.ts" />
/// <reference path="./config.ts" />
/// <reference path="../sites/hosts.ts" />

/** What is stored for a chat, under "chat:<site>:<chatId>". See doc/STORAGE.md. */
type ChatRecord = {
    site: string;
    chatId: string;
    url?: string;
    /** The site's title when the chat was last open. */
    title?: string;
    /** The user's own title. */
    name?: string;
    projectId?: string;
    project?: string;
    tags?: string[];
    note?: string;
    starred?: boolean;
    promptCount?: number;
    charCount?: number;
    /** When the whole chat was last saved, from its first message to its last. */
    readAt?: number;
    /** When the site's list showed that the chat had gone on. */
    changedAt?: number;
    /** Last change by the user, not last visit. */
    updatedAt?: number;
    marks: Record<string, Mark>;
};

/** What the user attached to one message, and how to find the message again. */
type Mark = {
    /** Names of the message on its page: the site's id, or a hash. More than one if the site changed it. */
    keys: string[];
    role?: string;
    /** Of the message's whole text. */
    hash?: string;
    /** Start of the text, to recognise an answer that has grown. */
    prefix?: string;
    ordinal?: number;
    /** `by`: the method that made it, see snippetMethod. */
    snippet?: { text: string; by: string };
    starred?: boolean;
    tags?: string[];
    note?: string;
    highlights?: StoredHighlight[];
    createdAt?: number;
    updatedAt?: number;
};

type StoredHighlight = { id: string; start: number; end: number; text?: string; annotation?: string };
type MarkValue = Pick<Mark, 'starred' | 'tags' | 'note' | 'highlights'>;

/** A message as the content script reports it. */
type MessageFacts = {
    key: string;
    /** The key is the site's own id and stays. */
    lasting: boolean;
    role: string;
    hash: string;
    prefix: string;
    ordinal?: number;
    /** Key of the message before it, null for the first; missing if unknown. */
    prev?: string | null;
    /** Nothing came before it although the site had time to load it. */
    start?: boolean;
    /** Markdown, so that later strategies can use paragraphs, lists and code. */
    text: string;
    /** When it was written. Missing if it was there before the extension looked; see `savedAt`. */
    writtenAt?: number;
    /** Its size on the page when it was last seen there, in px. */
    height?: number;
    width?: number;
};

/** A chat as the site's list shows it. */
type ListedChat = { chatId: string; path: string; title?: string };

/** What to change, not the result: two tabs can then change the same chat. */
type ValueChange = {
    set?: Record<string, unknown>;
    addTags?: string[];
    removeTags?: string[];
    putHighlights?: StoredHighlight[];
    removeHighlights?: string[];
};

/** The text of one message. Facts only; ranking, filters and snippets are made from them when needed. */
type TextRecord = MessageFacts & {
    /** Key of the chat's record. */
    chat: string;
    /** When this message was first and last saved. */
    savedAt: number;
    updatedAt: number;
};

namespace Records {
    export const SCHEMA_KEY = '__tagalyst_schema__';
    export const SCHEMA = 3;
    export const PREFIX = 'chat:';
    /** With the site: ids of its chats in the order of its list. */
    export const ORDER_PREFIX = 'order:';
    /** In an exported file only. */
    export const TEXTS_KEY = '__tagalyst_texts__';
    /** Ties this library to its folder; not part of a file. */
    export const ID_KEY = '__tagalyst_library_id__';
    const OLD_THREAD = '__tagalyst_thread__';
    const OLD_MESSAGE = /^-(g-[^:]*-)?c-([^:]+):(.+)$/;

    export const makeId = (kind: string) => `${kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    export const keyOf = (chat: { site: string; chatId: string }) => `${PREFIX}${chat.site}:${chat.chatId}`;
    export const isOld = (key: string) => key.startsWith(OLD_THREAD) || OLD_MESSAGE.test(key);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

    export function normalizeTags(tags: unknown): string[] {
        if (!Array.isArray(tags)) return [];
        return Array.from(new Set(tags.map(tag => String(tag).trim().toLowerCase()).filter(Boolean)));
    }

    // Changes

    export function diff(before: Record<string, any>, after: Record<string, any>, fields: string[]): ValueChange | null {
        const change: ValueChange = {};
        fields.forEach(field => {
            const old = before[field] || null;
            const value = after[field] || null;
            if (!same(old, value)) change.set = { ...change.set, [field]: value };
        });
        const oldTags = normalizeTags(before.tags);
        const newTags = normalizeTags(after.tags);
        const addTags = newTags.filter(tag => !oldTags.includes(tag));
        const removeTags = oldTags.filter(tag => !newTags.includes(tag));
        if (addTags.length) change.addTags = addTags;
        if (removeTags.length) change.removeTags = removeTags;
        const old = new Map<string, StoredHighlight>((before.highlights || []).map((h: StoredHighlight) => [h.id, h]));
        const kept = new Set((after.highlights || []).map((h: StoredHighlight) => h.id));
        const put = (after.highlights || []).filter((h: StoredHighlight) => !same(old.get(h.id), h));
        const gone = Array.from(old.keys()).filter(id => !kept.has(id));
        if (put.length) change.putHighlights = put;
        if (gone.length) change.removeHighlights = gone;
        return Object.keys(change).length ? change : null;
    }

    export function apply(target: Record<string, any>, change: ValueChange, fields: string[]) {
        Object.entries(change.set || {}).forEach(([field, value]) => {
            if (!fields.includes(field)) return;
            if (value === null || value === undefined || value === false) delete target[field];
            else target[field] = value;
        });
        if (change.addTags || change.removeTags) {
            const removed = normalizeTags(change.removeTags);
            target.tags = normalizeTags([...(target.tags || []), ...(change.addTags || [])]).filter(tag => !removed.includes(tag));
            if (!target.tags.length) delete target.tags;
        }
        if (change.putHighlights || change.removeHighlights) {
            const replaced = new Set([...(change.removeHighlights || []), ...(change.putHighlights || []).map(h => h.id)]);
            target.highlights = [...(target.highlights || []).filter((h: StoredHighlight) => !replaced.has(h.id)), ...(change.putHighlights || [])]
                .sort((a, b) => a.start - b.start);
            if (!target.highlights.length) delete target.highlights;
        }
    }

    export const MARK_FIELDS = ['starred', 'note'];
    export const CHAT_FIELDS = ['starred', 'note', 'name', 'title', 'promptCount', 'charCount', 'projectId', 'project'];
    /** The site's own title becomes the name when a chat is first opened; that is not a change by the user. */
    export const isByUser = ({ set = {}, addTags, removeTags }: ValueChange, title?: string) => !!(addTags || removeTags)
        || 'starred' in set || 'note' in set || ('name' in set && set.name !== title);

    export const isEmpty = (mark: MarkValue) => !mark.starred && !mark.note && !mark.tags?.length && !mark.highlights?.length;

    /** The part of a record that shows on the chat's page, to tell whether a change matters there. */
    export function visible(record: ChatRecord | undefined): string {
        const { name, starred, tags, note, marks } = record || {} as ChatRecord;
        return JSON.stringify([name, starred, tags, note, Object.values(marks || {}).map(mark =>
            [mark.keys, mark.starred, mark.tags, mark.note, mark.highlights])]);
    }

    export function findMark(record: ChatRecord | null | undefined, key: string): [string, Mark] | null {
        return Object.entries(record?.marks || {}).find(([, mark]) => mark.keys.includes(key)) || null;
    }

    // Joining

    /** Joins two versions of a value. Nothing is dropped; `into` comes first. */
    function mergeValues<T extends Record<string, any>>(into: T, from: T): T {
        const merged: Record<string, any> = { ...from, ...into };
        if (into.starred || from.starred) merged.starred = true;
        if (into.tags || from.tags) merged.tags = normalizeTags([...(into.tags || []), ...(from.tags || [])]);
        if (into.note && from.note && into.note !== from.note) {
            merged.note = into.note.includes(from.note) ? into.note
                : from.note.includes(into.note) ? from.note : `${into.note}\n${from.note}`;
        }
        if (into.highlights && from.highlights) {
            const seen = new Set(into.highlights.map((h: StoredHighlight) => h.id));
            merged.highlights = [...into.highlights, ...from.highlights.filter((h: StoredHighlight) => !seen.has(h.id))]
                .sort((a, b) => a.start - b.start);
        }
        if (into.createdAt && from.createdAt) merged.createdAt = Math.min(into.createdAt, from.createdAt);
        if (into.updatedAt && from.updatedAt) merged.updatedAt = Math.max(into.updatedAt, from.updatedAt);
        if (into.readAt && from.readAt) merged.readAt = Math.max(into.readAt, from.readAt);
        if (into.changedAt && from.changedAt) merged.changedAt = Math.max(into.changedAt, from.changedAt);
        return merged as T;
    }

    /** All of the chat is saved, and it has not gone on since, as far as is known. */
    export function isWhole({ readAt, changedAt }: ChatRecord) {
        return !!readAt && !(changedAt && changedAt > readAt);
    }

    export function mergeChats(into: ChatRecord | undefined, from: ChatRecord): ChatRecord {
        if (!into) return from;
        const merged = { ...mergeValues(into, from), marks: { ...into.marks } };
        Object.entries(from.marks).forEach(([id, mark]) => {
            const match = mark.keys.map(key => findMark(merged, key)).find(Boolean);
            if (match) merged.marks[match[0]] = { ...mergeValues(match[1], mark), keys: Array.from(new Set([...match[1].keys, ...mark.keys])) };
            else merged.marks[merged.marks[id] ? makeId('m') : id] = mark;
        });
        return merged;
    }

    // Older versions

    /**
     * Chats from the keys of schema 1 and 2: "-c-<chat>:<message>", the same with "-g-<project>"
     * in front, and "__tagalyst_thread__<chat>". All of them are ChatGPT's.
     */
    export function convert(all: TagalystStorageRecord): Record<string, ChatRecord> {
        const site = 'chatgpt';
        const chats: Record<string, ChatRecord> = {};
        const realIds = new Map(Object.keys(all).filter(key => key.startsWith(OLD_THREAD))
            .map(key => key.slice(OLD_THREAD.length)).map(id => [id.replace(/\W+/g, '-'), id]));
        const add = (chatId: string, part: Partial<ChatRecord>) => {
            const key = keyOf({ site, chatId });
            chats[key] = mergeChats(chats[key], { site, chatId, marks: {}, ...part });
        };
        const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
        const compact = <T extends object>(value: T) => JSON.parse(JSON.stringify(value)) as T;
        realIds.forEach(id => {
            const { name, title, note, tags, starred, length, chars } = all[OLD_THREAD + id] || {};
            add(id, compact({
                name: text(name), title: text(title), note: text(note),
                tags: normalizeTags(tags).length ? normalizeTags(tags) : undefined,
                starred: starred ? true : undefined,
                promptCount: length || undefined, charCount: chars || undefined,
            }));
        });
        // Keys without a project are the newer ones and come first in joined notes.
        Object.keys(all).map(key => ({ key, match: key.match(OLD_MESSAGE) })).filter(({ match }) => match)
            .sort((a, b) => Number(!!a.match![1]) - Number(!!b.match![1]))
            .forEach(({ key, match }) => {
                const value = all[key] || {};
                const mark: Mark = compact({
                    keys: [match![3]],
                    starred: value.starred ? true : undefined,
                    note: text(value.note),
                    tags: normalizeTags(value.tags).length ? normalizeTags(value.tags) : undefined,
                    highlights: Array.isArray(value.highlights) && value.highlights.length
                        ? value.highlights.map((h: any) => ({ ...h, id: h.id || makeId('hl') })) : undefined,
                });
                if (!isEmpty(mark)) add(realIds.get(match![2]) || match![2], { marks: { [makeId('m')]: mark } });
            });
        return chats;
    }

    /** Content of an exported file of any version, checked: { chats, other }. */
    export function readExport(data: any): { chats: Record<string, ChatRecord>; other: TagalystStorageRecord } {
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Not a Tagalyst export');
        if (data[SCHEMA_KEY] > SCHEMA) throw new Error('This file is from a newer version of Tagalyst');
        const chats = convert(data);
        const other: TagalystStorageRecord = {};
        Object.entries(data as Record<string, any>).forEach(([key, value]) => {
            if (key.startsWith(PREFIX)) {
                const record = checkRecord(key, value);
                chats[key] = mergeChats(record, chats[key] || record);
            } else if (!isOld(key) && key !== TEXTS_KEY && key !== ID_KEY) {
                other[key] = value;
            }
        });
        return { chats, other };
    }

    /** A file can be edited by anyone; what doesn't have the right form must not get in. */
    function checkRecord(key: string, value: any): ChatRecord {
        const [, site, chatId] = key.match(/^chat:([^:]+):(.+)$/) || [];
        if (!site || !value || typeof value !== 'object' || (value.marks && typeof value.marks !== 'object')) {
            throw new Error(`Not a Tagalyst export: ${key}`);
        }
        const clean = (from: any, fields: string[]) => {
            const to: Record<string, any> = {};
            fields.forEach(field => { if (['string', 'number', 'boolean'].includes(typeof from[field])) to[field] = from[field]; });
            if (normalizeTags(from.tags).length) to.tags = normalizeTags(from.tags);
            return to;
        };
        const marks: Record<string, Mark> = {};
        Object.entries<any>(value.marks || {}).forEach(([id, mark]) => {
            const keys = Array.isArray(mark?.keys) ? mark.keys.filter((k: unknown) => typeof k === 'string') : [];
            if (!keys.length) return;
            const highlights = (Array.isArray(mark.highlights) ? mark.highlights : [])
                .filter((h: any) => typeof h?.id === 'string' && Number.isFinite(h.start) && Number.isFinite(h.end))
                .map((h: any) => ({ id: h.id, start: h.start, end: h.end, text: String(h.text ?? ''), annotation: String(h.annotation ?? '') }));
            const { text, by } = mark.snippet || {};
            marks[id] = {
                ...clean(mark, [...MARK_FIELDS, 'role', 'hash', 'prefix', 'ordinal', 'createdAt', 'updatedAt']), keys,
                ...(highlights.length ? { highlights } : {}),
                ...(typeof text === 'string' && typeof by === 'string' ? { snippet: { text, by } } : {}),
            };
        });
        const record: ChatRecord = { ...clean(value, [...CHAT_FIELDS, 'readAt', 'changedAt', 'updatedAt']), site, chatId, marks };
        // A link is something to click on: only to the site itself.
        try {
            const url = new URL(value.url);
            if (url.protocol === 'https:' && siteOfHost(url.host) === site) record.url = url.href;
        } catch { /* no link */ }
        return record;
    }
}

(globalThis as any).Records = Records;
