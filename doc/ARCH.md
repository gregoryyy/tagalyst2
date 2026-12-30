# Tagalyst 2 Architecture

Tagalyst has three parts: a content script with the tools on the pages of ChatGPT, Claude and Gemini, a service worker that alone writes to storage, and a library page over the chats of all sites. The content script is the same on every site; what differs between them is in `src/sites/` only.

## Current Shape

```
PageController (content.ts: one mount, one unmount)
 ├─ RenderScheduler (debounced refresh loop)
 ├─ PageModel (src/sites: what the site's page looks like)
 ├─ PageHealthService + PageReport (icon, popup, reports)
 ├─ ThreadDom (scroll container, pairs)
 ├─ StorageService (reads chats, sends changes to the worker) / ConfigService
 ├─ JumpService (scrolls to a message chosen in the library)
 ├─ AskService (puts a question from the library into a new chat's message field)
 ├─ ReadingService (the page's part of reading chats one by one)
 ├─ ChatTextService (hands texts of the open chat to the worker)
 ├─ ThreadMetadataService + ThreadMetadataController (thread header toolbar)
 ├─ ThreadIndex (all messages seen, also unloaded ones)
 ├─ KnownChatService (adds the part of the chat that only the library has)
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

Service worker (background.ts: optional sites, icon, opening chats)
 ├─ TagalystStore (the only writer: chats, marks, conversion, import)
 │   └─ TextStore (IndexedDB)
 └─ ChatReader (opens a site's chats one by one)

Library page (library/library.ts)
 ├─ LibraryDocs / LibrarySearch / facets (one list over all sites, search, filters)
 ├─ MeaningView (search by meaning)
 │   └─ meaning-worker.ts (the language model, in a worker) and MeaningStore (IndexedDB)
 ├─ AskView, ChatsView, DocumentView (questions, statistics, documents by tag)
 └─ LibrarySources, ReadingView (history import, copy in a folder, reading chats)
```

## Build & Globals
- TypeScript, no bundler; `npm run build` runs `tsc -b` to emit 1:1 JS/CSS into `content/` and `options/`.
- Globals come from script files (`src/shared/config.ts`, `src/shared/storage.ts`, `src/types/globals.d.ts`) and triple-slash references rather than ES modules; content code is classic script style.
- Ambient constants include `TAGALYST_DEFAULT_CONFIG`/`TAGALYST_CONFIG_STORAGE_KEY`, `tagalystStorage`, `EXT_ATTR`, and the `Utils` namespace. Runtime helpers such as `ThreadMetadataService` and `sitePage` are attached to `globalThis`.

### Page layer
- `src/sites/` holds everything that is specific to a site: hosts, addresses, selectors, page structures. The rest uses `sitePage`. A test enforces this. See [SITES.md](SITES.md).
- `PageHealthService` turns what `PageModel.health()` finds into sentences. `src/background.ts` shows them on the icon, `src/popup.ts` in the popup.

### ThreadDom, Adapters, and Scheduler
- `ThreadDom` finds the scroll container around them and groups them into pairs: a user message starts a pair, everything up to the next one answers it.
- `DomMessageAdapter.for(el)` caches the text of a message until `DomWatcher` reports a change inside it.
- `RenderScheduler` replaces the ad-hoc `requestRefresh` globals. It stores the active async render callback and coalesces `requestAnimationFrame` ticks so config changes, MutationObserver events, and focus toggles all reuse the same queueing mechanism.

### ThreadIndex
- The sites keep only a part of a long chat in the page: the messages near the viewport, in Claude also the last ones. Each render merges them into the index, which keeps order, text, stored values and last position of the rest, without holding on to their elements.
- `complete` is false while the start of the chat or a part in between has not been seen. Numbers and exact counts depend on it.
- `ScrollSpace` hides whether the scroller runs forward or, as in the 2026 structure, in reverse with negative `scrollTop`.

### StorageService + ConfigService
- `StorageService` reads chat records directly and sends changes to the service worker. `readMessage` remembers what it returned, `writeMessage` sends only what differs from it. The format is in [STORAGE.md](STORAGE.md).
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

### Long chats
Gemini and the older pages of ChatGPT keep the whole chat in the page. These things keep the load low there:
- `ToolbarController.watch` shows only the toolbars up to 3000 px from the view. The others keep their row and its height (`ext-far`), so the chat doesn't move, but the browser has nothing to paint. This changes only after 2000 px of scrolling, because each change makes the browser lay out the page.
- `Pace` limits recurring work to a share of the time (rendering and overview 5 % each, with a wait of at most two seconds; page check 0.5 %, at most ten seconds). It applies to what the page does. What the user does, such as setting a star, is shown at once. Where the site removes messages from the page (`sitePage.removesMessages`) rendering doesn't wait, or a message could be missed.
- The box in the overview is moved with `transform`, not `top`.
- `ThreadRenderService.followAnswer`: while an answer is written, only the last message changes. Then only its text, its length badge and the overview are updated, once a second, because each change makes the browser draw another frame, which takes over 10 ms in a chat of 1000 prompts. The whole pass follows once nothing has changed for a second; until then the length in the title bar is that from before. Any other change, a search or a highlight in that message leads to the whole pass at once.
- The overview reads all sizes before it moves its marks, and moves them only by half a pixel or more. If the first message and the one before the last have kept their distance, those between are not measured (`ThreadIndex.measureOffsets`).

Measured in Chromium on simulated pages with the whole chat in the page, as the share of time the browser's main thread is busy:

| Prompts | | without extension | 0.8.15 | 0.8.16 |
|---|---|---|---|---|
| 300 | scrolling | 14 % | 37 % | 17 % |
| 300 | an answer is written | 14 % | 42 % | 28 % |
| 1000 | scrolling | 31 % | 92 % | 40 % |
| 1000 | an answer is written | 46 % | 93 % | 65 % |

The container's speed changes by the hour, so numbers from different runs can't be compared. For 0.8.18 the versions ran in turn, each time in a new browser (median of 5 rounds with 1000 prompts, 3 with 300), while an answer is written:

| Prompts | without extension | 0.8.17 | 0.8.18 |
|---|---|---|---|
| 300 | 17 % | 35 % | 26 % |
| 1000 | 57 % | 77 % | 72 % |

Most of what is left is not script but the browser's work with the elements the extension adds, such as the rows of the toolbars.

### OverviewRulerController
- In a chat that is loaded in parts, each message gets its place on the ruler once and keeps it, because the site keeps correcting the height of the chat. When the whole chat is known, the places follow the length of the texts. `anchors` converts between places and pixels. If places are far off, which happens while the chat is still unknown, all are set anew.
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

The content script is modular; `content.ts` orchestrates services/controllers/adapters. `sitePage.kind()` determines the page kind:
- `chat` (with or without a project) → UI injects (toolbars, highlights, ruler, keyboard).
- `project` overview and `other` pages → UI skips/tears down.

## Next Steps

1. **Controller Attach/Detach by Page Kind**  
   - Continue to attach only the controllers needed per page type; new sites are added in `src/sites/`.

2. **Config & Options Integration**  
   - Keep Options and content aligned via shared config/storage; add tests for options-controller and config flows.

3. **Performance & UX**  
   - Smooth overview ruler interactions; keyboard shortcut robustness across SPA changes; highlight rendering under large threads.

## Known Risks / Quality Focus
- Globals/imports are fragile and scattered; plan to centralize ambient attachments and consider a future MV3-safe module strategy without breaking classic content scripts.
- Controllers sometimes carry state and DOM knowledge; push state into services with clear contracts and keep controllers thin.
- `ThemeService` and `PanelRoom` (`services/appearance.ts`) follow the page's light or dark theme and make room for the panels in narrow windows.
- The library page searches without an index; see [STORAGE.md](STORAGE.md#the-library-page).
- The sites change their pages without notice. The page layer was checked with pages of all three saved in December 2026 (`test/captures/`, text replaced by filler); [SITES.md](SITES.md) says what is not known yet.
- Testing gaps: the browser tests run on made-up and simulated pages, not on the live sites.
