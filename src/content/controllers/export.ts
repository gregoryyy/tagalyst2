/// <reference path="../../sites/current.ts" />
/**
 * Handles Markdown export for full threads or focused subsets.
 */
class ExportController {
    /**
     * Copies Markdown for either the whole thread or focused messages only.
     */
    async copyThread(container: HTMLElement, focusOnly: boolean) {
        try {
            if (!focusOnly && !threadIndex.complete) {
                Utils.notify('Loading the whole chat… Scroll or press a key to stop.');
                await jumpService.loadAll(container, count => Utils.notify(`Loading the whole chat… ${count} messages. Scroll or press a key to stop.`));
            }
            const markdown = this.buildMarkdown(threadIndex.items, focusOnly, threadIndex.complete);
            if (!markdown) {
                Utils.notify(focusOnly ? 'Nothing copied: no message is marked. Star some, choose a tag or search first.' : 'Nothing copied: no text was found.');
                return;
            }
            const count = threadIndex.items.length;
            await this.write(markdown, focusOnly
                ? `Copied the marked messages${threadIndex.complete ? '' : ' of the part loaded so far'}.`
                : threadIndex.complete ? `Copied ${count} messages.` : `Copied only the ${count} messages that were loaded.`);
        } catch (err) {
            console.error('Export failed', err);
            Utils.notify('Copying failed. Click into the page and try again.');
        }
    }

    /** The browser refuses if the user has gone to another window meanwhile, or clicked too long ago. */
    private async write(markdown: string, done: string) {
        try {
            await navigator.clipboard.writeText(markdown);
            Utils.notify(done);
        } catch (err) {
            console.info('[tagalyst] clipboard', err);
            Utils.notify('The text is ready.', { label: 'Copy now', run: () => { this.write(markdown, done); } });
        }
    }

    /** Lists prompts with their answers; with `focusOnly`, the pairs in which a message is focused. Not
     * `numbered` while the start of the chat is missing, as the numbers would be wrong. */
    buildMarkdown(items: IndexedMessage[], focusOnly: boolean, numbered = true): string {
        const pairs = new Map<number, IndexedMessage[]>();
        items.forEach(item => pairs.set(item.pairIndex, [...(pairs.get(item.pairIndex) || []), item]));
        const sections: string[] = [];
        pairs.forEach((pair, index) => {
            if (focusOnly && !pair.some(item => focusController.isItemFocused(item))) return;
            const textOf = (user: boolean) => pair
                .filter(item => (item.role === 'user') === user)
                .map(item => (item.mounted ? this.messageMarkdown(item.adapter) : item.markdown ?? item.adapter.getText()))
                .filter(Boolean)
                .join('\n\n');
            const number = numbered ? `${index + 1}. ` : '';
            const query = textOf(true);
            const response = textOf(false);
            if (query) sections.push(`### ${number}Prompt\n\n${query}`);
            if (response) sections.push(`### ${number}Response\n\n${response}`);
        });
        return sections.join('\n\n');
    }

    private readonly markdownCache = new WeakMap<MessageAdapter, string>();

    messageMarkdown(adapter: MessageAdapter) {
        let markdown = this.markdownCache.get(adapter);
        if (markdown === undefined) {
            markdown = this.extractMarkdown(adapter.element);
            this.markdownCache.set(adapter, markdown);
        }
        return markdown;
    }

    private extractMarkdown(el: HTMLElement) {
        const clone = el.cloneNode(true) as HTMLElement;
        this.stripExtensionNodes(clone);
        const blocks = sitePage.messageBodies(clone);
        return (blocks.length ? blocks : [clone])
            .map(block => new MarkdownSerializer(el => sitePage.isPreformatted(el)).toMarkdown(block))
            .filter(Boolean)
            .join('\n\n');
    }

    private stripExtensionNodes(root: HTMLElement) {
        root.querySelectorAll(`[${EXT_ATTR}]`).forEach(node => node.remove());
        root.querySelectorAll('button').forEach(node => node.remove());
        root.querySelectorAll('*').forEach(node => { if (sitePage.isSkipped(node)) node.remove(); });
        root.querySelectorAll('svg').forEach(node => { if (!MarkdownSerializer.isDrawing(node)) node.remove(); });
    }
} // ExportController
