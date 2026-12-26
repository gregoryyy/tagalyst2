# Captured pages

Real pages of the three sites as they were built in December 2026, for reference. They were saved with the extension's "Save page without its text" and "Copy page structure".

| File | Content |
|---|---|
| `<site>/2026-12.html` | the page: elements, attributes, and the layout rules that apply to it |
| `<site>/2026-12-structure.txt` | an outline with the scrolling and fixed areas as the browser saw them |

**This repository is public.** Every word is filler (`Xxxx xx`), ids are made up, and pictures and scripts are gone. `scripts/add-capture.js` also mixes the filler words, removes attributes that tell something about the visitor (such as the country), project names in addresses, and all style rules that don't concern layout. Punctuation and the number of paragraphs are still those of the original chat.

To add a page: `node scripts/add-capture.js <saved file> test/captures/<site>/<year-month>.html`, then read the result before you commit it. Never commit a page saved with the browser itself.

What we learned from them is in [doc/SITES.md](../../doc/SITES.md). The tests read them in `test/sites/captures.test.ts`.

Limits:

- Gemini's page has lost part of its layout: Angular marks its style rules with attributes that the extension left out before 0.14. The outline has the scrolling areas.
- A page is a single moment. How a site loads older messages can only be guessed from it.
