/**
 * Handles Markdown export for full threads or focused subsets.
 */
class ExportController {
    /**
     * Copies Markdown for either the whole thread or focused messages only.
     */
    copyThread(_container: HTMLElement, focusOnly: boolean) {
        try {
            const markdown = this.buildMarkdown(threadIndex.items, focusOnly, threadIndex.complete);
            if (!markdown) {
                Utils.notify('Nothing copied: no message is marked.');
                return;
            }
            this.writeToClipboard(markdown);
            if (!focusOnly && !threadIndex.complete) {
                Utils.notify('Copied the messages loaded so far. Scroll up through the chat to load the rest, then copy again.');
            }
        } catch (err) {
            console.error('Export failed', err);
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
        const body = '.markdown, [data-markdown-text-style="assistant-message"], [data-user-message-bubble="true"]';
        const clone = el.cloneNode(true) as HTMLElement;
        this.stripExtensionNodes(clone);
        const blocks = Array.from(clone.querySelectorAll<HTMLElement>(body))
            .filter(block => !block.parentElement?.closest(body));
        return (blocks.length ? blocks : [clone])
            .map(block => new MarkdownSerializer().toMarkdown(block))
            .filter(Boolean)
            .join('\n\n');
    }

    private stripExtensionNodes(root: HTMLElement) {
        root.querySelectorAll(`[${EXT_ATTR}]`).forEach(node => node.remove());
        root.querySelectorAll('button').forEach(node => node.remove());
        root.querySelectorAll('svg').forEach(node => node.remove());
    }

    private writeToClipboard(md: string) {
        navigator.clipboard.writeText(md).catch(err => console.error('Export failed', err));
    }
} // ExportController
