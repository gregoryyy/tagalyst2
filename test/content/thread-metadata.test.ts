import { describe, expect, it, beforeEach } from '@jest/globals';
import { ThreadMetadataService, deriveThreadId } from '../test-exports';

class StubStorage {
    public written: Record<string, any> = {};
    public store: Record<string, any> = {};
    async read(keys: string[]) {
        const res: Record<string, any> = {};
        keys.forEach(k => { res[k] = this.store[k]; });
        return res;
    }
    async write(record: Record<string, any>) {
        Object.assign(this.store, record);
        Object.assign(this.written, record);
    }
}

describe('ThreadMetadataService', () => {
    let storage: StubStorage;
    let service: any;

    beforeEach(() => {
        storage = new StubStorage();
        service = new ThreadMetadataService(storage as any);
    });

    it('reads stored metadata', async () => {
        storage.store['__tagalyst_thread__abc'] = { name: 'My Thread' };
        const meta = await service.read('abc');
        expect(meta).toEqual({ name: 'My Thread' });
    });

    it('writes metadata under prefixed key', async () => {
        await service.write('abc', { name: 'Thread', tags: ['x'] });
        expect(storage.store['__tagalyst_thread__abc']).toEqual({ name: 'Thread', tags: ['x'] });
    });

    it('changes one field and keeps the others', async () => {
        storage.store['__tagalyst_thread__abc'] = { name: 'Thread', size: 10 };
        const result = await service.update('abc', (meta: any) => { meta.length = 80; });
        expect(storage.store['__tagalyst_thread__abc']).toEqual({ name: 'Thread', size: 10, length: 80 });
        expect(result.length).toBe(80);
    });

    it('does not lose concurrent updates', async () => {
        await Promise.all([
            service.update('abc', (meta: any) => { meta.length = 3; }),
            service.update('abc', (meta: any) => { meta.starred = true; }),
        ]);
        expect(storage.store['__tagalyst_thread__abc']).toEqual({ length: 3, starred: true });
    });

    it('writes nothing when nothing changed', async () => {
        storage.store['__tagalyst_thread__abc'] = { length: 3 };
        await service.update('abc', (meta: any) => { meta.length = 3; });
        expect(storage.written).toEqual({});
    });
});

describe('deriveThreadId', () => {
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
        expect(deriveThreadId()).toBe('12345');
    });

    it('falls back to Utils.getThreadKey when no match', () => {
        setPathname('/project/overview');
        (global as any).Utils = {
            getThreadKey: () => 'fallback-id',
        };
        expect(deriveThreadId()).toBe('fallback-id');
    });
});
