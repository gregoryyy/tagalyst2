/// <reference path="./hosts.ts" />
/// <reference path="../shared/records.ts" />
/// <reference path="../worker/text-store.ts" />
/// <reference path="../content/markdown.ts" />

/** A chat out of a site's own export, in our form. */
type ImportedChat = {
    key: string;
    record: ChatRecord;
    texts: TextRecord[];
    /** There can be more of this chat than the file has. */
    inPart?: boolean;
};

/** A message in a file. `text` is null for what the site doesn't show. */
type HistoryMessage = { key: string; role: 'user' | 'assistant'; text: string | null; time?: number; parent: string | null };

/** Readers for the chats in the files sites export. Each returns null for what it doesn't know. */
const historyFormats: Array<(data: any) => ImportedChat | null> = [];

namespace HistoryForm {
    /** What to read in a ZIP file. Large histories come in several files; Google's names are in the user's language, except for the product. */
    export const FILES = /(^|\/)conversations(-\d+)?\.json$|gemini[^/]*\/[^/]*\.json$/i;
    /** Ids of what is only known from a list of activities begin like this. */
    export const LISTED = 'activity-';
    export const PAGES = /gemini[^/]*\/[^/]*\.html$/i;

    export const dateOf = (value: unknown) => (typeof value === 'string' && Date.parse(value)) || undefined;
    export const named = (value: unknown) => (typeof value === 'string' && value ? { title: value } : {});

    /** `last`: what the site shows is the branch that ends with this message. Other branches get no place. */
    export function chat(site: string, chatId: string, messages: HistoryMessage[], last: string | undefined, more: Partial<ChatRecord>, time = 0): ImportedChat | null {
        const key = Records.keyOf({ site, chatId });
        const byKey = new Map(messages.map(message => [message.key, message]));
        /** The messages before this one, nearest first. */
        const before = function* (name: string | null | undefined) {
            const seen = new Set<string>();
            for (let at = name ? byKey.get(name) : undefined; at && !seen.has(at.key); at = at.parent ? byKey.get(at.parent) : undefined) {
                seen.add(at.key);
                if (at.text) yield at.key;
            }
        };
        const places = new Map(Array.from(before(last)).reverse().map((name, i) => [name, i]));
        const texts = messages.filter(({ text }) => text).map((message): TextRecord => {
            const { role, parent } = message;
            const text = message.text!;
            const saved = message.time ?? time;
            // Only a prompt looks in the page as it does here.
            const plain = role === 'user' ? text.replace(/\s+/g, ' ').trim() : '';
            const ordinal = places.get(message.key);
            const [prev = null] = before(parent);
            return {
                chat: key, key: message.key, role, lasting: true, text, hash: '', prefix: plain.slice(0, 120),
                ...(ordinal === undefined ? {} : { ordinal }), prev, ...(prev === null ? { start: true } : {}), savedAt: saved, updatedAt: saved,
                ...(message.time ? { writtenAt: message.time } : {}),
            };
        });
        if (!texts.length) return null;
        const record: ChatRecord = {
            site, chatId,
            url: `https://${SITES[site].hosts[0]}${SITES[site].chatPath(encodeURIComponent(chatId))}`,
            ...more,
            promptCount: texts.filter(text => text.role === 'user' && text.ordinal !== undefined).length,
            marks: {},
        };
        return { key, record, texts };
    }
}

historyFormats.push((() => {
    const seconds = (value: unknown) => (typeof value === 'number' && value > 0 ? Math.round(value * 1000) : undefined);

    /** Text of a message, or null for what the site doesn't show. */
    function textOf(message: any): string | null {
        const role = message?.author?.role;
        if (role !== 'user' && role !== 'assistant') return null;
        if (message.metadata?.is_visually_hidden_from_conversation) return null;
        if (message.recipient && message.recipient !== 'all') return null; // to a tool
        const { content_type: type, parts } = message.content || {};
        if (!['text', 'multimodal_text'].includes(type) || !Array.isArray(parts)) return null;
        const text = parts.map((part: any) => {
            if (typeof part === 'string') return part;
            if (typeof part?.text === 'string') return part.text; // spoken
            return /image/.test(part?.content_type || '') ? '[Image]' : '';
        }).filter(Boolean).join('\n\n');
        // References to sources, between characters of the private use area.
        return text.replace(/\uE200[^\uE201]*\uE201/g, '').trim() || null;
    }

    return function fromChatGPT(data: any): ImportedChat | null {
        const chatId = data?.conversation_id || data?.id;
        if (typeof chatId !== 'string' || !data.mapping || typeof data.mapping !== 'object') return null;
        const nodes: Record<string, any> = data.mapping;
        // A message can have another id than the node it hangs on.
        const keyOf = (id: unknown) => (typeof id === 'string' && nodes[id] ? (typeof nodes[id].message?.id === 'string' ? nodes[id].message.id as string : id) : null);
        const messages = Object.keys(nodes).map((id): HistoryMessage => {
            const { message, parent } = nodes[id];
            return { key: keyOf(id)!, role: message?.author?.role, text: textOf(message), time: seconds(message?.create_time), parent: keyOf(parent) };
        });
        const project = typeof data.gizmo_id === 'string' && data.gizmo_id.startsWith('g-p-') ? { projectId: data.gizmo_id } : {};
        return HistoryForm.chat('chatgpt', chatId, messages, keyOf(data.current_node) ?? undefined, { ...HistoryForm.named(data.title), ...project }, seconds(data.create_time));
    };
})());

/** Claude: a list of messages, each with an id, its sender and parts of several kinds. */
historyFormats.push((() => {
    const ROLES: Record<string, 'user' | 'assistant'> = { human: 'user', assistant: 'assistant' };

    /** Without thinking and the use of tools. */
    function textOf(message: any): string | null {
        const parts = Array.isArray(message.content) ? message.content.filter((part: any) => part?.type === 'text' && typeof part.text === 'string') : [];
        const text = (parts.length ? parts.map((part: any) => part.text).join('\n\n') : typeof message.text === 'string' ? message.text : '').trim();
        const files = [message.attachments, message.files].flatMap(list => (Array.isArray(list) ? list : []))
            .map((file: any) => file?.file_name).filter(name => typeof name === 'string' && name);
        return [...Array.from(new Set(files), name => `[File: ${name}]`), text].filter(Boolean).join('\n\n') || null;
    }

    return function fromClaude(data: any): ImportedChat | null {
        if (typeof data?.uuid !== 'string' || !Array.isArray(data.chat_messages)) return null;
        const shown = data.chat_messages.filter((message: any) => typeof message?.uuid === 'string' && ROLES[message.sender]);
        const known = new Set(shown.map((message: any) => message.uuid));
        const messages = shown.map((message: any, i: number): HistoryMessage => ({
            key: message.uuid, role: ROLES[message.sender], text: textOf(message), time: HistoryForm.dateOf(message.created_at),
            // Where the file says what a message follows, there can be several versions of it.
            parent: known.has(message.parent_message_uuid) ? message.parent_message_uuid
                : typeof message.parent_message_uuid === 'string' ? null : shown[i - 1]?.uuid ?? null,
        }));
        return HistoryForm.chat('claude', data.uuid, messages, messages[messages.length - 1]?.key, HistoryForm.named(data.name), HistoryForm.dateOf(data.created_at));
    };
})());

/**
 * Gemini: Google's list of activities. Each entry is one prompt with its answer. If it has no link to
 * its chat, nothing says which entries belong together, so each becomes a chat of its own.
 */
historyFormats.push((() => {
    const LISTED = HistoryForm.LISTED;
    const PROMPTED = /^Prompted\s+/;

    /** The answer is a piece of a web page. Read as a document of its own, nothing in it is loaded or run. */
    function markdownOf(html: string) {
        const { body } = new DOMParser().parseFromString(html, 'text/html');
        body.querySelectorAll('script, style').forEach(el => el.remove());
        return new MarkdownSerializer().toMarkdown(body).trim();
    }

    const listOf = (value: unknown): any[] => (Array.isArray(value) ? value : []);

    return function fromGemini(data: any): ImportedChat | null {
        const time = HistoryForm.dateOf(data?.time);
        if (!time || ![data.header, ...listOf(data.products)].some(name => typeof name === 'string' && /gemini/i.test(name))) return null;
        const detail = (name: string) => listOf(data.details).find(part => part?.name === name && typeof part.value === 'string')?.value as string | undefined;
        const title = typeof data.title === 'string' ? data.title : '';
        const answer = listOf(data.safeHtmlItem).filter(part => typeof part?.html === 'string').map(part => markdownOf(part.html)).filter(Boolean).join('\n\n')
            || detail('Response')?.trim() || '';
        // In other languages the words in front are not known, and stay. Without an answer it could be anything.
        const prompt = (detail('Request') ?? (PROMPTED.test(title) || answer ? title.replace(PROMPTED, '') : '')).trim();
        if (!prompt) return null;
        let chatId: string | null = null;
        try {
            const { hostname, pathname } = new URL(data.titleUrl);
            if (SITES.gemini.hosts.includes(hostname)) chatId = SITES.gemini.chatId(pathname);
        } catch { /* no address */ }
        const name = `${LISTED}${time}`;
        const chat = HistoryForm.chat('gemini', chatId || name, [
            { key: `${name}:user`, role: 'user', text: prompt, time, parent: null },
            { key: `${name}:assistant`, role: 'assistant', text: answer || null, time, parent: `${name}:user` },
        ], `${name}:assistant`, { title: prompt.replace(/\s+/g, ' ').slice(0, 80) })!;
        if (!chatId) {
            delete chat.record.url;
            return chat;
        }
        // Where in the chat it was is not known.
        delete chat.record.promptCount;
        chat.texts.forEach(text => { delete text.ordinal; delete text.start; if (text.prev === null) delete text.prev; });
        return { ...chat, inPart: true };
    };
})());

Object.assign(globalThis as any, { historyFormats, HistoryForm });
