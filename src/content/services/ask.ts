/// <reference path="../../sites/current.ts" />
/// <reference path="./storage.ts" />
/// <reference path="../utils.ts" />

/**
 * Puts a question from the library into the message field of a new chat. It never sends: that is
 * left to the user, who sees everything first.
 */
class AskService {
    private static readonly waitMs = 60000;
    /** The site may replace the field while it starts, and with it the text. */
    private static readonly watchMs = 4000;

    constructor(private readonly storage: StorageService) { }

    async start() {
        if (sitePage.kind() === 'chat') return;
        const text = await this.storage.pendingQuestion();
        if (!text) return;
        const typed = new AbortController();
        let touched = false;
        ['keydown', 'pointerdown', 'paste'].forEach(type =>
            document.addEventListener(type, evt => { touched ||= evt.isTrusted; }, { capture: true, signal: typed.signal }));
        try {
            const end = performance.now() + AskService.waitMs;
            let until = 0;
            let tries = 0;
            while (performance.now() < (until || end)) {
                if (sitePage.kind() === 'chat') break; // sent, or gone elsewhere
                const field = sitePage.messageField();
                if (field && !this.holds(field, text)) {
                    // The user has changed or deleted it.
                    if (until && touched) break;
                    if (++tries > 5) throw new Error('The text does not stay in the field');
                    const before = AskService.contentOf(field).length;
                    await this.fill(field, text);
                    if (this.holds(field, text)) {
                        until = performance.now() + AskService.watchMs;
                        Utils.notify('Your question and the excerpts are in the message field. Look them over, then send.');
                    } else if (AskService.contentOf(field).length > before) {
                        // Trying again would only add the same once more.
                        throw new Error('The field has taken only a part');
                    }
                }
                await Utils.sleep(250);
            }
            if (!until) throw new Error('No message field was found');
            await this.storage.questionDone();
        } catch (err) {
            console.warn('[tagalyst] question', err);
            await this.storage.questionDone();
            Utils.notify('The question could not be put into the message field, or not all of it. Go back to the library, choose “Copy instead” and paste it here.');
        } finally {
            typed.abort();
        }
    }

    /** Editors turn "- " and "1." into lists, and lines into paragraphs. */
    private static plain(text: string) {
        return text.replace(/^\s*\d+[.)]\s/gm, '').replace(/[^\p{L}\p{N}]+/gu, '');
    }

    private static contentOf(field: HTMLElement) {
        // With line breaks, which textContent does not have between paragraphs.
        return AskService.plain(field instanceof HTMLTextAreaElement ? field.value : field.innerText);
    }

    private holds(field: HTMLElement, text: string) {
        return AskService.contentOf(field).includes(AskService.plain(text));
    }

    /** As if typed, so that the site's editor takes it. A draft that is there stays in front. */
    private async fill(field: HTMLElement, text: string) {
        field.focus();
        let draft: string;
        if (field instanceof HTMLTextAreaElement) {
            draft = field.value;
            field.setSelectionRange(draft.length, draft.length);
        } else {
            draft = field.textContent || '';
            const selection = getSelection();
            selection?.selectAllChildren(field);
            selection?.collapseToEnd();
        }
        // The editor hears of a new selection a moment later.
        await Utils.sleep(50);
        document.execCommand('insertText', false, draft.trim() ? `\n\n${text}` : text);
        await Utils.sleep(50);
    }
} // AskService

(globalThis as any).AskService = AskService;
