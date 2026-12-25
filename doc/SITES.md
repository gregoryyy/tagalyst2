# Page layer

Status: proposal, not implemented. It goes with [STORAGE.md](STORAGE.md).

Goal: everything the extension knows about an AI site's page is in one place per site. A vendor's change then means a change there and nowhere else, and a new vendor is a new folder.

## Where that knowledge is today

`ThreadAdapter` exists, but `ChatGptThreadAdapter` only calls general helpers. The knowledge itself is spread out:

| Knowledge | Files |
|---|---|
| Messages, roles, ids | `utils.ts` |
| Transcript and scroller, unloading of messages | `thread-dom.ts`, `thread-renderer.ts` |
| Addresses of chats and projects | `utils.ts`, `page-classifier.ts`, `services/thread-metadata.ts`, `controllers/thread-metadata.ts` |
| Page header, titles | `controllers/thread-metadata.ts`, `content.css` |
| Chat lists | `sidebar-labels.ts`, `project-list-labels.ts` |
| Message box, free space for the overview | `overview-ruler.ts` |
| Message body, code, formulas, attachments | `export.ts`, `markdown.ts`, `thread-actions.ts` |
| Hosts | `content.ts`, `manifest.json` |

## Three kinds of variation

1. **Vendor.** ChatGPT, Claude, Gemini.
2. **Versions side by side.** A vendor serves different pages to different users, so the version can't be read from a date or a number.
3. **Change over time, one part at a time.** In 2026 ChatGPT's messages changed, and by reports the chat list and the model picker changed separately. A "version" of the whole page does not exist.

So a site is not described by versions but by **parts**, and each part by its known **variants**.

```
sites/chatgpt        messages: units-2026 | roles-2023
                     scroller: reversed   | plain
                     header:   model-button
                     chatList: links      | titles
        │  picks one variant per part, by looking at the page
        ▼
   PageModel          the same for every site
        ▼
   toolbars, overview, search, export, title bar, labels, storage
```

## The model the rest of the extension sees

```ts
interface PageModel {
    site: string;                                   // "chatgpt"
    page: { kind: 'chat' | 'project' | 'other'; chatId?: string; projectId?: string };
    chatUrl(chatId: string): string;

    title(): string | null;
    project(): string | null;
    messages(): PageMessage[];                      // loaded ones, in order
    messageAt(node: Node): PageMessage | null;
    scroller(): HTMLElement;
    unloadsMessages: boolean;                       // the list can be incomplete

    slot(name: 'titleBar'): Slot | null;            // where our UI may go
    chatList(): { el: HTMLElement; chatId?: string; title?: string }[];
    occupied(): DOMRect[];                          // header, message box: keep clear

    health(): Record<Part, Health>;
}

interface PageMessage {
    el: HTMLElement;
    role: 'user' | 'assistant';
    messageId?: string;                             // only if the site has a lasting one
    body: HTMLElement[];                            // the text, without the site's buttons
    attachments: HTMLElement[];
    streaming?: boolean;                            // still being written, if the site shows it
}
```

- The model says what is there. What to do with it (pairs, numbers, matching marks) is shared code and the same for all sites.
- A site that has no lasting message id leaves `messageId` out. It never makes one up from a position or a text; the locator in STORAGE.md deals with that.
- `chatId` and `messageId` go into storage. A new variant must return the same ids for the same chat as the old one, or say in its notes that it can't.

## A site

```ts
defineSite({
    site: 'chatgpt',
    hosts: ['chatgpt.com', 'chat.openai.com'],
    address: { chatId: url => …, projectId: url => …, chatUrl: id => … },
    parts: {
        messages: [
            { name: 'units-2026', find: root => …, read: el => ({ role, messageId, body }) },
            { name: 'roles-2023', find: root => …, read: el => ({ role, messageId, body }) },
        ],
        scroller: [ … ], header: [ … ], chatList: [ … ], composer: [ … ],
    },
    markdown: { preformatted: '…', formulas: katex },
});
```

A variant is a few selectors and small functions, without state, observers or changes to the page. Observing, timing, retrying and repairing stay in `PageController` and `DomWatcher`, once for all sites.

### Choosing a variant

- Every variant of a part is tried on the page. It fits if it finds something **and** what it found passes the part's check.
- Checks are shared by all sites. For messages: roles are known, no message contains another, all lie in one scroller, ids are unique, at least one body has text.
- The first fitting one is used, newest first. The choice is kept while it fits and is made again when the page is replaced or the check fails.
- Parts are chosen independently of each other.

### When nothing fits

| State | Meaning | What happens |
|---|---|---|
| `ok` | a variant fits | |
| `waiting` | chat address, but the page is still loading | keep looking, say nothing |
| `unknown` | nothing fits after 10 s, although the page has a message box or text | that feature is off, the others stay |

- **No guessing.** A part that doesn't fit is off. A toolbar on the wrong element is worse than none, and a mark saved under a wrong id stays wrong.
- **Nothing is written** to storage from messages that did not pass the check. Existing marks are never removed because a page can't be read.
- The title bar, which can float, and the chat list, which can be matched by titles, have such a fallback as an ordinary, tested variant.
- The extension's icon shows a mark when a part is `unknown`. A click says in words what is affected, for example "ChatGPT changed its chat list. Labels are off; everything else works", and offers **Copy page structure**.

**Copy page structure** is `scripts/dom-shape.js` built in: tags and attribute names, no text. It is copied for the user to read and send; the extension sends nothing itself.

## Tests

- **Contract test.** One set of checks for the page model, run on every variant of every site: messages in order with roles and bodies, ids equal after a reload, title, chat list, scroller. A new variant is done when it passes.
- **Fixtures** per variant in `test/fixtures/<site>/`, each with a note on its origin: `synthetic`, or `captured <month>`. Captured ones are made by a script that replaces every text with filler of the same length and every id with an invented one, so no chat content gets into the repository.
- **Browser tests** run the main scenarios once per site.
- **A boundary test** fails when a site's name, host or selector appears outside `src/sites/`.
- Old variants stay while the vendor may still serve them, and are removed on purpose, with a note in the changelog.

Tests on fixtures can't tell when a live page changes. That is what the health state is for.

## Not included

- **Loading new selectors from a server.** It would repair pages without a release, but puts what the extension reads under the control of a server. Chrome's store also forbids remote code. Reconsider if breakage becomes frequent.
- **The vendors' private interfaces.** They would be more complete than the page, but are undocumented, use the user's login, and change as well.
- **Finding messages by appearance or with a model.** It guesses, and marks need certainty.

## Permissions

Each new site is a new host in the manifest, and Chrome asks the user to accept it. Sites are therefore optional: switched on in Options, where Chrome asks for that one site.

## Order of work

This changes the order in STORAGE.md, because storage needs `site`, `chatId`, `messageId` and `chatUrl` from here.

1. Page layer with ChatGPT behind it. No visible change; the existing browser tests must pass unchanged. Contract and boundary tests.
2. Health state, the icon's message, Copy page structure, and the capture script.
3. Shared storage.
4. Library page.
5. Claude, from captured pages. The first real test of the model; expect to change it.
6. Gemini.

Open: whether Claude and Gemini show lasting message ids, how they unload long chats, and whether their page headers have room for the title bar. Only captured pages can answer that.
