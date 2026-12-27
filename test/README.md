# Test Directory

This folder houses test-related scaffolding:
- `mocks/`: manual mocks (e.g., `chrome.ts`) used by Jest.
- `setupJest.ts`: global Jest setup (installs mocks).
- `content/`, `library/`, `options/`, `shared/`, `sites/`, `integration/`: unit tests, by part of the extension.
- `fixtures/`: made-up pages: ChatGPT's two page structures, and small pages for the tests of the page layer in `fixtures/sites/`.
- `fixtures/meaning/`: a language model of seven words, made by `make.py`, to test the search by meaning without the real one.
- `simulator/`: a page that loads and scrolls like a chat site, with one description each for ChatGPT, Claude and Gemini.
- `captures/`: pages of the three sites saved in December 2026, with all text replaced by filler. See its README.
- `e2e/`: drives the built extension on these pages in a real browser (see `doc/testing.md`).
