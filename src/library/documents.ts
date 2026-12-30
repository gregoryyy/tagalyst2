/// <reference path="../shared/records.ts" />
/// <reference path="../worker/text-store.ts" />

/** One thing that can be found: a message, or a chat as a whole. */
type LibraryDoc = {
    id: string;
    kind: 'message' | 'chat';
    chatKey: string;
    chat: ChatRecord;
    markId?: string;
    mark?: Mark;
    /** Missing if only the mark's snippet is known. */
    text?: TextRecord;
    /** Lower case, by field, for the search. The text is not here, see `LibraryDocs.textOf`. */
    fields: Record<Exclude<LibraryField, 'text'>, string>;
    /** Of the last change by the user, or else when the text was first saved. */
    time?: number;
};

type LibraryField = 'title' | 'project' | 'tags' | 'note' | 'highlights' | 'text';

namespace LibraryDocs {
    /** Lower case with every character in its place, so that positions fit the original. */
    export function fold(text: string) {
        const lower = text.toLowerCase();
        return lower.length === text.length ? lower
            : Array.from({ length: text.length }, (_, i) => { const c = text[i].toLowerCase(); return c.length === 1 ? c : text[i]; }).join('');
    }

    export const bodyOf = (doc: LibraryDoc) => doc.text?.text ?? doc.mark?.snippet?.text ?? '';
    export const titleOf = (chat: ChatRecord) => chat.name || chat.title || chat.chatId;
    /** What the user attached: to the message, or to the chat. */
    export const valueOf = (doc: LibraryDoc): MarkValue => (doc.kind === 'chat' ? doc.chat : doc.mark) || {};

    export function build(chats: Record<string, ChatRecord>, texts: TextRecord[]): LibraryDoc[] {
        const docs: LibraryDoc[] = [];
        const byChat = new Map<string, TextRecord[]>();
        texts.forEach(text => {
            if (!byChat.has(text.chat)) byChat.set(text.chat, []);
            byChat.get(text.chat)!.push(text);
        });
        new Set([...Object.keys(chats), ...byChat.keys()]).forEach(chatKey => {
            const [, site, chatId] = chatKey.match(/^chat:([^:]+):(.+)$/) || [];
            if (!site) return;
            const chat = chats[chatKey] || { site, chatId, marks: {} };
            const time = chat.updatedAt ?? byChat.get(chatKey)?.reduce((last, text) => Math.max(last, text.savedAt), 0);
            // Shared by all messages of the chat; there can be very many.
            const title = { title: fold([chat.name, chat.title].filter(Boolean).join('\n')), project: fold(chat.project || '') };
            const unmarked = { ...title, tags: '', note: '', highlights: '' };
            const add = (doc: Omit<LibraryDoc, 'fields'>) => docs.push(make(doc, title, unmarked));
            add({ id: chatKey, kind: 'chat', chatKey, chat, time });
            const ofChat = new Map((byChat.get(chatKey) || []).map(text => [text.key, text]));
            // A message can have two names; its mark goes to the one seen last.
            const marked = new Map<string, [string, Mark]>();
            Object.entries(chat.marks).forEach(([markId, mark]) => {
                const key = [...mark.keys].reverse().find(name => ofChat.has(name));
                if (key) marked.set(key, [markId, mark]);
                else add({ id: `${chatKey}#${markId}`, kind: 'message', chatKey, chat, markId, mark, time: mark.updatedAt });
            });
            ofChat.forEach((text, key) => {
                const [markId, mark] = marked.get(key) || [];
                add({ id: `${chatKey}#${key}`, kind: 'message', chatKey, chat, markId, mark, text, time: mark?.updatedAt ?? text.writtenAt ?? text.savedAt });
            });
        });
        return docs;
    }

    /** The source of drawings is no text to be found. Positions stay. */
    export function readable(text: string) {
        const blank = (part: string) => ' '.repeat(part.length);
        const cleaned = text.includes('```svg') ? text.replace(/^(`{3,})svg\n[\s\S]*?^\1/gm, blank) : text;
        return cleaned.includes('](data:') ? cleaned.replace(/\]\(data:[^)]*\)/g, blank) : cleaned;
    }

    export const searchable = (text: string) => fold(readable(text));

    /** As `searchable`. Made each time: keeping it would take the memory of all texts once more. */
    export const textOf = (doc: LibraryDoc) => searchable(bodyOf(doc));

    function make(doc: Omit<LibraryDoc, 'fields'>, ofChat: Pick<LibraryDoc['fields'], 'title' | 'project'>, unmarked: LibraryDoc['fields']): LibraryDoc {
        const value = valueOf(doc as LibraryDoc);
        return {
            ...doc,
            fields: Records.isEmpty(value) ? unmarked : {
                ...ofChat,
                tags: (value.tags || []).join('\n'),
                note: fold(value.note || ''),
                highlights: fold((value.highlights || []).map(h => `${h.text || ''}\n${h.annotation || ''}`).join('\n')),
            },
        };
    }

    /** Messages of one chat in its order, as far as it is known: by position, else after the one before. */
    export function inSequence(docs: LibraryDoc[]): LibraryDoc[] {
        const byKey = new Map(docs.map(doc => [doc.text?.key, doc]));
        const places = new Map<LibraryDoc, number>();
        const place = (from: LibraryDoc): number => {
            const chain: LibraryDoc[] = [];
            let at: LibraryDoc | undefined = from;
            while (at && !places.has(at) && !chain.includes(at)) {
                chain.push(at);
                const known: number | undefined = at.text?.ordinal ?? at.mark?.ordinal;
                if (known !== undefined) {
                    places.set(at, known);
                    chain.pop();
                    break;
                }
                at = at.text?.prev ? byKey.get(at.text.prev) : undefined;
            }
            let last = at ? places.get(at) ?? -1 : -1;
            chain.reverse().forEach(doc => places.set(doc, last += 1));
            return places.get(from)!;
        };
        docs.forEach(place);
        return [...docs].sort((a, b) => places.get(a)! - places.get(b)! || (a.text?.savedAt ?? 0) - (b.text?.savedAt ?? 0));
    }

    /**
     * Places of a chat's messages relative to `key`, as far as they are connected to it. They tell
     * a page that shows one part of a long chat where the message is.
     */
    export function ranks(texts: TextRecord[], key: string): Record<string, number> {
        const at = texts.find(text => text.key === key);
        if (!at) return {};
        const found: Record<string, number> = { [key]: 0 };
        if (at.ordinal !== undefined) {
            texts.forEach(text => { if (text.ordinal !== undefined) found[text.key] = text.ordinal - at.ordinal!; });
            found[key] = 0;
        }
        const byKey = new Map(texts.map(text => [text.key, text]));
        const next = new Map(texts.filter(text => text.prev).map(text => [text.prev!, text.key]));
        for (let name = at.prev, rank = -1; name && !(name in found) && byKey.has(name); name = byKey.get(name)!.prev, rank--) found[name] = rank;
        for (let name = next.get(key), rank = 1; name && !(name in found); name = next.get(name), rank++) found[name] = rank;
        return found;
    }
}

(globalThis as any).LibraryDocs = LibraryDocs;
