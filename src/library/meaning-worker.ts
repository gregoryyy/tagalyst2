/**
 * Runs the language model, away from the page so that it stays quick. A worker of its own:
 * nothing here may collide with the names of the library page.
 */
(() => {
    type Request = { id: number; type: 'load'; model: Blob; tokenizer: Blob; threads: number } | { id: number; type: 'embed'; texts: string[] };
    /** The model takes up to 512; it was trained on shorter texts, and long ones cost time. */
    const MOST_TOKENS = 256;
    const scope = globalThis as any;
    const vendor = (name: string) => new URL(`../vendor/${name}`, scope.location.href).href;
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
        session = await ort.InferenceSession.create(new Uint8Array(await model.arrayBuffer()), { executionProviders: ['wasm'] });
    }

    /** One row per text, each of length 1. */
    async function embed(texts: string[]) {
        const tokens: number[][] = texts.map(text => {
            const { ids } = tokenizer.encode(text);
            return ids.length > MOST_TOKENS ? [...ids.slice(0, MOST_TOKENS - 1), ids[ids.length - 1]] : ids;
        });
        const width = Math.max(1, ...tokens.map(ids => ids.length));
        const ids = new BigInt64Array(texts.length * width).fill(1n);
        const mask = new BigInt64Array(texts.length * width);
        tokens.forEach((row, n) => row.forEach((token, i) => {
            ids[n * width + i] = BigInt(token);
            mask[n * width + i] = 1n;
        }));
        const tensor = (data: BigInt64Array) => new ort.Tensor('int64', data, [texts.length, width]);
        const given: Record<string, any> = { input_ids: tensor(ids), attention_mask: tensor(mask), token_type_ids: tensor(new BigInt64Array(ids.length)) };
        const { last_hidden_state: output } = await session.run(Object.fromEntries(session.inputNames.map((name: string) => [name, given[name]])));
        const dims = output.dims[2];
        const rows = new Float32Array(texts.length * dims);
        tokens.forEach((row, n) => {
            const sum = rows.subarray(n * dims, (n + 1) * dims);
            row.forEach((_, i) => { for (let d = 0; d < dims; d++) sum[d] += output.data[(n * width + i) * dims + d]; });
            const length = Math.hypot(...sum) || 1;
            sum.forEach((value, d) => { sum[d] = value / length; });
        });
        return rows;
    }

    // One after the other, also when several are asked for at once.
    let queue: Promise<unknown> = Promise.resolve();
    scope.onmessage = ({ data }: MessageEvent<Request>) => {
        queue = queue.then(async () => {
            try {
                const value = data.type === 'load' ? await load(data) : await embed(data.texts);
                scope.postMessage({ id: data.id, value });
            } catch (err) {
                scope.postMessage({ id: data.id, error: String((err as Error)?.message || err) });
            }
        });
    };
})();
