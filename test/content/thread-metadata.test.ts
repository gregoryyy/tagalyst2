import { describe, expect, it, beforeEach } from '@jest/globals';
import { Records, ThreadMetadataService, sitePage } from '../test-exports';

const KEY = 'chat:chatgpt:abc';

class StubStorage {
    public changes: any[] = [];
    public store: Record<string, any> = {};
    async readChat(key: string) { return this.store[key] || null; }
    async updateChat(key: string, change: any) {
        this.changes.push(change);
        const record = JSON.parse(JSON.stringify(this.store[key] || { marks: {} }));
        Records.apply(record, change, Records.CHAT_FIELDS);
        return (this.store[key] = record);
    }
}

describe('ThreadMetadataService', () => {
    let storage: StubStorage;
    let service: any;

    beforeEach(() => {
        storage = new StubStorage();
        service = new ThreadMetadataService(storage as any);
    });

    it('reads the record of the chat', async () => {
        storage.store[KEY] = { name: 'My Thread', promptCount: 4, marks: {} };
        expect(await service.read('abc')).toEqual({ name: 'My Thread', length: 4 });
        expect(await service.read('unknown')).toEqual({});
    });

    it('sends only what changed', async () => {
        storage.store[KEY] = { name: 'Thread', tags: ['a', 'b'], marks: {} };
        const result = await service.update('abc', (meta: any) => { meta.length = 80; meta.tags = ['b', 'C']; });
        expect(storage.changes).toEqual([{ set: { promptCount: 80 }, addTags: ['c'], removeTags: ['a'] }]);
        expect(result).toEqual({ name: 'Thread', tags: ['b', 'c'], length: 80 });
    });

    it('does not lose concurrent updates', async () => {
        await Promise.all([
            service.update('abc', (meta: any) => { meta.length = 3; }),
            service.update('abc', (meta: any) => { meta.starred = true; }),
        ]);
        expect(storage.store[KEY]).toEqual({ promptCount: 3, starred: true, marks: {} });
    });

    it('sends nothing when nothing changed', async () => {
        storage.store[KEY] = { promptCount: 3, marks: {} };
        await service.update('abc', (meta: any) => { meta.length = 3; });
        expect(storage.changes).toEqual([]);
    });
});

describe('chat id', () => {
    const originalPath = Object.getOwnPropertyDescriptor(window, 'location');

    const setPathname = (pathname: string) => {
        Object.defineProperty(window, 'location', { value: { pathname } as any, configurable: true });
    };

    const restoreLocation = () => {
        if (originalPath) {
            Object.defineProperty(window, 'location', originalPath);
        }
    };

    afterAll(() => restoreLocation());

    it('extracts id from /c/ path', () => {
        setPathname('/g/project/c/12345');
        expect(sitePage.chatId()).toBe('12345');
    });

    it('is null outside of a chat', () => {
        setPathname('/project/overview');
        expect(sitePage.chatId()).toBeNull();
    });
});
