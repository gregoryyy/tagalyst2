/*
 * Prints the structure of a ChatGPT page without its content: tag names, ids, roles, and
 * data/aria attribute names. Attribute values are reduced to their shape ("UUID", "N", "text"),
 * except for structural ones. Paste into the DevTools console of an open chat; the result is
 * copied to the clipboard. Read it before sharing it.
 */
(() => {
    const structural = /^(role|data-(testid|turn|message-author-role|user-message-bubble|markdown-text-style|chatgpt-.*|content-search-.*|app-action-.*))$/;
    const shape = value => value
        .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, 'UUID')
        .replace(/\d+/g, 'N');
    const safe = (name, value) => {
        if (name === 'href') return /\/c\//.test(value) ? '/…/c/…' : 'other';
        const reduced = shape(value);
        // Identifiers have no spaces; anything else could be text of the chat.
        return structural.test(name) && /^[\w:,-]{0,60}$/.test(reduced) ? reduced : 'text';
    };
    const describe = el => {
        const attrs = Array.from(el.attributes)
            .filter(({ name }) => /^(id|role|href|data-.*|aria-label)$/.test(name))
            .map(({ name, value }) => (name === 'id' ? `#${shape(value).slice(0, 40)}` : `[${name}=${safe(name, value)}]`));
        const { overflowY, flexDirection, position } = getComputedStyle(el);
        const css = [
            /auto|scroll/.test(overflowY) && `scroll:${flexDirection}`,
            /sticky|fixed/.test(position) && position,
        ].filter(Boolean);
        return el.tagName.toLowerCase() + attrs.join('') + (css.length ? ` {${css}}` : '');
    };
    const lines = [];
    const walk = (el, depth) => {
        if (/^(script|style|svg|template)$/i.test(el.tagName) || el.id === 'tagalyst-overlay-host') return;
        lines.push(' '.repeat(depth) + describe(el));
        const seen = {};
        Array.from(el.children).forEach(child => {
            const kind = describe(child);
            seen[kind] = (seen[kind] || 0) + 1;
            if (seen[kind] <= 3) walk(child, depth + 1); // three of a kind show the pattern
        });
    };
    walk(document.body, 0);
    const text = lines.join('\n');
    console.log(text);
    copy(text);
})();
