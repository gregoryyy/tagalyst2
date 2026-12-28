/**
 * Takes the weights out of a language model in ONNX form. The runtime reads such a file by holding it
 * several times: as it is, unpacked, and at last where it works with it. ONNX allows weights to be in
 * a file of their own; then each goes straight to its place. Here that file is the model itself, and
 * the description only says where in it they are.
 *
 * The form is that of Protocol Buffers: fields with a number, a type and, for longer ones, a length.
 */
namespace ModelParts {
    type Field = { id: number; type: number; /** Where it begins, and its content. */ from: number; start: number; end: number };

    /** Smaller ones stay: the runtime needs some of them while it reads the description. */
    const LARGE = 4096;
    /** Of a model, a graph and a weight. */
    const GRAPH = 7;
    const WEIGHT = 5;
    const RAW = 9;
    const EXTERNAL = 13;
    const LOCATION = 14;

    function number(bytes: Uint8Array, at: number): [value: number, next: number] {
        let value = 0;
        for (let i = 0; i < 10; i++) {
            const byte = bytes[at++];
            value += (byte & 127) * 2 ** (7 * i);
            if (byte < 128) return [value, at];
        }
        throw new Error('The language model can\'t be read');
    }

    function* fields(bytes: Uint8Array, start: number, end: number): Generator<Field> {
        for (let at = start; at < end;) {
            const from = at;
            const [tag, first] = number(bytes, at);
            const type = tag % 8;
            let content = first;
            if (type === 0) [, at] = number(bytes, first);
            else if (type === 1) at = first + 8;
            else if (type === 5) at = first + 4;
            else if (type === 2) {
                const [length, next] = number(bytes, first);
                content = next;
                at = next + length;
            } else at = NaN;
            if (!(at <= end)) throw new Error('The language model can\'t be read');
            yield { id: Math.floor(tag / 8), type, from, start: content, end: at };
        }
    }

    function written(value: number): Uint8Array {
        const bytes: number[] = [];
        for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) + 128);
        return Uint8Array.from([...bytes, value]);
    }

    const sizeOf = (parts: Uint8Array[]) => parts.reduce((sum, part) => sum + part.length, 0);
    const field = (id: number, content: Uint8Array[]) => [written(id * 8 + 2), written(sizeOf(content)), ...content];
    const pair = (key: string, value: string) => {
        const text = new TextEncoder();
        return field(EXTERNAL, [...field(1, [text.encode(key)]), ...field(2, [text.encode(value)])]);
    };

    /** The model without its large weights, which it looks for in a file called `name`: `bytes`, as they are. */
    export function describe(bytes: Uint8Array, name: string): Uint8Array {
        const weight = ({ start, end }: Field): Uint8Array[] | null => {
            const all = Array.from(fields(bytes, start, end));
            const raw = all.find(({ id, type }) => id === RAW && type === 2);
            if (!raw || raw.end - raw.start < LARGE) return null;
            return [
                ...all.filter(part => part !== raw).map(part => bytes.subarray(part.from, part.end)),
                ...pair('location', name), ...pair('offset', String(raw.start)), ...pair('length', String(raw.end - raw.start)),
                written(LOCATION * 8), written(1),
            ];
        };
        const rebuilt = (start: number, end: number, id: number, change: (part: Field) => Uint8Array[] | null) =>
            Array.from(fields(bytes, start, end)).flatMap(part => {
                const changed = part.id === id && part.type === 2 ? change(part) : null;
                return changed ? field(id, changed) : [bytes.subarray(part.from, part.end)];
            });
        const parts = rebuilt(0, bytes.length, GRAPH, graph => rebuilt(graph.start, graph.end, WEIGHT, weight));
        const result = new Uint8Array(sizeOf(parts));
        parts.reduce((at, part) => { result.set(part, at); return at + part.length; }, 0);
        return result;
    }
}

(globalThis as any).ModelParts = ModelParts;
