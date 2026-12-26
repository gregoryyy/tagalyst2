/**
 * Debounces render work via requestAnimationFrame to avoid redundant passes.
 */
class RenderScheduler {
    private rafId: number | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private renderer: (() => Promise<void>) | null = null;
    private inflight = false;
    private pending = false;

    /**
     * Sets the current renderer callback.
     */
    setRenderer(renderer: () => Promise<void>) {
        this.renderer = renderer;
    }

    /**
     * Requests a render tick, optionally swapping the renderer.
     */
    request(renderer?: () => Promise<void>) {
        if (renderer) this.renderer = renderer;
        const target = renderer ?? this.renderer;
        if (!target) return;
        if (this.inflight) {
            this.pending = true;
            return;
        }
        this.cancel();
        const draw = () => {
            this.cancel();
            const start = performance.now();
            this.inflight = true;
            try {
                const res = target();
                if (res && typeof (res as any).then === 'function') {
                    (res as Promise<void>).catch(err => {
                        // eslint-disable-next-line no-console
                        console.error('RenderScheduler error', err);
                    }).finally(() => this.finish(start));
                } else {
                    this.finish(start);
                }
            } catch (err) {
                // eslint-disable-next-line no-console
                console.error('RenderScheduler error', err);
                this.finish(start);
            }
        };
        // A page nobody sees gets no frames, but its chat is to be saved all the same.
        if (document.hidden) this.timer = setTimeout(draw, 100);
        else this.rafId = requestAnimationFrame(draw);
    }

    private cancel() {
        if (this.rafId) cancelAnimationFrame(this.rafId);
        if (this.timer) clearTimeout(this.timer);
        this.rafId = this.timer = null;
    }

    private finish(start: number) {
        this.inflight = false;
        if (this.pending) {
            this.pending = false;
            this.request();
        }
        const duration = performance.now() - start;
        if (duration > 50) {
            // eslint-disable-next-line no-console
            console.warn(`RenderScheduler: slow render ${duration.toFixed(1)}ms`);
        }
    }
} // RenderScheduler

// Expose globally for tests/debug helpers.
(globalThis as any).RenderScheduler = RenderScheduler;
