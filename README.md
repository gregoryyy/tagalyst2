# Tagalyst 2

A Chrome extension that adds non-destructive UI to ChatGPT and, if you switch them on, Claude and Gemini to:
- Collapse/expand any multi-line message with a right-aligned toolbar (each message shows its toolbar + sequential number)
- Tag and bookmark messages locally with inline editors; annotations and tags are managed via floating dialogs
- Use the top-right Search + Tags panels (live filters) together with the bottom-right navigation stack to move through a thread
- View tag frequencies, click any tag to focus matching messages, or type in the search box to filter responses before copying a Markdown snapshot (all or focus-only) via the MD Copy panel
- Highlight any text range inside a prompt/response (with optional annotations), then revisit or remove those highlights later
- Glance at the **overview ruler** that mirrors the thread from top to bottom so you can drag to scroll, click to jump, or inspect markers for message numbers, stars, tags, search hits, and highlights

The guiding visual principle is polarity: ChatGPT keeps its affordances on the left, while Tagalyst draws its controls from the right (top-right panels, right-aligned per-message toolbars, bottom-right navigation). This keeps ownership clear at a glance.

## UI layout
- **Top-right**: Search (type to match any prompt/response text) and Tags (click to toggle one or more tags) panels; these feed the focus controls described below. Feature toggles now live in the Chrome extension **Options** page.
- **Left gutter**: the **Overview Ruler** (collapses to a slim line, expands on hover). Every message shows a horizontal hash with its number; focus markers (stars/tags/search hits) align in their own columns and the thumb mirrors the viewport. Click or drag anywhere on the ruler to scroll the actual thread. Toggle the ruler or its hover-expansion in the Options page.
- **Bottom-right**: the navigation stack (Navigate / Collapse / Expand / Export) used to move around threads, batch actions, and trigger Markdown export.
- **Per message**: a right-aligned toolbar (tags, annotations, star, collapse) plus a left-aligned pair number (`1.` `2.` …) so each exchange can be referenced quickly.

## Focus modes & toolbar icons
Tagalyst keeps one “focus” set at a time, which drives navigation, collapse/expand, and the MD Copy panel:

- **Stars (`☆`/`★`)** – default. Click the toolbar button on any message to bookmark it; navigation arrows (`★↑/★↓`), Collapse `☆`, Expand `★`, and the `★` MD Copy button operate on the starred subset.
- **Tags (`○`/`●`)** – click any tag in the top-right list (multi-select is supported). The toolbar glyph switches to circles and fills whenever a message carries **any** of the selected tags. The per-message focus button is read-only in this mode because membership is derived from tags; navigation/export/collapse now operate on the highlighted tag matches. Disable tag filtering via the extension Options page if you want to hide the panel entirely.
- **Search (`□`/`■`)** – typing in the Search panel swaps the glyph to squares and highlights every prompt/response that contains the query (case-insensitive substring). Controls again operate on the live search results, and clearing the search field returns to tags (if any) or stars.
- **Extension Options** – open `chrome://extensions`, click **Tagalyst 2 → Details → Extension options**, and use the **Enable** column in the Features table to turn the Search, Tag, and Overview surfaces on/off (each surface also has an “Expands” toggle that controls its hover widening behavior). Disabling a pane hides it and clears its state. The same page also shows current storage usage plus Import/Export controls (an import can add to your data or replace it) and a “Delete” button if you need a full reset.

The UI always reflects the active mode: the same glyph appears on the navigation buttons, Collapse/Expand focus controls, and the focus-only MD Copy action so it is clear which subset will move/export. Clear the search field and/or deselect tags to fall back to the base starred workflow.

Note: Tagalyst 1 was not robust in the insane ChatGPT frontend structure. This version makes only light-weight assumptions and keeps all overlays out-of-tree so highlights, toolbars, and markers survive DOM churn.

## Text highlights & annotations
- Select any text inside a single prompt or response to reveal the inline **Highlight / Annotate** palette. Highlights are stored per-message (alongside tags/notes) and rehydrated via the CSS Highlight API the next time the thread loads.
- Clicking **Highlight** paints the selection with a soft yellow swatch; picking **Annotate** (available on existing highlights) lets you attach a short note that appears on hover.
- Hovering over a highlight shows its annotation bubble; re-selecting an existing highlight switches the palette into “Remove highlight” mode so you can clear it or edit the note.
- Highlights participate in the overview ruler: annotated snippets occupy the same track as their message lines so you can spot densely marked sections while scrolling.

## Install (Developer Mode)
1. Clone or copy this folder.
2. Ensure the following files exist:
- manifest.json
- content/content.js (built)
- content/content.css
- icons/icon16.png, icon32.png, icon48.png, icon128.png (placeholders OK)
3. Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the folder.

## Development
- Install deps: `npm install`. The build copies KaTeX, markdown-it and Mermaid from there to `options/vendor/`.
- Source of truth lives in `src/`. The emitted `.js` siblings (`content/content.js`, `options/options.js`) are what MV3 actually loads, so remember to rebuild after edits.
- Build once: `npm run build` (runs `tsc -b` to compile both the content + options projects and rewrite the JS artifacts in-place).
- Live edit loop: `npm run watch` to keep `tsc -b` running, then hit “Reload” on the Chrome extensions page when files update.
- Ambient Chrome + window globals are declared in `src/types/globals.d.ts`. Update that file if you add new surface APIs so `tsc` stays happy.
- No bundler: everything compiles 1:1, so keep imports relative to the file tree Chrome already expects.

### Internals at a glance
- The content script is now composed of services/controllers instead of free functions. Key players:
  - `RenderScheduler` (debounces refresh passes), `PageModel` (what the site's page looks like), and `ThreadDom` (pairs).
  - `StorageService` / `ConfigService` (reads storage; the service worker in `src/worker/` writes it), `MessageMetaRegistry` (per-message cache), and the `FocusService` + `FocusController` pair (state machine + UI syncing).
  - `TopPanelController` (Search/Tags panels), `ToolbarController` (per-message + global controls), `ThreadActions` (collapse/expand), `ExportController` (Markdown copy), and `EditorController` (tag/note editors).
- `ARCH.md` tracks the ongoing refactor and the next structural steps; skim it when touching internals so new code follows the same dependency flow.

## Notes
- **Claude and Gemini** are off at first. Open a chat there, click the extension's icon and choose “Use Tagalyst on …”; Chrome asks for access to that site. Then reload the page. Options lists the sites, and switches them off again. Support is new and built from saved pages; a first try on the live sites worked. The history import is for ChatGPT only.
- **Library**: click the extension's icon, then “Open library”. It searches the text, titles, tags, notes and highlights of all chats you have opened, with filters, and leads to the message in its chat. Formulas, Mermaid diagrams, tables and SVG are drawn.
  - **Ask AI** opens a new chat in ChatGPT, Claude or Gemini, whichever you choose, with your question, excerpts that have words of it, and the list of your chats (title, month, start of the first prompt), so that the AI can also find those that use other words. You check it and press send; nothing is sent before that. The list can be switched off.
  - **Documents** puts all messages with the same tag together, in the order you choose, to copy, save as Markdown or print.
  - **Add ChatGPT history…** reads the export file from ChatGPT (Settings → Data controls → Export data), so chats you have not opened are found too.
  - **Chats** lists all chats with their statistics: prompts, words, pieces of code, formulas, drawings, and whether the whole chat is saved. Click a column to sort by it.
  - **Read my chats** opens your chats at one site one after the other in a window of its own, with 12 to 20 seconds between them, and saves them. It takes the chats the site lists while its list is scrolled to the end; ChatGPT may not list all chats of your projects there. Close the window or click “Stop reading” to stop; the next time it goes on from there. It is only started by you. Check whether the terms of the site allow this; for ChatGPT, the history file is faster and complete.
  - **Keep a copy in a folder…** writes every chat as Markdown and JSON to a folder on your disk while the library is open.
- All data stays on your computer: tags, notes, stars and highlights in `chrome.storage.local`, and the text of the chats you open in a database of the extension, for the search over all chats. Options can turn the texts off and delete them. See [doc/STORAGE.md](doc/STORAGE.md).
- Marks of older versions are converted on the first start. The old data stays for one version, so you can go back; what you change after the update is not visible in the older version.
- Whenever ChatGPT exposes `data-message-id` on a message, that id names the message in storage. If it is missing we fall back to a hash of the message text + position.
- ChatGPT marks messages in one of two ways, and both are supported: `data-message-author-role` with `data-message-id`, and since autumn 2026 `data-chatgpt-search-unit-key`. Everything specific to a site's page is in `src/sites/`; see [doc/SITES.md](doc/SITES.md).
- The support for the 2026 structure was checked with a page saved from the live site in December 2026. If the messages can't be read, the extension's icon shows `!`.
- Click the icon to see what works on the page. For a report, it copies the page's structure or saves the page with all text replaced by filler. That also works on sites Tagalyst does not support; the click allows it to read that one tab (permissions `activeTab` and `scripting`). Nothing is sent; look the result over before you pass it on.
- ChatGPT unloads messages far from the viewport in long chats. Tagalyst remembers the messages it has seen since the chat was opened: they stay on the overview ruler, in tag counts, in star/tag/search navigation and in the Markdown export. Messages that were never loaded are unknown to it, and until the start of the chat is known, prompts have no numbers and the count reads `12+ prompts`. **#** on the overview ruler loads the whole chat once. The numbers then stay, also for later visits, as long as the texts of opened chats are kept (Options). Imported history does the same. Point at the ruler to see the numbers.
- This extension never calls private ChatGPT APIs and avoids reparenting nodes, minimizing breakage.
- When switching chats the extension tears down and rebuilds its UI automatically, so you can move between projects without stale controls.
- Tests: `npm test` runs the Jest suite. `PUPPETEER_EXECUTABLE_PATH=<Chromium or Chrome for Testing> npm run test:e2e` loads the built extension into a real browser and drives it on synthetic ChatGPT pages (`test/fixtures/`); without the variable these tests are skipped.
- Page scope: UI injects only on conversation pages (such as `/c/...`), including project threads; project overview pages skip UI and trigger teardown. Overview ruler filters still apply on valid threads.
- Keyboard: YAML-driven shortcuts (`content/keymap.yaml`) control navigation/collapse/export/search/star; defaults ship in the YAML and fall back to baked-in mappings if the file is unreachable. A shortcut needs exactly its modifiers, so Cmd+C and other browser shortcuts are left alone.

## Development
- Install dependencies: `npm install`
- Run the Jest suite (non-visual helpers): `npm test`
- Build a distributable ZIP (`dist/tagalyst2.zip`): `npm run dist`

## Terminology & Pair API
- **Thread** (`t`) is the ordered list of conversational exchanges. (Use “session” only when referring to time-bounded usage, not the DOM thread.)
- **Pair** (`p = (q, r)`) is a single user query `q` and what answers it, `r`: one assistant message or several. There are currently no response variants, so `t = [p₀, p₁, …]`.

The content script has a small helper API for debugging. It lives in the extension's own context: select **Tagalyst 2** in the context menu of the DevTools console first.

```js
// Return all pairs in the current thread
window.__tagalyst.getThreadPairs(); // => [{ query, queryId, response, responseId, responses }, ...]

// Return the p-th pair (0-indexed). Useful notation: p_i = getThreadPair(i).
window.__tagalyst.getThreadPair(3);
```

These helpers use the same discovery as the UI and return only messages that are in the page.


## Roadmap
See `TODO.md`
