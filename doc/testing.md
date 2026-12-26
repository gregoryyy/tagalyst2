# Testing Plan for Tagalyst 2

## Goals
- Cover pure utilities and services with unit tests (shared config/storage, content utils, render scheduling, focus logic).
- Exercise UI controllers in jsdom for DOM wiring sanity (Options page, select content controllers).
- Keep setup lightweight; add smoke E2E later only if needed.

## Setup
1. Add devDeps: `jest`, `ts-jest`, `@types/jest`, `ts-node` (if needed), and `jest-environment-jsdom`.
2. Install dev dependencies: run `npm install` to fetch Jest/ts-jest/typed deps before running tests.
3. Create `jest.config.js`:
   - `testEnvironment: 'jsdom'`
   - `preset: 'ts-jest'`
   - map `chrome` to a stub module
   - include a setup file to install global `chrome` mock.
4. Add a simple `test/mocks/chrome.ts` that fakes `chrome.storage.local` (get/set/clear) and any other APIs used.
5. Add npm scripts: `test`, `test:watch` (e.g., `jest --watch`).

## Unit Targets
6. `src/shared/config.ts`: default merge behavior, storage key consistency.
7. `src/shared/storage.ts`: read/write/clear contract with the chrome mock.
8. `src/content/utils.ts`: hashing, normalization, mutation filters (pure helpers).
9. `src/content/services/render-scheduler.ts`: request coalescing/timing (mock `requestAnimationFrame`).
10. `src/content/state/focus.ts`: mode transitions (stars/tags/search), selection toggle semantics.

## Controller Tests (jsdom)
11. Options: instantiate `OptionsController` against a minimal DOM fragment; assert toggles reflect config, status messaging, and that import/export/clear call the storage mock as expected (no real file APIs).
12. Content (targeted): small jsdom tests for toolbar/top-panel highlighting focus UI updates where feasible; mock MutationObserver and adapters to keep tests fast.

## Scalability tests (jsdom)
13. Simulate large chats as a load test:
- Generate a large thread fixture (50–100 fake messages with `data-message-id` and text).
- Instantiate controllers/services with mocks (StorageService, adapters, MutationObserver) and assert they run without exceptions on the large DOM.
- Check `FocusService/Controller` and `OverviewRulerController` behavior on big sets of messages incl. stars/tags/search subsets, `getMatches` sizes.
- Mock `CSS.highlights` and highlight meta to ensure overview/highlight marker refreshes don’t throw under volume.

## Browser tests
- `PUPPETEER_EXECUTABLE_PATH=<path> npm run test:e2e` builds, loads the extension into Chromium or Chrome for Testing (branded Chrome refuses unpacked extensions from the command line) and uses it with real mouse and keyboard input. Without the variable the tests are skipped.
- `test/simulator/` simulates how a chat site loads: uneven heights that are estimated first and corrected later, unloading, older parts fetched in batches. How the page is built comes from `sites/<site>.json`, so another site needs only a new file, if it loads in the same way. There are files for ChatGPT, Claude and Gemini. `npm run simulate -- chatgpt "n=200&batch=20"` opens it with the extension; `PUPPETEER_EXECUTABLE_PATH` must name Chromium or Chrome for Testing. All text is made up and no request reaches the real site. A page saved with the icon shows what to put into the JSON file.
- `test/e2e/extension.test.ts` covers all functions on ChatGPT's pages, `test/e2e/sites.test.ts` what differs or matters most on Claude and Gemini: finding, numbering, marking and saving messages, the title bar, long chats, questions from the library, reading chats one by one, and switching a site on.
- `test/fixtures/chatgpt-app.html` imitates the older page structure, `chatgpt-app-2026.html` the one since autumn 2026, with unloading of distant messages. Neither contains captured content.
- jsdom has no layout, no shadow event retargeting and no CSS highlights. Anything that depends on these is tested here.

## Site tests
- `test/sites/` checks the page layer: see [SITES.md](SITES.md#tests).

## Workflow
Run `npm test` locally; `npm run test:watch` during development.
Keep tests out of the build by scoping them via Jest config (no impact on `tsc -b`).
