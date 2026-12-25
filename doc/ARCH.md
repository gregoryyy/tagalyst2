# Tagalyst 2 Architecture

This document tracks the ongoing refactor from a large procedural content script into composable services that isolate ChatGPT-specific DOM details and keep extension behavior stable as the site evolves.

## Current Shape

```
PageController (content.ts: one mount, one unmount)
 ├─ RenderScheduler (debounced refresh loop)
 ├─ ThreadDom + ChatGptThreadAdapter (discovery)
 ├─ StorageService / ConfigService (chrome.storage glue)
 ├─ ThreadMetadataService + ThreadMetadataController (thread header toolbar)
 ├─ ThreadIndex (all messages seen, also unloaded ones)
 ├─ MessageMetaRegistry (per-message cache shared by services)
 ├─ FocusService + FocusController (state machine + UI syncing)
 ├─ TopPanelController (Search/Tags panels)
 ├─ ToolbarController (per-message + global controls)
 ├─ ThreadActions / ExportController (batch ops & Markdown)
 ├─ EditorController (tag + note editors)
 ├─ HighlightController (CSS Highlight API orchestration)
 ├─ OverviewRulerController (conversation minimap + viewport sync)
 ├─ SidebarLabelController (labels in chat sidebar)
 └─ ProjectListLabelController (labels in project lists)
```

## Build & Globals
- TypeScript, no bundler; `npm run build` runs `tsc -b` to emit 1:1 JS/CSS into `content/` and `options/`.
- Globals come from script files (`src/shared/config.ts`, `src/shared/storage.ts`, `src/types/globals.d.ts`) and triple-slash references rather than ES modules; content code is classic script style.
- Ambient constants include `TAGALYST_DEFAULT_CONFIG`/`TAGALYST_CONFIG_STORAGE_KEY`, `tagalystStorage`, `EXT_ATTR`, and the `Utils` namespace. Runtime helpers such as `ThreadMetadataService` and `deriveThreadId` are attached to `globalThis`.

### ThreadDom, Adapters, and Scheduler
- `Utils.findMessages` and its neighbours hold every selector for ChatGPT's messages, in both page structures. `ThreadDom` finds the scroll container around them and groups them into pairs: a user message starts a pair, everything up to the next one answers it.
- `DomMessageAdapter.for(el)` caches the text of a message until `DomWatcher` reports a change inside it.
- `RenderScheduler` replaces the ad-hoc `requestRefresh` globals. It stores the active async render callback and coalesces `requestAnimationFrame` ticks so config changes, MutationObserver events, and focus toggles all reuse the same queueing mechanism.

### ThreadIndex
- ChatGPT keeps only the messages near the viewport in the page. Each render merges them into the index, which keeps order, text, stored values and last position of the rest, without holding on to their elements.
- `complete` is false while the start of the chat or a part in between has not been seen. Numbers and exact counts depend on it.
- `ScrollSpace` hides whether the scroller runs forward or, as in the 2026 structure, in reverse with negative `scrollTop`.

### StorageService + ConfigService
- Storage access continues to flow through `StorageService.read`/`write` and the `readMessage` / `writeMessage` helpers so every caller uses adapter-derived keys.
- `ConfigService` notifies listeners of an update and schedules a render. The listener in `content.ts` clears search and tags when they are disabled and shows or removes each surface.

### MessageMetaRegistry
- Replaces the old `messageState` Map with a typed registry that can `ensure`, `update`, `resolveAdapter`, and garbage-collect metadata per DOM element. Controllers/services no longer need to remember how metadata is stored; they call registry helpers instead.

### FocusService + FocusController
- `FocusService` still models search/tag/star modes, but the new `FocusController` handles UI concerns: caching page controls, refreshing toolbar glyphs, syncing tag sidebar selections, and answering “is this pair focused?” It centralizes all focus-related DOM updates so other modules only invoke `focusController.*` methods.

### TopPanelController
- Manages the Search/Tags panels and now exposes `syncWidth()` so its layout can track the global toolbar width without a global helper. It reads feature toggles via `ConfigService` and feeds focus changes back through `FocusController`.

### ToolbarController
- Owns both the bottom navigation stack and the per-message toolbar injection. It now handles badge rendering, pair number chips, collapse button wiring, and the documented-but-disabled user button skeleton. `ThreadActions` supplies the actual collapse logic, but the controller determines when to call it.
- Emits hover menus for text-selection actions by delegating to `HighlightController` (see below) so highlight UX hooks live next to the per-message toolbar.

### EditorController
- Still encapsulates note/tag editor lifecycles. The bootstrapper’s teardown path simply calls `editorController.teardown()` before removing DOM nodes.

### HighlightController
- Provides text range capture, persistence, and rendering using the CSS Highlight API. It normalizes selections relative to each message, stores highlights/annotations alongside other message metadata, and restores them by creating/deleting named highlights.
- Exposes a selection palette (Highlight / Annotate / Remove) that appears only when the user selects text inside a single message. Hover tooltips reuse stored annotations, and highlight IDs feed into the overview ruler so marked regions show up in the minimap.

### OverviewRulerController
- Draws the thread index at the scale of the bar: prompt ticks and numbers thinned to what fits, one glyph where several would overlap, a viewport box with a minimum height. Positions are measured only when content or size changes; scrolling moves the box and nothing else.
- Click, drag and wheel scroll the conversation. A click within 6 px of a star, tag or search mark goes to that message.

### ThreadActions + ExportController
- `ThreadActions` gained helpers to keep collapse button glyphs in sync, so no other code pokes `.ext-collapse` buttons directly.
- `ExportController` became a pure dependency of the toolbar; the obsolete `runExport`/`exportThreadToMarkdown` wrappers were removed.

### PageController
- `sync()` runs on start and on every URL change: unmount, load the config, wait for the messages of the new thread (the old ones stay on screen for a while), mount.
- `applySurfaces()` shows or removes the optional parts according to the options.
- `checkHealth()` runs every 800 ms with the URL poll and repairs what the site has replaced: transcript, page header, chat list. The title bar sits beside the model selector, and floats over the transcript while there is none.
- `ThreadRenderService` does each render: read storage in one batch, merge the index, update toolbars, tags, overview and thread metadata. A change in storage triggers it, also from another tab.

### Utilities
- Stateless helpers live in the `Utils` namespace (hashing, text normalization, caret placement, floating editor positioning, DOM ownership markers). Anything that needs state moved into one of the services/controllers above.

## Current Shape and Page Classification

The content script is modular; `content.ts` orchestrates services/controllers/adapters. A `PageClassifier` determines page kind:
- `thread` and `project-thread` (URLs containing `/c/`, optionally `/g/`) → UI injects (toolbars, highlights, ruler, keyboard).
- `project` overview (URLs with `/g/.../project`) and other pages → UI skips/tears down.

## Next Steps

1. **Controller Attach/Detach by Page Kind**  
   - Continue to attach only the controllers needed per page type; add new classifiers if future surfaces (e.g., Gemini) are supported.

2. **Config & Options Integration**  
   - Keep Options and content aligned via shared config/storage; add tests for options-controller and config flows.

3. **Pluggable DOM Adapters**  
   - Preserve the ability to swap adapters for alternate layouts/platforms via dependency injection without touching controllers.

4. **Performance & UX**  
   - Smooth overview ruler interactions; keyboard shortcut robustness across SPA changes; highlight rendering under large threads.

## Known Risks / Quality Focus
- Globals/imports are fragile and scattered; plan to centralize ambient attachments and consider a future MV3-safe module strategy without breaking classic content scripts.
- Controllers sometimes carry state and DOM knowledge; push state into services with clear contracts and keep controllers thin.
- The key of a message contains the URL path. Moving a chat into a project changes the path, and its tags, stars and highlights are no longer found.
- DOM coupling: `ChatGptThreadAdapter`/`ThreadDom` bake selectors; introduce a firmer adapter boundary (harvest + render) and a normalized transcript model so UI and indexing can swap data sources (DOM/API).
- Storage/search limits: only `chrome.storage.local` is used; no transcript cache or index. IndexedDB-backed indexing plus hash-based incremental updates is the intended path.
- The 2026 page structure is implemented from reports, not from the live site. In particular, some reports say that the chat list no longer consists of links; labels need links.
- Testing gaps: the browser tests run on synthetic pages; a sanitized capture of the live page is missing.
