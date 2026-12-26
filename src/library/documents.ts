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
    /** Lower case, by field, for the search. */
    fields: Record<LibraryField, string>;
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
            docs.push(make({ id: chatKey, kind: 'chat', chatKey, chat, time: chat.updatedAt }));
            const ofChat = new Map((byChat.get(chatKey) || []).map(text => [text.key, text]));
            // A message can have two names; its mark goes to the one seen last.
            const marked = new Map<string, [string, Mark]>();
            Object.entries(chat.marks).forEach(([markId, mark]) => {
                const key = [...mark.keys].reverse().find(name => ofChat.has(name));
                if (key) marked.set(key, [markId, mark]);
                else docs.push(make({ id: `${chatKey}#${markId}`, kind: 'message', chatKey, chat, markId, mark, time: mark.updatedAt }));
            });
            ofChat.forEach((text, key) => {
                const [markId, mark] = marked.get(key) || [];
                docs.push(make({ id: `${chatKey}#${key}`, kind: 'message', chatKey, chat, markId, mark, text, time: mark?.updatedAt ?? text.savedAt }));
            });
        });
        return docs;
    }

    /** The source of drawings is no text to be found. Positions stay. */
    export function searchable(text: string) {
        const blank = (part: string) => ' '.repeat(part.length);
        const cleaned = text.includes('```svg') ? text.replace(/^(`{3,})svg\n[\s\S]*?^\1/gm, blank) : text;
        return fold(cleaned.includes('](data:') ? cleaned.replace(/\]\(data:[^)]*\)/g, blank) : cleaned);
    }

    function make(doc: Omit<LibraryDoc, 'fields'>): LibraryDoc {
        const { chat } = doc;
        const value = valueOf(doc as LibraryDoc);
        return {
            ...doc,
            fields: {
                title: fold([chat.name, chat.title].filter(Boolean).join('\n')),
                project: fold(chat.project || ''),
                tags: (value.tags || []).join('\n'),
                note: fold(value.note || ''),
                highlights: fold((value.highlights || []).map(h => `${h.text || ''}\n${h.annotation || ''}`).join('\n')),
                text: searchable(bodyOf(doc as LibraryDoc)),
            },
        };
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
