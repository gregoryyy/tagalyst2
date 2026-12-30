/// <reference path="./storage.ts" />
/// <reference path="./thread-index.ts" />

/**
 * Hands the text of the open chat to the store, once it has stopped changing. Works in small
 * steps: turning a long chat into Markdown takes a while.
 */
class ChatTextService {
    private static readonly quietMs = 2000;
    private static readonly sliceMs = 8;
    private static readonly batchSize = 200;
    private timer: number | null = null;
    private run = 0;
    private working = 0;
    /** The store knows that it has the whole chat. */
    private saidComplete = false;
    private threadKey = '';
    private last: [string, ChatRecord | null, boolean] | null = null;
    /** What was saved of each message, to send only what is new. */
    private readonly sent = new Map<string, string>();

    constructor(private readonly storage: StorageService, private readonly index: ThreadIndex) { }

    /** Call after every render. */
    schedule(threadKey: string, chat: ChatRecord | null, keepTexts: boolean) {
        if (threadKey !== this.threadKey) this.reset();
        this.threadKey = threadKey;
        this.last = [threadKey, chat, keepTexts];
        if (this.timer) clearTimeout(this.timer);
        const run = ++this.run;
        this.timer = window.setTimeout(() => {
            this.timer = null;
            this.working += 1;
            this.capture(run, chat, keepTexts).catch(err => console.error('[tagalyst] saving texts failed', err))
                .finally(() => { this.working -= 1; });
        }, ChatTextService.quietMs);
    }

    /** Call when a message goes on: its text is not to be saved yet. */
    postpone() {
        if (this.last) this.schedule(...this.last);
    }

    /** Everything seen so far is saved. */
    get isIdle() {
        return !this.timer && !this.working;
    }

    /** Resolves when the whole chat is saved; false when it isn't, such as when texts are not kept. */
    async whenWhole(): Promise<boolean> {
        const { threadKey } = this;
        const end = performance.now() + 15000;
        while (threadKey === this.threadKey && performance.now() < end) {
            if (this.isIdle) return this.saidComplete;
            await Utils.sleep(100);
        }
        return false;
    }

    reset() {
        this.run += 1;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.threadKey = '';
        this.last = null;
        this.sent.clear();
        this.saidComplete = false;
    }

    private async capture(run: number, chat: ChatRecord | null, keepTexts: boolean) {
        const { threadKey } = this;
        const { items, complete } = this.index;
        const whole = keepTexts && complete && this.index.endSeen;
        const batch: MessageFacts[] = [];
        let sliceEnd = performance.now() + ChatTextService.sliceMs;
        for (let i = 0; i < items.length; i++) {
            if (performance.now() > sliceEnd) {
                await Utils.sleep(20);
                if (run !== this.run) return;
                sliceEnd = performance.now() + ChatTextService.sliceMs;
            }
            const writtenAt = this.index.written.at(items[i].key);
            const { adapter, key, gapBefore, markdown, stored, size } = items[i];
            if (stored) continue;
            // Without the texts, only what belongs to a mark is of use.
            if (!keepTexts && !Records.findMark(chat, key)) continue;
            const ordinal = complete ? i : undefined;
            const prev = i > 0 ? (gapBefore ? undefined : items[i - 1].key) : (complete ? null : undefined);
            // Formulas and diagrams can be drawn after the text is there.
            const drawn = items[i].mounted ? adapter.element.querySelectorAll('svg, .katex, pre').length : markdown?.length;
            const state = [drawn, adapter.getText().length, Utils.hashString(adapter.getText()), ordinal, prev, writtenAt,
                // A little higher or lower is not worth saving.
                size ? Math.round(5 * Math.log(size.height)) : ''].join('|');
            if (this.sent.get(key) === state) continue;
            if (!items[i].mounted && markdown === null) continue;
            batch.push(this.storage.describe(adapter, { ordinal, prev, ...(prev === null ? { start: true } : {}), ...(writtenAt ? { writtenAt } : {}), ...size, ...(items[i].mounted ? {} : { text: markdown! }) }));
            this.sent.set(key, state);
        }
        for (let at = 0; at < batch.length; at += ChatTextService.batchSize) {
            const part = batch.slice(at, at + ChatTextService.batchSize);
            try {
                await this.storage.saveTexts(threadKey, part);
            } catch (err) {
                batch.slice(at).forEach(({ key }) => this.sent.delete(key));
                throw err;
            }
        }
        if (!whole || run !== this.run || (this.saidComplete && !batch.length)) return;
        await this.storage.saveTexts(threadKey, [], true);
        this.saidComplete = true;
    }
} // ChatTextService

(globalThis as any).ChatTextService = ChatTextService;
