import { describe, expect, it, beforeEach } from '@jest/globals';
import { tagalystStorage } from '../test-exports';
import chromeMock from '../mocks/chrome';

// Ensure the global chrome uses the same mock instance
(global as any).chrome = chromeMock;

describe('tagalystStorage', () => {
    beforeEach(async () => {
        await tagalystStorage.clear();
    });

    it('reads empty when no keys exist', async () => {
        const result = await tagalystStorage.read(['missing']);
        expect(result).toEqual({ missing: undefined });
    });

    it('writes and reads back records', async () => {
        await tagalystStorage.write({ a: 1, b: { c: 2 } });
        const result = await tagalystStorage.read(['a', 'b']);
        expect(result).toEqual({ a: 1, b: { c: 2 } });
    });

    it('no-ops on empty write', async () => {
        const before = await tagalystStorage.readAll();
        await tagalystStorage.write({});
        const after = await tagalystStorage.readAll();
        expect(after).toEqual(before);
    });

    it('clears all data', async () => {
        await tagalystStorage.write({ x: 1, y: 2 });
        await tagalystStorage.clear();
        const result = await tagalystStorage.readAll();
        expect(result).toEqual({});
    });

    it('readAll returns all keys', async () => {
        await tagalystStorage.write({ k1: 'v1', k2: 2 });
        const all = await tagalystStorage.readAll();
        expect(all).toEqual({ k1: 'v1', k2: 2 });
    });

    it('read handles null keys as readAll', async () => {
        await tagalystStorage.write({ key: 'val' });
        const result = await tagalystStorage.read(null as any);
        expect(result).toEqual({ key: 'val' });
    });

    describe('migrate', () => {
        it('gives a project chat the key it has outside of the project', async () => {
            await tagalystStorage.write({
                '-g-g-p-1-vitamin-c-notes-c-6a-b:m1': { starred: true },
                '-c-77:m9': { tags: ['x'] },
                '-g-g-p-1-project:m': { note: 'not a chat' },
                __tagalyst_thread__6a: { name: 'n' },
            });
            expect(await tagalystStorage.migrate()).toBe(1);
            expect(await tagalystStorage.readAll()).toEqual({
                '-c-6a-b:m1': { starred: true },
                '-c-77:m9': { tags: ['x'] },
                '-g-g-p-1-project:m': { note: 'not a chat' },
                __tagalyst_thread__6a: { name: 'n' },
                __tagalyst_schema__: 2,
            });
            expect(await tagalystStorage.migrate()).toBe(0);
        });

        it('keeps everything when a message was marked in both places', async () => {
            const h = (id: string, start: number) => ({ id, start, end: start + 1 });
            await tagalystStorage.write({
                '-c-1:m': { tags: ['a'], note: 'new', highlights: [h('p', 5)] },
                '-g-g-p-1-c-1:m': { starred: true, tags: ['a', 'b'], note: 'old', highlights: [h('p', 5), h('q', 1)] },
            });
            await tagalystStorage.migrate();
            const all = await tagalystStorage.readAll();
            expect(all['-c-1:m']).toEqual({
                starred: true, tags: ['a', 'b'], note: 'new\nold', highlights: [h('q', 1), h('p', 5)],
            });
            expect(all['-g-g-p-1-c-1:m']).toBeUndefined();
        });

        it('deletes nothing when saving fails', async () => {
            await tagalystStorage.write({ '-g-g-p-1-c-1:m': { starred: true } });
            const set = chromeMock.storage.local.set;
            (chromeMock as any).runtime = { lastError: null };
            chromeMock.storage.local.set = (_items: any, cb: () => void) => {
                (chromeMock as any).runtime.lastError = { message: 'quota' };
                cb();
                (chromeMock as any).runtime.lastError = null;
            };
            await expect(tagalystStorage.migrate()).rejects.toThrow('quota');
            chromeMock.storage.local.set = set;
            delete (chromeMock as any).runtime;
            expect(await tagalystStorage.readAll()).toEqual({ '-g-g-p-1-c-1:m': { starred: true } });
        });
    });
});
