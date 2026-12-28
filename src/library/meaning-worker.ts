/// <reference path="./model-parts.ts" />

/**
 * Runs the language model, away from the page so that it stays quick. A worker of its own:
 * nothing here may collide with the names of the library page.
 */
(() => {
    type Request = { id: number; type: 'load'; model: Blob; tokenizer: Blob; threads: number } | { id: number; type: 'embed'; text: string };
    /** The model takes more, but long texts cost time. */
    const MOST_TOKENS = 256;
    /** Of 768. The model is made so that the first ones are enough. */
    const DIMS = 256;
    const scope = globalThis as any;
    const vendor = (name: string) => new URL(`../vendor/${name}`, scope.location.href).href;
    scope.importScripts('model-parts.js');
    let ort: any;
    let tokenizer: any;
    let session: any;

    async function load({ model, tokenizer: description, threads }: Extract<Request, { type: 'load' }>) {
        ort = await import(vendor('ort.wasm.min.mjs'));
        const { Tokenizer } = await import(vendor('tokenizers.min.mjs'));
        // By default it would load its other half from the web, which an extension may not do.
        ort.env.wasm.wasmPaths = vendor('');
        ort.env.wasm.numThreads = scope.crossOriginIsolated ? threads : 1;
        tokenizer = new Tokenizer(JSON.parse(await description.text()), { unk_token: '<unk>' });
        const bytes = new Uint8Array(await model.arrayBuffer());
        session = await ort.InferenceSession.create(ModelParts.describe(bytes, 'weights'), {
            executionProviders: ['wasm'], externalData: [{ path: 'weights', data: bytes }],
        });
        // Now they are where the runtime needs them. Left alone, this copy could stay for a long time.
        (bytes.buffer as any).transfer?.(0);
    }

    /** One row of length 1. */
    async function embed(text: string) {
        const all: number[] = tokenizer.encode(text).ids;
        const ids = all.length > MOST_TOKENS ? [...all.slice(0, MOST_TOKENS - 1), all[all.length - 1]] : all;
        const tensor = (numbers: number[]) => new ort.Tensor('int64', BigInt64Array.from(numbers, BigInt), [1, ids.length]);
        const { sentence_embedding: output } = await session.run({ input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)) }, ['sentence_embedding']);
        const row = Float32Array.from(output.data.slice(0, DIMS));
        const length = Math.hypot(...row) || 1;
        return row.map(value => value / length);
    }

    // One after the other, also when several are asked for at once.
    let queue: Promise<unknown> = Promise.resolve();
    scope.onmessage = ({ data }: MessageEvent<Request>) => {
        queue = queue.then(async () => {
            try {
                const value = data.type === 'load' ? await load(data) : await embed(data.text);
                scope.postMessage({ id: data.id, value });
            } catch (err) {
                scope.postMessage({ id: data.id, error: String((err as Error)?.message || err) });
            }
        });
    };
})();
