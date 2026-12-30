# Tagalyst 2

A Chrome extension that makes one library out of your chats with AI assistants, and adds tools to their pages. It works with **ChatGPT**, **Claude** and **Gemini**.

- **On the page:** star, tag, annotate, highlight, collapse and search messages, see the whole chat on an overview bar, and copy it as Markdown.
- **In the library:** search the text of all saved chats of all three, see statistics, put tagged messages together as documents, and ask any of the three a question with excerpts from your chats.

Everything is stored on your computer. Tagalyst has no server and no account, and does not use the sites' internal interfaces.

## Sites

| | ChatGPT | Claude | Gemini |
|---|---|---|---|
| Switched on | from the start | by you | by you |
| Tools on the page | yes | yes | yes |
| Library, search, documents | yes | yes | yes |
| Ask AI | yes | yes | yes |
| Index all chats | yes | yes | yes |
| Import of the site's export file | yes | not yet | not yet |

To switch on Claude or Gemini, open a chat there, click the extension's icon and choose “Use Tagalyst on …”. Chrome asks for access to that site. Then reload the page. Options lists the sites and switches them off again.

Support for Claude and Gemini is new (December 2026). It was built from saved pages, and a first try on the live sites worked. The sites change their pages often. If Tagalyst can't read one, its icon shows `!`, and a click on the icon says what does not work.

## Install

1. Get `tagalyst2.zip` and unpack it, or clone this repository and run `npm install` and `npm run build`.
2. Open `chrome://extensions`, switch on **Developer mode**, choose **Load unpacked** and select the folder.

To update, replace the content of the same folder and click the reload arrow on the extensions page, then reload open chats. Don't remove the extension: that deletes its data.

## On the page of a chat

The sites keep their controls on the left, so Tagalyst puts most of its own on the right.

- **Top right:** a search field for the chat, and its tags. Click tags to choose messages.
- **Bottom right:** go through messages, collapse, expand and copy as Markdown, for all messages or the chosen ones.
- **Each message:** a toolbar for tags, note, star and collapse. Prompts have numbers.
- **Page header:** a title bar for the chat, with your own title, tags, note and star.
- **Left:** the overview bar shows the whole chat with prompt numbers, stars, tags, search hits and highlights. Click or drag to scroll. Point at it to make it wider.
- **List of chats:** stars, tags and the number of prompts beside the titles.

Tools show up only on the pages of chats, and each can be switched off in Options. They follow the page's light or dark theme.

**Long chats:** the sites keep only a part of a long chat in the page. Tagalyst remembers all messages it has seen. Until the start of the chat is known, prompts have no numbers and the count reads `12+ prompts`. **#** on the overview bar loads the whole chat once; the numbers then stay for later visits, as long as texts are kept (Options).

### Focus: stars, tags or search
Tagalyst keeps one “focus” set at a time, which drives navigation, collapse/expand, and copying as Markdown:

- **Stars (`☆`/`★`)** – default. Click the toolbar button on any message to bookmark it; navigation arrows (`★↑/★↓`), Collapse `☆`, Expand `★`, and the `★` MD Copy button operate on the starred subset.
- **Tags (`○`/`●`)** – click any tag in the top-right list (multi-select is supported). The toolbar glyph switches to circles and fills whenever a message carries **any** of the selected tags. The per-message focus button is read-only in this mode because membership is derived from tags; navigation/export/collapse now operate on the highlighted tag matches. Disable tag filtering via the extension Options page if you want to hide the panel entirely.
- **Search (`□`/`■`)** – typing in the Search panel swaps the glyph to squares and highlights every prompt/response that contains the query (case-insensitive substring). Controls again operate on the live search results, and clearing the search field returns to tags (if any) or stars.

The UI always reflects the active mode: the same glyph appears on the navigation buttons, Collapse/Expand focus controls, and the focus-only MD Copy action so it is clear which subset will move/export. Clear the search field and/or deselect tags to fall back to the base starred workflow.

### Highlights and annotations
- Select any text inside a single prompt or response to reveal the inline **Highlight / Annotate** palette. Highlights are stored per-message (alongside tags/notes) and rehydrated via the CSS Highlight API the next time the thread loads.
- Clicking **Highlight** paints the selection with a soft yellow swatch; picking **Annotate** (available on existing highlights) lets you attach a short note that appears on hover.
- Hovering over a highlight shows its annotation bubble; re-selecting an existing highlight switches the palette into “Remove highlight” mode so you can clear it or edit the note.
- Highlights participate in the overview ruler: annotated snippets occupy the same track as their message lines so you can spot densely marked sections while scrolling.

### Keyboard

Shortcuts for navigation, collapse, copy, search and star are in `content/keymap.yaml`. A shortcut needs exactly its modifiers, so Cmd+C and other browser shortcuts are left alone.

## Library

Click the extension's icon, then “Open library”. It has the chats of all sites you use with Tagalyst.

- **Search** goes through the text, titles, tags, notes and highlights of all saved chats, with filters, and leads to the message in its chat. All words must be in a message. Formulas, Mermaid diagrams, tables and SVG are drawn.
- **Search by meaning** also finds what says the same in other words or in another language, such as “why is my loaf so heavy” for an answer about dense bread. It is off at first: **Index** downloads the language model for it once (328 MB, from huggingface.co). It runs on your computer and takes about 2 GB of memory while it works. What may be chance is marked as a weak match. The results come below those that have the words, and Ask AI uses it to choose excerpts.
- **Ask AI** opens a new chat at ChatGPT, Claude or Gemini in your own account, with your question, excerpts that fit it, and the list of your chats (title, month, start of the first prompt), so that the AI can also find those that use other words. The excerpts can come from chats of all sites, whichever one you ask. You check it and press send; nothing is sent before that.
- **History** shows what you did last, day by day, whichever site, chat or project it was in: the time, the last prompt, and the title, which leads to that place. The extension's icon has a shortcut to it (“What did I do last?”). Marks count as well. The sites don't show when a message was written, so Tagalyst notes the time while you write, from version 0.8.19 on. “by 14:20” means that a message from elsewhere, such as your phone, was found at that time, when the chat was opened or indexed again. Chats that were there before have no date and are listed at the end; a history file (see below) gives them one.
- **Index** shows for each site which chats Tagalyst knows and can search, and lists all chats with their statistics: prompts, words, pieces of code, formulas, drawings.
- **Documents** puts all messages with the same tag together, in the order you choose, to copy, save as Markdown or print.

### Getting chats into the library

- **By opening them.** Every chat you open with Tagalyst is saved, as far as the page has loaded it.
- **Index all … chats** opens the chats of one site one after the other in a window of its own, with 12 to 20 seconds between them, and saves their text and layout. The overview bar then has every message in its place as soon as you open a chat. It finds them in the site's own list; ChatGPT may not list all chats of your projects there. Click “Stop” or close the window to stop; the next time it goes on from there. Run it again now and then: it opens new chats and those you have continued elsewhere, such as on your phone, and always looks at the first five of the list. It never starts by itself. The terms of a site may not allow automated reading, so check them first.
- **Add history…** reads the file with your data that a site gives you. This is faster than indexing; the file does not contain the layout.
  - ChatGPT: Settings → Data controls → Export data.
  - Claude: Settings → Privacy → Export data.
  - Gemini: [takeout.google.com](https://takeout.google.com), only “My Activity”, there only “Gemini Apps”, with JSON as the format and .zip as the file type. Google's file normally doesn't say which prompts belong to one chat, so each prompt with its answer becomes an entry of its own, without a link to the chat. Index your Gemini chats first: answers that are here already are left out.
  - These readers follow public descriptions of the files and have not been tried with real ones.

**Keep a copy in a folder…** writes every chat as Markdown and JSON to a folder on your disk while the library is open.

## Your data

- Tags, notes, stars and highlights are in `chrome.storage.local`, the texts of chats in a database of the extension. Options can export, import and delete all of it, and turn saving texts off. The model for the search by meaning can be deleted under Index in the library. The details are in [doc/STORAGE.md](doc/STORAGE.md).
- Marks of older versions are converted on the first start. The old data stays for one version, so you can go back; what you change after the update is not visible in the older version.
- For a report about a page that does not work, a click on the icon copies the page's structure, or saves the page with all text replaced by filler. That also works on sites Tagalyst does not support. Nothing is sent; look the result over before you pass it on.

| Permission | For |
|---|---|
| Access to `chatgpt.com` and `chat.openai.com` | tools on ChatGPT's pages |
| Access to `claude.ai` and `gemini.google.com` | the same there, only after you allow it |
| `storage`, `unlimitedStorage` | marks and texts |
| `scripting`, `activeTab` | starting on the optional sites; reports of the tab where you click the icon |
| `alarms` | going on with indexing when a page does not answer |

## Development

- `npm install`, then `npm run build`, or `npm run watch` while editing. The source is in `src/`; the emitted `.js` files in `content/` and `options/` are what Chrome loads. There is no bundler. `npm run dist` builds `dist/tagalyst2.zip`.
- `npm test` runs the unit tests. `PUPPETEER_EXECUTABLE_PATH=<Chromium or Chrome for Testing> npm run test:e2e` drives the built extension in a real browser, on made-up and simulated pages of the three sites.
- `npm run simulate -- claude` opens a simulated chat with the extension (`chatgpt`, `claude` or `gemini`).

| Document | Content |
|---|---|
| [doc/ARCH.md](doc/ARCH.md) | the parts of the extension and how they work together |
| [doc/SITES.md](doc/SITES.md) | what is known about each site's page, and how to add a site |
| [doc/STORAGE.md](doc/STORAGE.md) | records, texts, library, import and export |
| [doc/testing.md](doc/testing.md) | tests and the simulator |
| [doc/TODO.md](doc/TODO.md) | open points and plans |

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
