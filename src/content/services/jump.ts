/// <reference path="./thread-index.ts" />
/// <reference path="../utils.ts" />
/// <reference path="../dom/thread-dom.ts" />
/// <reference path="../dom/message-adapters.ts" />

/** From the library: the message's names, and the places of its neighbours relative to it. */
type JumpTarget = { keys: string[]; ranks: Record<string, number> };

/**
 * Goes to a message, also in a chat that keeps only the part around the viewport in the page.
 * Stops as soon as the user scrolls or types.
 */
class JumpService {
    private static readonly limitMs = 60000;
    private run = 0;

    constructor(private readonly index: ThreadIndex) { }

    stop() {
        this.run += 1;
    }

    async goTo({ keys, ranks }: JumpTarget, container: HTMLElement) {
        await this.untilStopped(async run => {
            const end = performance.now() + JumpService.limitMs;
            let atTop = 0;
            while (run === this.run && performance.now() < end) {
                const item = this.index.items.find(({ key }) => keys.includes(key));
                const scroll = new ScrollSpace(ScrollSpace.findScroller(container));
                if (item?.mounted && item.adapter.element.isConnected) {
                    await this.show(item.adapter.element, run);
                    return;
                }
                const step = item?.offset != null ? item.offset + scroll.origin - scroll.viewport / 2 - scroll.top : this.estimate(ranks, scroll);
                // Everything is known, or the neighbours are here without it: the chat has changed.
                if ((!item && this.index.complete) || step === null) break;
                // At the start for a while, and still nothing.
                atTop = scroll.top <= 1 && step < 0 ? atTop + 1 : 0;
                if (atTop > 15) break;
                scroll.scrollTo(scroll.top + step, 'auto');
                await Utils.sleep(200);
            }
            if (run === this.run) Utils.notify('This message is not in the chat any more, or in another version of it.');
        });
    }

    /** Runs something that scrolls, until the user does. */
    private async untilStopped(action: (run: number) => Promise<void>) {
        const run = ++this.run;
        const stop = (evt: Event) => { if (evt.isTrusted) this.stop(); };
        const events = ['wheel', 'keydown', 'mousedown', 'touchstart'];
        events.forEach(type => window.addEventListener(type, stop, { capture: true, passive: true }));
        try {
            await action(run);
        } finally {
            events.forEach(type => window.removeEventListener(type, stop, { capture: true }));
        }
    }

    /** Scrolls from the end to the start, so that the index gets to know every message, and back. */
    async loadAll(container: HTMLElement, progress: (count: number) => void) {
        await this.untilStopped(async run => {
            const space = () => new ScrollSpace(ScrollSpace.findScroller(container));
            const start = space();
            const fromEnd = start.height - start.top;
            const top = (el: Element) => el.getBoundingClientRect().top;
            const seen = this.index.items.find(({ mounted, adapter }) => mounted && adapter.element.getBoundingClientRect().bottom > 0);
            const seenTop = seen ? top(seen.adapter.element) : 0;
            start.scrollTo(start.height, 'auto');
            await this.settle(container);
            const end = performance.now() + 5 * 60000;
            let said = performance.now();
            let waited = 0;
            let tries = 0;
            let last = '';
            let count = 0;
            while (run === this.run && !this.index.complete && performance.now() < end && waited < 40) {
                const scroll = space();
                // The place nearest to the end before which something is missing. When the site corrects
                // heights the view can jump over messages, so that is not always the first one.
                const key = this.index.gaps().pop();
                const gap = key ? this.index.get(key) : undefined;
                if (!gap) break;
                // The site can be slow: go on only when something new is there, else wait.
                tries = gap.key === last ? tries + 1 : 0;
                waited = gap.key === last && this.index.items.length === count ? waited + 1 : 0;
                last = gap.key;
                count = this.index.items.length;
                if (!gap.mounted || !gap.adapter.element.isConnected) {
                    const at = this.index.items.indexOf(gap);
                    const ranks = Object.fromEntries(this.index.items.map((item, i) => [item.key, i - at]));
                    const step = gap.offset !== null && (!tries || waited % 12 === 11)
                        ? gap.offset + scroll.origin - scroll.viewport / 2 - scroll.top : this.estimate(ranks, scroll);
                    if (step !== null) scroll.scrollTo(scroll.top + step, 'auto');
                } else if (waited < 2 || waited % 10 === 0) {
                    // The message stays in view, so nothing between is missed. If that brings nothing, it
                    // is a very long one: go on inside it.
                    const next = scroll.toOffset(top(gap.adapter.element)) - scroll.viewport * 0.8;
                    scroll.scrollTo(Math.max(0, waited > 1 ? Math.min(next, scroll.top - scroll.viewport * 0.5) : next), 'auto');
                }
                await this.settle(container);
                if (performance.now() - said > 1000) {
                    said = performance.now();
                    progress(this.index.items.length);
                }
            }
            if (run !== this.run) return;
            const scroll = space();
            scroll.scrollTo(scroll.height - fromEnd, 'auto');
            await this.settle(container);
            const back = seen && this.index.get(seen.key);
            if (run === this.run && back?.mounted) scroll.scrollTo(scroll.top + top(back.adapter.element) - seenTop, 'auto');
        });
    }

    /** Waits until the index has taken over what the page shows now. */
    private async settle(container: HTMLElement) {
        await Utils.sleep(120);
        const known = () => ThreadDom.defaultEnumerateMessages(container).every(el => {
            const item = this.index.get(DomMessageAdapter.for(el).key);
            return item?.mounted && item.adapter.element === el;
        });
        for (let i = 0; i < 40 && !known(); i++) await Utils.sleep(50);
    }

    /** How far to scroll, judging by the messages that are in the page; null if it can't be there. */
    private estimate(ranks: Record<string, number>, scroll: ScrollSpace): number | null {
        const mounted = this.index.items.filter(item => item.mounted && item.adapter.element.isConnected);
        const known = mounted.filter(({ key }) => key in ranks);
        const back = -scroll.viewport * 0.8;
        if (!known.length) return back;
        const first = known[0];
        const last = known[known.length - 1];
        if (ranks[first.key] < 0 && ranks[last.key] > 0) {
            // Between two of them: gone if they are neighbours. But some sites keep the end of the chat
            // in the page, and then what is missing comes after the one before.
            const after = known.findIndex(({ key }) => ranks[key] > 0);
            const before = known[after - 1].adapter.element.getBoundingClientRect();
            const next = known[after].adapter.element.getBoundingClientRect();
            if (next.top - before.bottom < 200) return null;
            const average = Math.max(20, before.height);
            return before.bottom + (-ranks[known[after - 1].key] - 1) * average - scroll.viewport * 0.5;
        }
        const boxes = mounted.map(({ adapter }) => adapter.element.getBoundingClientRect());
        const average = Math.max(20, (boxes[boxes.length - 1].bottom - boxes[0].top) / mounted.length);
        const step = ranks[first.key] > 0 ? -ranks[first.key] * average : -ranks[last.key] * average;
        // At least far enough to load something new.
        return Math.sign(step) * Math.max(Math.abs(step), scroll.viewport * 0.5);
    }

    private async show(el: HTMLElement, run: number) {
        // The page can still move while its parts load.
        for (let i = 0; i < 4 && run === this.run && el.isConnected; i++) {
            const { top, height } = el.getBoundingClientRect();
            const room = window.innerHeight;
            if (top < 60 || top + Math.min(height, room / 2) > room - 100) {
                el.scrollIntoView({ block: height > room * 0.7 ? 'start' : 'center' });
                if (height > room * 0.7) {
                    const scroll = new ScrollSpace(ScrollSpace.findScroller(el));
                    scroll.scrollTo(scroll.top - 80, 'auto');
                }
            }
            if (i === 0) el.classList.add('ext-jump-target');
            await Utils.sleep(300);
        }
        setTimeout(() => el.classList.remove('ext-jump-target'), 2500);
    }
} // JumpService

(globalThis as any).JumpService = JumpService;
