/** Reads single files out of a ZIP file of any size, without unpacking the rest. */
namespace ZipFile {
    export type Entry = { name: string; stream(): Promise<ReadableStream<Uint8Array>> };

    export async function entries(file: Blob): Promise<Entry[]> {
        const view = async (start: number, end: number) => new DataView(await file.slice(start, end).arrayBuffer());
        // The list of files is at the end, followed by a comment of unknown length.
        const tailStart = Math.max(0, file.size - 65557);
        const tail = await view(tailStart, file.size);
        let at = tail.byteLength - 22;
        while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
        if (at < 0) throw new Error('This is not a complete ZIP file');
        let size = tail.getUint32(at + 12, true);
        let start = tail.getUint32(at + 16, true);
        if (at >= 20 && tail.getUint32(at - 20, true) === 0x07064b50) {
            const large = Number(tail.getBigUint64(at - 12, true));
            const record = await view(large, large + 56);
            size = Number(record.getBigUint64(40, true));
            start = Number(record.getBigUint64(48, true));
        }
        const list = await view(start, start + size);
        const found: Entry[] = [];
        for (let pos = 0; pos + 46 <= list.byteLength && list.getUint32(pos, true) === 0x02014b50;) {
            const [nameLength, extraLength, commentLength] = [28, 30, 32].map(offset => list.getUint16(pos + offset, true));
            const method = list.getUint16(pos + 10, true);
            const name = new TextDecoder().decode(new Uint8Array(list.buffer, pos + 46, nameLength));
            let packed = list.getUint32(pos + 20, true);
            let header = list.getUint32(pos + 42, true);
            const unpackedIsLarge = list.getUint32(pos + 24, true) === 0xffffffff;
            // Sizes beyond 4 GB are in an extra field, in this order and only if they are needed.
            for (let extra = pos + 46 + nameLength; extra < pos + 46 + nameLength + extraLength;) {
                if (list.getUint16(extra, true) === 1) {
                    let value = extra + 4 + (unpackedIsLarge ? 8 : 0);
                    if (packed === 0xffffffff) { packed = Number(list.getBigUint64(value, true)); value += 8; }
                    if (header === 0xffffffff) header = Number(list.getBigUint64(value, true));
                }
                extra += 4 + list.getUint16(extra + 2, true);
            }
            found.push({
                name,
                async stream() {
                    const local = await view(header, header + 30);
                    const from = header + 30 + local.getUint16(26, true) + local.getUint16(28, true);
                    const data = file.slice(from, from + packed).stream() as ReadableStream<Uint8Array>;
                    if (method === 0) return data;
                    if (method !== 8) throw new Error(`${name} is packed in a way that is not supported`);
                    return data.pipeThrough(new (globalThis as any).DecompressionStream('deflate-raw'));
                },
            });
            pos += 46 + nameLength + extraLength + commentLength;
        }
        return found;
    }
}

(globalThis as any).ZipFile = ZipFile;
