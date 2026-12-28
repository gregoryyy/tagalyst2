/// <reference path="./zip.ts" />
/// <reference path="../sites/history-formats.ts" />

/**
 * Reads the file a site gives its users when they ask for their data. The formats are not
 * documented and change: what is not recognised is left out and counted.
 */
namespace HistoryImport {
    /** Each chat of the file, one after the other; null for one that could not be read. */
    export async function* read(file: File): AsyncGenerator<ImportedChat | null> {
        const zipped = new Uint8Array(await file.slice(0, 2).arrayBuffer());
        let streams: Array<() => Promise<ReadableStream<Uint8Array>>>;
        if (zipped[0] === 0x50 && zipped[1] === 0x4b) {
            // Large histories come in several files.
            const entries = await ZipFile.entries(file);
            const parts = entries.filter(({ name }) => HistoryForm.FILES.test(name));
            if (!parts.length && entries.some(({ name }) => HistoryForm.PAGES.test(name))) {
                throw new Error('This file has the activity as a web page. Choose JSON as the format for “My Activity” at Google Takeout');
            }
            if (!parts.length) throw new Error('There are no chats in this file');
            streams = parts.sort((a, b) => a.name.localeCompare(b.name)).map(part => () => part.stream());
        } else if (zipped[0] === 0x1f && zipped[1] === 0x8b) {
            throw new Error('This is a .tgz file. Choose .zip as the file type at Google Takeout');
        } else {
            streams = [async () => file.stream() as ReadableStream<Uint8Array>];
        }
        for (const open of streams) {
            for await (const item of items(await open())) {
                let chat: ImportedChat | null = null;
                try {
                    const parsed = JSON.parse(item);
                    for (const format of historyFormats) chat ||= format(parsed);
                } catch (err) {
                    console.info('[tagalyst] chat not read', err);
                }
                yield chat;
            }
        }
    }

    /** The elements of a JSON list as strings. The whole file could be too long for one. */
    export async function* items(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        let rest = '';
        let at = 0;
        let depth = 0;
        let quoted = false;
        let start = -1;
        for (;;) {
            const { value, done } = await reader.read();
            rest += value ? decoder.decode(value, { stream: true }) : '';
            for (; at < rest.length; at++) {
                const c = rest.charCodeAt(at);
                if (quoted) {
                    if (c === 92) at++; // the character after a backslash
                    else if (c === 34) quoted = false;
                } else if (c === 34) {
                    if (!depth) throw new Error('This is not a list of chats');
                    quoted = true;
                } else if (c === 123 || c === 91) {
                    if (!depth && c !== 91) throw new Error('This is not a list of chats');
                    if (++depth === 2) start = at;
                } else if (c === 125 || c === 93) {
                    if (--depth === 1) {
                        yield rest.slice(start, at + 1);
                        rest = rest.slice(at + 1);
                        at = -1;
                        start = -1;
                    }
                }
            }
            if (start < 0) { at -= rest.length; rest = ''; }
            if (done) break;
        }
        if (depth) throw new Error('The file is incomplete');
    }
}

(globalThis as any).HistoryImport = HistoryImport;
