# Test Directory

This folder houses test-related scaffolding:
- `mocks/`: manual mocks (e.g., `chrome.ts`) used by Jest.
- `setupJest.ts`: global Jest setup (installs mocks).
- Future specs can live in `test/` alongside these helpers. Jest roots include `test/` and `src/`.
- `fixtures/`: synthetic ChatGPT pages without captured content. `e2e/` drives the built extension on them in a real browser (see `doc/testing.md`).
