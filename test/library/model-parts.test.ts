/** A model in the form of Protocol Buffers, put together by hand. */
import { TextDecoder, TextEncoder } from 'util';
import { ModelParts } from '../test-exports';

Object.assign(globalThis, { TextDecoder, TextEncoder });

const varint = (value: number): number[] => (value > 127 ? [(value % 128) + 128, ...varint(Math.floor(value / 128))] : [value]);
const field = (id: number, content: number[]) => [...varint(id * 8 + 2), ...varint(content.length), ...content];
const text = (value: string) => Array.from(new TextEncoder().encode(value));
const weight = (name: string, raw: number[]) => field(5, [8, 3, 16, 3, ...field(8, text(name)), ...field(9, raw)]);

type Part = { id: number; value: number | Uint8Array };
function read(bytes: Uint8Array): Part[] {
    const parts: Part[] = [];
    let at = 0;
    const number = () => { let value = 0; for (let i = 0; ; i++) { const byte = bytes[at++]; value += (byte & 127) * 128 ** i; if (byte < 128) return value; } };
    while (at < bytes.length) {
        const tag = number();
        const n = number();
        parts.push({ id: tag >> 3, value: tag % 8 ? bytes.subarray(at, at += n) : n });
    }
    return parts;
}
const all = (parts: Part[], id: number) => parts.filter(part => part.id === id).map(part => part.value as Uint8Array);
const string = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('ModelParts', () => {
    const large = Array.from({ length: 5000 }, (_, i) => i % 251);
    const small = [1, 2, 3];
    const model = Uint8Array.from([
        8, 7, ...field(2, text('maker')),
        ...field(7, [...field(1, text('a step')), ...weight('large', large), ...weight('small', small), ...field(11, text('input'))]),
        ...field(8, [16, 14]),
    ]);

    it('says where the large weights are, and leaves everything else', () => {
        const described = ModelParts.describe(model, 'weights');
        expect(described.length).toBeLessThan(300);
        const parts = read(described);
        expect(parts.map(({ id }) => id)).toEqual([1, 2, 7, 8]);
        const graph = read(all(parts, 7)[0]);
        expect(graph.map(({ id }) => id)).toEqual([1, 5, 5, 11]);
        const [first, second] = all(graph, 5).map(read);
        expect(string(all(first, 8)[0])).toBe('large');
        expect(all(first, 9)).toEqual([]);
        expect(first.find(({ id }) => id === 14)!.value).toBe(1);
        const place = Object.fromEntries(all(first, 13).map(entry => read(entry).map(({ value }) => string(value as Uint8Array))));
        expect(place.location).toBe('weights');
        expect(Array.from(model.subarray(+place.offset, +place.offset + +place.length))).toEqual(large);
        expect(Array.from(all(second, 9)[0])).toEqual(small);
        expect(second.some(({ id }) => id === 13 || id === 14)).toBe(false);
    });

    it('refuses what is cut off', () => {
        expect(() => ModelParts.describe(model.subarray(0, 3000), 'weights')).toThrow('can\'t be read');
        expect(() => ModelParts.describe(Uint8Array.from([255, 255]), 'weights')).toThrow('can\'t be read');
    });
});
