/// <reference path="./meaning.ts" />
/// <reference path="../worker/text-store.ts" />

type MeaningPage = {
    docs(): LibraryDoc[];
    /** There is more to find, or nothing any more. */
    changed(): void;
};

/** Search by meaning: gets the model, keeps what it makes of the messages up to date, and says how far it is. */
class MeaningView {
    private static readonly pausedKey = 'meaning-paused';
    private readonly store = new MeaningStore();
    private readonly texts = new TextStore();
    private readonly index = new MeaningIndex();
    private readonly status = document.getElementById('meaning-status')!;
    private readonly main = document.getElementById('meaning-main') as HTMLButtonElement;
    private readonly removal = document.getElementById('meaning-remove') as HTMLButtonElement;
    private files: Record<string, Blob> | null = null;
    private download: AbortController | null = null;
    private worker: Promise<(request: object) => Promise<any>> | null = null;
    /** Without work for this long, the model gives back its memory, about 450 MB. */
    private static readonly restMs = 60000;
    private rest: ReturnType<typeof setTimeout> | undefined;
    private asked = 0;
    private terminate = () => { /* no worker yet */ };
    private working = false;
    /** Something has changed while it was working. */
    private again = false;
    private question: { text: string; row: Promise<Float32Array> } | null = null;

    constructor(private readonly page: MeaningPage) {
        const on = (button: HTMLButtonElement, action: () => Promise<void>) => button.addEventListener('click', () => {
            action().catch(err => this.fail(err));
        });
        on(this.main, () => this.act());
        on(this.removal, () => this.remove());
    }

    async start() {
        await this.store.keepOnly(Object.keys(MEANING_MODEL.files));
        await this.read();
        this.show();
        if (this.files) await this.sync();
    }

    get isOn() {
        return !!this.files;
    }

    /** Messages it knows, and all there are. */
    count() {
        const docs = this.page.docs().filter(MeaningIndex.has);
        return { known: docs.filter(doc => this.knows(doc)).length, all: docs.length };
    }

    private contextOf(doc: LibraryDoc) {
        return MeaningIndex.contexts(this.page.docs()).get(doc.id) || '';
    }

    private knows(doc: LibraryDoc) {
        return this.index.knows(doc, this.contextOf(doc));
    }

    /** Null while it is off, or knows nothing yet. */
    async near(question: string): Promise<NearHit[] | null> {
        const text = question.trim();
        if (!this.files || !this.index.size || !text) return null;
        if (this.question?.text !== text) {
            const asked = { text, row: this.embed(MEANING_MODEL.question + text) };
            this.question = asked;
            asked.row.catch(() => { if (this.question === asked) this.question = null; });
        }
        const row = await this.question.row;
        return this.index.near(this.page.docs(), row);
    }

    /** Call when the library has changed. */
    async sync() {
        if (!this.files) return;
        this.again = true;
        if (this.working) return;
        this.working = true;
        try {
            // Two library pages would do everything twice.
            await navigator.locks.request(MeaningStore.NAME, async () => {
                // Another page may have done it in the meantime.
                if (this.page.docs().some(doc => MeaningIndex.has(doc) && !this.knows(doc))) await this.read();
                while (this.again && this.files) {
                    this.again = false;
                    await this.catchUp();
                }
            });
        } catch (err) {
            this.fail(err);
            return;
        } finally {
            this.working = false;
        }
        this.show();
    }

    private get paused() {
        return localStorage.getItem(MeaningView.pausedKey) === 'yes';
    }

    private set paused(paused: boolean) {
        if (paused) localStorage.setItem(MeaningView.pausedKey, 'yes');
        else localStorage.removeItem(MeaningView.pausedKey);
    }

    /** What is stored, possibly by another page. */
    private async read() {
        const names = Object.keys(MEANING_MODEL.files);
        const blobs = await Promise.all(names.map(name => this.store.file(name)));
        this.files = blobs.every(Boolean) ? Object.fromEntries(names.map((name, i) => [name, blobs[i]!])) : null;
        this.index.clear();
        if (this.files) this.index.put(await this.store.pieces());
    }

    /** Everything the model has not seen yet, newest first. */
    private async catchUp() {
        const docs = this.page.docs().filter(MeaningIndex.has);
        const here = new Set(docs.map(doc => doc.id));
        const gone = this.index.ids().filter(id => !here.has(id));
        if (gone.length) {
            this.index.remove(gone);
            await this.store.change([], gone);
        }
        const open = docs.filter(doc => !this.knows(doc)).sort((a, b) => b.text!.savedAt - a.text!.savedAt);
        if (!open.length || this.paused) return;
        const began = performance.now();
        const size = (doc: LibraryDoc) => Math.max(200, doc.text!.text.length);
        const all = open.reduce((sum, doc) => sum + size(doc), 0);
        let done = 0;
        let said = 0;
        for (let at = 0; at < open.length && !this.again && !this.paused && this.files; at++) {
            await this.learn(open[at]);
            done += size(open[at]);
            if (performance.now() - said < 500) continue;
            said = performance.now();
            // The first ones include starting the model.
            const left = at > 20 ? (said - began) / done * (all - done) / 60000 : 0;
            this.show(left ? ` About ${left < 1.5 ? 'a minute' : `${Math.round(left).toLocaleString()} minutes`} left.` : '');
        }
        this.page.changed();
    }

    private async learn(doc: LibraryDoc) {
        const { text } = doc;
        const readable = LibraryDocs.readable(text!.text);
        const spans = MeaningIndex.split(readable);
        const context = this.contextOf(doc);
        const pieces = MeaningIndex.texts(readable, spans, context);
        const parts: Float32Array[] = [];
        // One at a time: a question asked meanwhile comes next.
        for (const piece of pieces) {
            parts.push(await this.embed(piece));
            if (!this.files) return;
        }
        const rows = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
        parts.reduce((at, part) => { rows.set(part, at); return at + part.length; }, 0);
        const record: MeaningRecord = {
            id: doc.id, of: text!.updatedAt, model: MEANING_MODEL.id, about: MeaningIndex.hash(context),
            spans: spans.flatMap(({ start, end }) => [start, end]), rows: MeaningIndex.pack(rows),
        };
        // It may have been deleted in the meantime, or all of this by another page. Then nothing of it may stay.
        if (!await this.texts.get(text!.chat, text!.key) || !await this.store.file(MEANING_MODEL.tokenizer)) return;
        await this.store.change([record]);
        this.index.put([record]);
    }

    private async embed(text: string): Promise<Float32Array> {
        this.worker ||= this.launch().catch(err => { this.worker = null; throw err; });
        clearTimeout(this.rest);
        this.asked++;
        try {
            return await (await this.worker)({ type: 'embed', text });
        } finally {
            if (!--this.asked) this.rest = setTimeout(() => this.terminate(), MeaningView.restMs);
        }
    }

    private async launch() {
        const worker = new Worker('library/meaning-worker.js');
        const waiting = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void }>();
        const stop = (reason: string) => {
            worker.terminate();
            this.worker = null;
            waiting.forEach(({ reject }) => reject(new Error(reason)));
            waiting.clear();
        };
        this.terminate = () => stop('Search by meaning was switched off');
        worker.onerror = evt => stop(evt.message || 'The language model could not be started');
        worker.onmessage = ({ data }) => {
            const call = waiting.get(data.id);
            waiting.delete(data.id);
            if (data.error) call?.reject(new Error(data.error));
            else call?.resolve(data.value);
        };
        let last = 0;
        const send = (request: object) => new Promise<any>((resolve, reject) => {
            const id = ++last;
            waiting.set(id, { resolve, reject });
            worker.postMessage({ id, ...request });
        });
        // Half of the computer stays free for everything else.
        const threads = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
        try {
            await send({ type: 'load', model: this.files![MEANING_MODEL.model], tokenizer: this.files![MEANING_MODEL.tokenizer], threads });
        } catch (err) {
            worker.terminate();
            throw err;
        }
        return send;
    }

    private async act() {
        if (this.download) {
            this.download.abort();
        } else if (!this.files) {
            await this.fetchModel();
        } else {
            this.paused = !this.paused;
            this.show();
            if (!this.paused) await this.sync();
        }
    }

    private async fetchModel() {
        this.download = new AbortController();
        const { signal } = this.download;
        const files: Record<string, Blob> = {};
        const all = Object.values(MEANING_MODEL.files).reduce((sum, { size }) => sum + size, 0);
        let got = 0;
        this.show();
        try {
            for (const [name, { path, size, sha256 }] of Object.entries(MEANING_MODEL.files)) {
                const answer = await fetch(MEANING_MODEL.base + path, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
                if (!answer.ok) throw new Error(`huggingface.co answered with ${answer.status}. Try again later.`);
                const parts: Uint8Array[] = [];
                let length = 0;
                for (const reader = answer.body!.getReader(); ;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    parts.push(value);
                    length += value.length;
                    if (length > size) break;
                    got += value.length;
                    this.status.textContent = `Downloading: ${Math.round(got / 1e6)} of ${Math.round(all / 1e6)} MB.`;
                }
                const blob = new Blob(parts as BlobPart[]);
                const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
                if (Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') !== sha256) {
                    throw new Error('The downloaded file is not the expected one, so it was not kept. Try again later.');
                }
                files[name] = blob;
            }
            signal.throwIfAborted();
            await this.store.putFiles(files);
        } catch (err) {
            this.download = null;
            this.show();
            if (!signal.aborted) throw err;
            return;
        }
        this.download = null;
        this.paused = false;
        this.files = files;
        this.show();
        await this.sync();
    }

    private async remove() {
        this.files = null;
        this.question = null;
        this.terminate();
        this.index.clear();
        this.paused = false;
        await this.store.clear();
        this.show();
        this.page.changed();
    }

    private fail(err: unknown) {
        if (!this.files && !this.download && /switched off/.test(String(err))) return; // on purpose
        console.error('[tagalyst]', err);
        this.show();
        this.status.textContent = `That failed: ${(err as Error)?.message || err}`;
    }

    private show(more = '') {
        const { known, all } = this.count();
        const size = Math.round(Object.values(MEANING_MODEL.files).reduce((sum, file) => sum + file.size, 0) / 1e6);
        this.removal.hidden = !this.files;
        this.main.hidden = !!this.files && known >= all && !this.paused;
        this.main.textContent = this.download ? 'Stop' : !this.files ? `Download the model (${size} MB)` : this.paused ? 'Continue' : 'Pause';
        const of = `${known.toLocaleString()} of ${all.toLocaleString()} messages`;
        this.status.textContent = this.download ? 'Downloading…'
            : !this.files ? 'It is off.'
            : known >= all ? `It is on and knows all ${all.toLocaleString()} messages.`
            : this.paused ? `Paused. It knows ${of}.`
            : `It is on and knows ${of} so far. It goes on while the library is open.${more}`;
    }
} // MeaningView

(globalThis as any).MeaningView = MeaningView;
