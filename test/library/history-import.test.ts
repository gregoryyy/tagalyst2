/** The export format of ChatGPT as it is publicly described; no real data. */
import { ReadableStream } from 'stream/web';
import { TextDecoder, TextEncoder } from 'util';
import { HistoryImport, LabelDocuments, LibraryDocs, historyFormats } from '../test-exports';

Object.assign(globalThis, { TextDecoder });
const [fromChatGPT] = historyFormats;

const items = async (text: string, size: number) => {
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream({
        start(controller) {
            for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
            controller.close();
        },
    });
    const found: any[] = [];
    for await (const item of HistoryImport.items(stream)) found.push(JSON.parse(item));
    return found;
};

const node = (id: string, parent: string | null, role: string, parts: any, more: object = {}) => ({
    [id]: { id, parent, message: { id, author: { role }, create_time: 1000 + Number(id.replace(/\D/g, '')), content: { content_type: 'text', parts }, ...more } },
});

describe('reading the list of chats', () => {
    const list = [{ a: '}]"\\', b: ['[', { c: 'ü😀' }] }, { d: '\\"' }, [], { e: 1 }];

    it.each([1, 2, 3, 7, 1000])('takes it apart in pieces of %d bytes', async size => {
        expect(await items(JSON.stringify(list), size)).toEqual(list);
        expect(await items(JSON.stringify(list, null, 2), size)).toEqual(list);
    });

    it('refuses other files and incomplete ones', async () => {
        await expect(items('{"a":1}', 100)).rejects.toThrow('not a list');
        await expect(items('[{"a":1},{"b"', 100)).rejects.toThrow('incomplete');
        expect(await items('[]', 100)).toEqual([]);
    });
});

describe('a ChatGPT chat', () => {
    const chat = {
        conversation_id: 'c1', title: 'T', create_time: 900, current_node: 'm6', gizmo_id: 'g-p-1',
        mapping: {
            root: { id: 'root', parent: null, message: null },
            ...node('m1', 'root', 'system', ['']),
            ...node('m2', 'm1', 'user', ['Hello\n  there']),
            ...node('m3', 'm2', 'assistant', ['first try']),
            ...node('m4', 'm2', 'assistant', ['search("x")'], { recipient: 'browser' }),
            ...node('m5', 'm4', 'tool', ['result']),
            ...node('m6', 'm5', 'assistant', ['Answer \uE200cite\uE202turn0\uE201with $x$']),
            ...node('m7', 'm2', 'user', ['hidden'], { metadata: { is_visually_hidden_from_conversation: true } }),
        },
    };

    it('keeps what the site shows, with places, dates and other branches', () => {
        const { key, record, texts } = fromChatGPT(chat);
        expect(key).toBe('chat:chatgpt:c1');
        expect(record).toEqual({ site: 'chatgpt', chatId: 'c1', title: 'T', url: 'https://chatgpt.com/c/c1', projectId: 'g-p-1', promptCount: 1, marks: {} });
        expect(texts.map((t: any) => [t.key, t.role, t.text, t.ordinal, t.prev, t.savedAt])).toEqual([
            ['m2', 'user', 'Hello\n  there', 0, null, 1002000],
            ['m3', 'assistant', 'first try', undefined, 'm2', 1003000],
            ['m6', 'assistant', 'Answer with $x$', 1, 'm2', 1006000],
        ]);
    });

    it('takes pictures as a note, and leaves out what it does not know', () => {
        const parts = [{ content_type: 'image_asset_pointer' }, 'Look'];
        const mapping = node('m1', null, 'user', parts, { content: { content_type: 'multimodal_text', parts } });
        expect(fromChatGPT({ id: 'c', current_node: 'm1', mapping }).texts[0].text).toBe('[Image]\n\nLook');
        expect(fromChatGPT({ id: 'c', mapping: {} })).toBeNull();
        expect(fromChatGPT({ id: 'c', mapping: { a: { parent: 'a' } } })).toBeNull();
        expect(fromChatGPT(null)).toBeNull();
    });
});

describe('documents', () => {
    const text = (key: string, more: object) => ({ chat: 'chat:chatgpt:1', key, role: 'assistant', hash: '', prefix: '', text: key, lasting: true, savedAt: 1, updatedAt: 1, ...more });
    const tags = ['l'];
    const chats = { 'chat:chatgpt:1': { site: 'chatgpt', chatId: '1', title: 'A_b', marks: { x: { keys: ['c'], tags }, y: { keys: ['a'], tags }, z: { keys: ['b'], tags } } } };
    const docs = LibraryDocs.build(chats as any, [text('c', { prev: 'b' }), text('b', { prev: 'a' }), text('a', { ordinal: 0 })] as any);
    const keys = (found: any[]) => found.map(doc => doc.text.key);

    it('puts messages in the order of their chat, then in the chosen one, with new ones last', () => {
        expect(keys(LabelDocuments.messages(docs, 'l'))).toEqual(['a', 'b', 'c']);
        expect(keys(LabelDocuments.messages(docs, 'l', { order: ['chat:chatgpt:1#x', 'gone'] }))).toEqual(['c', 'a', 'b']);
        expect(LabelDocuments.messages(docs, 'other')).toEqual([]);
    });

    it('names the source once for neighbours', () => {
        const md = LabelDocuments.toMarkdown('Title', LabelDocuments.messages(docs, 'l'));
        expect(md).toBe('# Title\n\na\n\nb\n\nc\n\n*Source: [A\\_b](https://chatgpt.com/c/1)*\n');
    });
});
