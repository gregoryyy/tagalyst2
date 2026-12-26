/// <reference path="./hosts.ts" />
/// <reference path="../shared/records.ts" />
/// <reference path="../worker/text-store.ts" />

/** A chat out of a site's own export, in our form. */
type ImportedChat = { key: string; record: ChatRecord; texts: TextRecord[] };

/** Readers for the chats in the files sites export. Each returns null for what it doesn't know. */
const historyFormats: Array<(data: any) => ImportedChat | null> = [];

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
        const site = 'chatgpt';
        const key = Records.keyOf({ site, chatId });
        const nodes: Record<string, any> = data.mapping;
        const messageKey = (id: string) => (typeof nodes[id].message?.id === 'string' ? nodes[id].message.id : id);
        /** The message shown before this one. */
        const previous = (id: string): string | null => {
            const seen = new Set<string>();
            for (let at = nodes[id]?.parent; at && nodes[at] && !seen.has(at); at = nodes[at].parent) {
                seen.add(at);
                if (textOf(nodes[at].message)) return messageKey(at);
            }
            return null;
        };
        // What the site shows is the branch that ends in the current node.
        const branch: string[] = [];
        const seen = new Set<string>();
        for (let at = data.current_node; at && nodes[at] && !seen.has(at); at = nodes[at].parent) {
            seen.add(at);
            if (textOf(nodes[at].message)) branch.unshift(messageKey(at));
        }
        const places = new Map(branch.map((id, i) => [id, i]));
        const texts: TextRecord[] = [];
        Object.keys(nodes).forEach(id => {
            const { message } = nodes[id];
            const text = textOf(message);
            if (!text) return;
            const name = messageKey(id);
            const time = seconds(message.create_time) ?? seconds(data.create_time) ?? 0;
            const { role } = message.author;
            // Only a prompt looks in the page as it does here.
            const plain = role === 'user' ? text.replace(/\s+/g, ' ').trim() : '';
            const ordinal = places.get(name);
            texts.push({
                chat: key, key: name, role, lasting: true, text, hash: '', prefix: plain.slice(0, 120),
                ...(ordinal === undefined ? {} : { ordinal }), prev: previous(id), ...(previous(id) === null ? { start: true } : {}), savedAt: time, updatedAt: time,
            });
        });
        if (!texts.length) return null;
        const project = typeof data.gizmo_id === 'string' && data.gizmo_id.startsWith('g-p-') ? data.gizmo_id : undefined;
        const record: ChatRecord = {
            site, chatId,
            url: `https://${SITES[site].hosts[0]}${SITES[site].chatPath(encodeURIComponent(chatId))}`,
            ...(typeof data.title === 'string' && data.title ? { title: data.title } : {}),
            ...(project ? { projectId: project } : {}),
            promptCount: texts.filter(text => text.role === 'user' && text.ordinal !== undefined).length,
            marks: {},
        };
        return { key, record, texts };
    };
})());

(globalThis as any).historyFormats = historyFormats;
