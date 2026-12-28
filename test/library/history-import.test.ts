/** The export format of ChatGPT as it is publicly described; no real data. */
import { ReadableStream } from 'stream/web';
import { TextDecoder, TextEncoder } from 'util';
import { HistoryImport, LabelDocuments, LibraryDocs, historyFormats } from '../test-exports';

Object.assign(globalThis, { TextDecoder });
const [fromChatGPT, fromClaude, fromGemini] = historyFormats;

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

describe('a Claude chat', () => {
    const message = (uuid: string, sender: string, content: object[], more: object = {}) => ({ uuid, sender, content, created_at: `2026-01-02T03:04:0${uuid.slice(1)}.000Z`, ...more });
    const words = (text: string) => ({ type: 'text', text });

    it('keeps the text without thinking and tools, in the order of the file', () => {
        const { key, record, texts } = fromClaude({
            uuid: 'c1', name: 'T', created_at: '2026-01-02T03:00:00Z', account: { uuid: 'private' },
            chat_messages: [
                message('m1', 'human', [words('Hello\n there')], { attachments: [{ file_name: 'a.txt', extracted_content: 'long' }], files: [{ file_name: 'a.txt' }] }),
                message('m2', 'assistant', [{ type: 'thinking', thinking: 'secret' }, words('One'), { type: 'tool_use', name: 'x', input: {} }, { type: 'tool_result', content: 'r' }, words('**Two**')]),
                message('m3', 'assistant', [{ type: 'tool_use' }]),
                message('m4', 'human', [], { text: 'More' }),
            ],
        });
        expect(key).toBe('chat:claude:c1');
        expect(record).toEqual({ site: 'claude', chatId: 'c1', title: 'T', url: 'https://claude.ai/chat/c1', promptCount: 2, marks: {} });
        expect(texts.map((t: any) => [t.key, t.role, t.text, t.ordinal, t.prev, t.savedAt])).toEqual([
            ['m1', 'user', '[File: a.txt]\n\nHello\n there', 0, null, Date.UTC(2026, 0, 2, 3, 4, 1)],
            ['m2', 'assistant', 'One\n\n**Two**', 1, 'm1', Date.UTC(2026, 0, 2, 3, 4, 2)],
            ['m4', 'user', 'More', 2, 'm2', Date.UTC(2026, 0, 2, 3, 4, 4)],
        ]);
        expect(JSON.stringify([record, texts])).not.toMatch(/private|secret|long/);
    });

    it('follows the order that messages name themselves', () => {
        const root = '00000000-0000-4000-8000-000000000000';
        const { texts } = fromClaude({ uuid: 'c', chat_messages: [
            message('m1', 'human', [words('first')], { parent_message_uuid: root }),
            message('m2', 'assistant', [words('old')], { parent_message_uuid: 'm1' }),
            message('m3', 'assistant', [words('new')], { parent_message_uuid: 'm1' }),
        ] });
        expect(texts.map((t: any) => [t.key, t.ordinal, t.prev])).toEqual([['m1', 0, null], ['m2', undefined, 'm1'], ['m3', 1, 'm1']]);
    });

    it('leaves out empty chats and other things', () => {
        expect(fromClaude({ uuid: 'c', name: '', chat_messages: [] })).toBeNull();
        expect(fromClaude({ uuid: 'c', chat_messages: [null, { sender: 'human' }] })).toBeNull();
        expect(fromClaude({ uuid: 'project', docs: [] })).toBeNull();
        expect(fromClaude(null)).toBeNull();
    });
});

describe('what Google lists about Gemini', () => {
    const entry = (more: object) => ({ header: 'Gemini Apps', products: ['Gemini Apps'], time: '2026-01-02T03:04:05.678Z', ...more });
    const time = Date.UTC(2026, 0, 2, 3, 4, 5, 678);

    it('makes a chat of each prompt with its answer, without a link', () => {
        const { key, record, texts, inPart } = fromGemini(entry({
            title: 'Prompted why is  bread better the next day?', titleUrl: 'https://gemini.google.com/app',
            safeHtmlItem: [{ html: '<h3>Starch</h3><p>It <b>sets</b>.</p><ul><li>one</li><li>two</li></ul><script>bad()</script><pre><code>x_y</code></pre>' }],
        }));
        expect(key).toBe(`chat:gemini:activity-${time}`);
        expect(record).toEqual({ site: 'gemini', chatId: `activity-${time}`, title: 'why is bread better the next day?', promptCount: 1, marks: {} });
        expect(inPart).toBeUndefined();
        expect(texts[0]).toMatchObject({ key: `activity-${time}:user`, role: 'user', text: 'why is  bread better the next day?', ordinal: 0, prev: null, savedAt: time });
        expect(texts[1]).toMatchObject({ role: 'assistant', ordinal: 1, prev: `activity-${time}:user` });
        expect(texts[1].text).toMatch(/^### Starch\n\nIt \*\*sets\*\*\.\n\n- one\n- two\n+```\nx_y\n```$/);
    });

    it('joins them where the chat is known', () => {
        const { key, record, texts, inPart } = fromGemini(entry({ title: 'Prompted a', titleUrl: 'https://gemini.google.com/app/0123456789abcdef', safeHtmlItem: [{ html: 'b' }] }));
        expect([key, record.url, record.promptCount, inPart]).toEqual(['chat:gemini:0123456789abcdef', 'https://gemini.google.com/app/0123456789abcdef', undefined, true]);
        expect(texts.map((t: any) => [t.text, t.ordinal, t.prev, t.start])).toEqual([['a', undefined, undefined, undefined], ['b', undefined, `activity-${time}:user`, undefined]]);
    });

    it('takes a prompt without its answer, and the other form that is described', () => {
        expect(fromGemini(entry({ title: 'Prompted a' })).texts.map((t: any) => t.text)).toEqual(['a']);
        expect(fromGemini(entry({ title: 'Used Gemini Apps', details: [{ name: 'Request', value: 'q' }, { name: 'Response', value: 'r' }] })).texts.map((t: any) => t.text)).toEqual(['q', 'r']);
    });

    it('leaves out other activities', () => {
        expect(fromGemini(entry({ title: 'Used a feature' }))).toBeNull();
        expect(fromGemini(entry({ title: 'Prompted a', time: 'x' }))).toBeNull();
        expect(fromGemini({ header: 'Search', products: ['Search'], title: 'Searched for x', time: '2026-01-02T03:04:05Z' })).toBeNull();
        expect(fromGemini(null)).toBeNull();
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
