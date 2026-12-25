# Shared storage

Status: proposal, not implemented. The decisions at the end are open.

Goal: one place to find everything marked in ChatGPT, Claude, Gemini and later sites. The library lists, filters and opens marks. It does not hold the chats themselves; full text is a later, separate layer.

## What is missing today (schema 2)

| Today | Problem for a library |
|---|---|
| `-c-<chat>:<message>` holds `starred`, `tags`, `note`, `highlights` | Nothing to show for a star or tag: no text, author, date or link |
| Keys don't name the site | Chats of two sites can't be told apart |
| A message is found by the site's message id | Some sites may not show one |
| Every tab reads, changes and writes whole records | Two tabs, or a tab and the library, can overwrite each other |
| `__tagalyst_thread__<chat>` is written for every chat that is opened | The library must not list all of them |
| Import replaces everything | Two computers can't be joined |

## Records

One record per chat, with all its marks. Opening a chat takes one read; the library reads all records once and then follows changes.

```ts
// key: "chat:<site>:<chatId>", for example "chat:chatgpt:6a1f…"
type ChatRecord = {
    site: string;            // "chatgpt" | "claude" | "gemini" | …
    chatId: string;          // as in the site's URL
    url?: string;            // to open it; missing until opened with schema 3
    title?: string;          // the site's title when last open
    name?: string;           // the user's own
    tags: string[];
    note?: string;
    starred: boolean;
    promptCount?: number;
    charCount?: number;
    updatedAt?: number;      // last change by the user, not last visit
    marks: Record<string, Mark>;
};

type Mark = {                // everything the user attached to one message
    locator: Locator;
    role?: 'user' | 'assistant';
    excerpt?: string;        // first 300 characters of the message
    starred: boolean;
    tags: string[];
    note?: string;
    highlights: { id: string; start: number; end: number; text: string; annotation?: string }[];
    createdAt?: number;
    updatedAt?: number;
};

type Locator = {
    messageId?: string;      // the site's id, if it has one
    textHash?: string;       // of the normalized text
    ordinal?: number;        // position in the chat, if its start was loaded
};
```

- A mark's key in `marks` is our own id. It never depends on the site, so a mark survives when a site changes its ids.
- Dates are missing on converted marks. The library shows them as undated and does not invent one.
- Tags are lower case and trimmed everywhere. Today only message tags are, so `Idea` on a chat and `idea` on a message count as two.
- A mark without star, tags, note and highlights is deleted.
- Chats without marks, tags, note or star keep their record for the counts in the sidebar. The library leaves them out.

## Finding the message again

In this order, for each mark when its chat is open:

1. `messageId` is equal.
2. `textHash` and role are equal. Among several, the one closest to `ordinal`.
3. Same role, and the text starts with the excerpt. This finds an answer that was marked while still being written.
4. Otherwise the mark is **unplaced**. It stays in the library with its excerpt and is never deleted or moved to a message that merely looks similar. A message that is not loaded yet is not unplaced; that is only known once the whole chat has been seen.

After 2 and 3 the locator is updated. Highlights are checked against their stored `text`: if it is no longer at `start`, the only other occurrence in the message is used; with none or several, the highlight is shown in the library but not painted.

## Where it is stored

`chrome.storage.local`. It belongs to the extension, so all sites share it, and changes are announced to every tab and to the library.

- Limit: 10 MB. At about 1 KB per mark that is on the order of 10,000 marks. Options shows the usage; the `unlimitedStorage` permission lifts the limit when needed.
- Not IndexedDB from the content script: there it belongs to the site, so each AI would have its own.
- Not `chrome.storage.sync`: its limit is about 100 KB in total.

### One writer

A service worker makes all changes, one after the other. Tabs and the library read storage directly and send changes as small commands:

```ts
{ type: 'mark.update', chat: { site, chatId, url, title }, locator, role, excerpt, change: { starred: true } }
{ type: 'chat.update', chat, change: { addTags: ['idea'] } }
```

A command says what changed, not what the whole record should look like. Two tabs can then change the same chat without losing anything. A failed command is reported to the user, and the page keeps showing the stored state.

The worker accepts commands only from the extension's own pages and its content scripts on supported sites, and it takes the site from the sender's address, not from the message.

## Site adapters

Everything that differs between sites goes behind one interface; storage and library never see a selector.

```ts
interface SiteAdapter {
    site: string;
    supports(url: URL): boolean;
    chatId(url: URL): string | null;
    chatUrl(chatId: string): string;
    messages(root: ParentNode): { el: HTMLElement; role: string; messageId?: string }[];
    // scroll container, page header, chat list, message body for export
}
```

## Library page

A page of the extension, opened from its toolbar icon, which does nothing today.

- Lists marks and marked chats of all sites, newest first, undated ones last.
- Filters: text (excerpt, note, highlight, title), tags, site, kind (star, tag, note, highlight).
- Edits tags and notes, deletes marks, exports the filtered list as Markdown.
- A click opens the chat and asks the worker which mark to go to. In a long chat the message may not be loaded; the page then scrolls up in steps until it appears or the start is reached, and says so if it isn't found.
- Excerpts and titles come from web pages. They are shown as text, never as HTML.

## Conversion from schema 2

1. Join `-c-<chat>:<message>` and `__tagalyst_thread__<chat>` into `chat:chatgpt:<chat>`. The message part becomes `messageId` if it is a UUID, otherwise `textHash`.
2. Save the new records, then the schema number. The old keys stay for one release, so that going back to the previous version loses only what was changed since. The next release removes them.
3. Keys that belong to no chat are kept as they are and counted in Options.

Excerpt, role and link of old marks are unknown. They are filled in when the chat is next opened; until then the library shows its title, or its id if there is none. If the old and new copies don't fit within 10 MB, nothing is changed and Options says so.

Export writes schema 3. Import accepts both and asks whether to replace or merge. Merging follows the rules of `mergeMessageValues` in `src/shared/storage.ts`: nothing is dropped, and different notes are joined.

## Privacy

- New on disk: 300 characters of each marked message, and links to chats. Nothing of unmarked messages.
- Nothing leaves the computer. There is no sync; export and import connect two computers.
- The file from Export contains these excerpts and is not encrypted.

## Full text later

Searching the text of all chats is a second layer: an IndexedDB owned by the extension, written by the same worker, off by default and switched on per site. It covers only what was loaded in the browser. The records above don't change for it; a search hit leads to a chat and a locator, as a mark does.

## Order of work

1. Records, worker, conversion and merging import, on ChatGPT only. Nothing changes visibly except that marks start to collect excerpts and dates.
2. Library page. Useful with ChatGPT alone, and the test of the format.
3. `SiteAdapter`, with ChatGPT moved behind it.
4. Claude, then Gemini. Each needs saved pages of the real site first.
5. Full text, if the library shows that it is needed.

Tests for step 1: conversion of an export from the current version, commands from two tabs to one chat, a full storage, a worker stopped in the middle, messages with changed ids and changed text, and commands from a foreign sender.

## Open decisions

| Question | Proposal |
|---|---|
| Store an excerpt of each marked message? | Yes, 300 characters. Without it the library can't show what a star refers to. |
| Full text of chats? | Not now. |
| Sync between computers? | No. Merging import instead. |
| Same tag names on all sites? | Yes, one set of tags. |
