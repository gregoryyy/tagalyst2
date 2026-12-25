/// <reference path="./thread-index.ts" />
/// <reference path="../utils.ts" />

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
        const run = ++this.run;
        const stop = (evt: Event) => { if (evt.isTrusted) this.stop(); };
        const events = ['wheel', 'keydown', 'mousedown', 'touchstart'];
        events.forEach(type => window.addEventListener(type, stop, { capture: true, passive: true }));
        try {
            const end = performance.now() + JumpService.limitMs;
            let atTop = 0;
            while (run === this.run && performance.now() < end) {
                const item = this.index.items.find(({ key }) => keys.includes(key));
                const scroll = new ScrollSpace(ScrollSpace.findScroller(container));
                if (item?.mounted && item.adapter.element.isConnected) {
                    await this.show(item.adapter.element, run);
                    return;
                }
                const step = item?.offset != null ? item.offset - scroll.viewport / 2 - scroll.top : this.estimate(ranks, scroll);
                // Everything is known, or the neighbours are here without it: the chat has changed.
                if ((!item && this.index.complete) || step === null) break;
                // At the start for a while, and still nothing.
                atTop = scroll.top <= 1 && step < 0 ? atTop + 1 : 0;
                if (atTop > 15) break;
                scroll.scrollTo(scroll.top + step, 'auto');
                await Utils.sleep(200);
            }
            if (run === this.run) Utils.notify('This message is not in the chat any more, or in another version of it.');
        } finally {
            events.forEach(type => window.removeEventListener(type, stop, { capture: true }));
        }
    }

    /** How far to scroll, judging by the messages that are in the page; null if it can't be there. */
    private estimate(ranks: Record<string, number>, scroll: ScrollSpace): number | null {
        const mounted = this.index.items.filter(item => item.mounted && item.adapter.element.isConnected);
        const known = mounted.filter(({ key }) => key in ranks);
        const back = -scroll.viewport * 0.8;
        if (!known.length) return back;
        const first = known[0];
        const last = known[known.length - 1];
        if (ranks[first.key] < 0 && ranks[last.key] > 0) return null;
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
