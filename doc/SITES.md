# Page layer

Status: implemented for ChatGPT, Claude and Gemini in `src/sites/`. A first try of the last two on the live sites worked (December 2026). It goes with [STORAGE.md](STORAGE.md).

Goal: everything the extension knows about an AI site's page is in one place per site. A vendor's change then means a change there and nowhere else, and a new vendor is a new folder.

## Three kinds of variation

1. **Vendor.** ChatGPT, Claude, Gemini.
2. **Versions side by side.** A vendor serves different pages to different users, so the version can't be read from a date or a number.
3. **Change over time, one part at a time.** In 2026 ChatGPT's messages changed, and by reports the chat list and the model picker changed separately. A "version" of the whole page does not exist.

So a site is not described by versions but by **parts**, and each part by its known **variants**.

```
sites/chatgpt.ts     messages: roles-2023 | units-2026
                     header:   model-button
                     chatList: links      | titles
        │  picks one variant per part, by looking at the page
        ▼
   PageModel          the same for every site
        ▼
   toolbars, overview, search, export, title bar, labels, storage
```

## The page model

`sitePage`, a `PageModel`, is the page as the rest of the extension sees it (`src/sites/page-model.ts`):

| Question | Methods |
|---|---|
| Which page is this? | `kind()`, `chatId()`, `threadKey()`, `tabTitle()`, `listedTitles()` |
| Which messages are loaded? | `findMessages()`, `closestMessage()`, `messageRole()`, `messageId()`, `messageBodies()` |
| What is a message's text? | `textRoots()`, `isSkipped()` |
| Is the list complete? | `unloadsMessages()`, `messagePlace()`, `hasMoreBelow()` |
| Where may our UI go? | `headerAnchor()`, `pageHeader()`, `composer()`, `hasHeaderActions()` |
| Which chats are listed? | `chatList()`, `projectChats()`, `listedChats()` |
| Can all this be read? | `health()` |

- The model says what is there. What to do with it (pairs, numbers, matching marks) is shared code and the same for all sites.
- `messageId()` is null when the site shows no lasting id. `messageKey()` then uses a hash of the text; [STORAGE.md](STORAGE.md#finding-a-message-again) says how a mark is found when that changes.
- `chatId` and `messageId` go into storage. A new variant must return the same ids for the same chat as the old one, or say in its notes that it can't.

## A site

A `SiteDefinition`, as in `src/sites/chatgpt.ts`: name, hosts, addresses, and per part a list of variants. A variant is a few selectors and small functions, without state, observers or changes to the page. Observing, timing, retrying and repairing stay in `PageController` and `DomWatcher`, once for all sites.

To add a site: a file in `src/sites/`, its hosts in `src/sites/hosts.ts`, the hosts (as `optional_host_permissions`) and the file in `manifest.json`, a line in `test/test-exports.ts`, and a page in `test/fixtures/sites/<site>/`.

### Choosing a variant

- Variants are tried in the order of the definition, and each part on its own.
- A messages variant fits if it finds messages, a role of user or assistant among them, some text, no message inside another, and not one id for most of them.
- It is kept while it finds something, and chosen anew when the address changes.
- Header and chat list have no such check yet. Their first variant that finds something is used.

### When nothing fits

| State | Meaning | What happens |
|---|---|---|
| `ok` | a variant fits | |
| `waiting` | address of a chat, but the messages are not there yet | keep looking, say nothing |
| `unknown` | no messages variant fits after 10 s, although the page has a message box or text | the icon shows `!`, nothing is added to messages |
| `reduced` | works with a limit: no message ids, no text body, or a chat list without links | the popup says so; missing ids also mark the icon |

- **No guessing.** A part that doesn't fit is off. A toolbar on the wrong element is worse than none, and a mark saved under a wrong id stays wrong.
- **Nothing is written** to storage from messages that did not pass the check. Existing marks are never removed because a page can't be read.
- The title bar, which can float, and the chat list, which can be matched by titles, have such a fallback as an ordinary, tested variant.
- It recovers by itself when the messages appear later.
- A click on the icon opens a popup that says in words what is affected, and offers two things for a report. Neither is sent anywhere:
  - **Copy page structure**: an outline of tags, attributes and scrollers.
  - **Save page without its text**: a page of the same layout, to test against.

### What a report contains

`PageReport` builds both. All text is replaced by filler of the same length. Ids are replaced by invented ones, equal ones by equal ones. Images, scripts, form values and links to other sites are left out. In labels (`aria-label`, `title`) and attribute values, common words of user interfaces stay, such as "Copy" or "assistant"; other words are replaced if they are labels, or if they appear in the page's text. A name that appears only in an attribute of its own could pass, so look a report over before you publish it.

The icon can also save pages of sites on which the extension doesn't run: a click on it allows it to read that one tab (`activeTab`). Without the extension, `npm run capture-script` writes `dist/capture-page.js`. Pasted into the DevTools console of an open chat, it saves the same kind of page.

## The sites in December 2026

From saved pages of all three, in [test/captures](../test/captures/README.md):

| | ChatGPT | Claude | Gemini |
|---|---|---|---|
| Message | `data-chatgpt-search-unit-key` | `data-transcript-row` with `data-perf-row` | `user-query`, `model-response` |
| Lasting id | `data-chatgpt-search-message-ids` | `data-of` | only per question and answer: id of `.conversation-container` |
| Place in the chat | no | `data-message-position` of `data-message-count` | no |
| Unloads messages | yes | yes, but keeps the last ones | all 20 turns of the saved chat were there |
| Scroller | `data-app-action-timeline-scroll` | `data-autoscroll-container` | `infinite-scroller.chat-history` |
| Room for the title bar | beside the title | beside the title | the header is empty on the left |
| Address of a chat | `/c/<id>`, also below `/g/<project>/` | `/chat/<id>` | `/app/<id>` |
| Works | always | when switched on | when switched on |

ChatGPT:

- The page keeps the last few chats, each with its own `<main>`, header, scroller and message field. The hidden ones come first, so everything is looked up among what is laid out (`PageModel.shown`).
- The address changes before the messages do. Each chat's messages name their chat (`chatOf`); those of a chat that was open before are left out.
- The scroller runs from top to bottom, not reversed as reports said. Reversed ones still work.
- Each turn has a box with a fixed height (`data-virtualized-turn`). `content/sites.css` lifts it while a message in it is collapsed.
- `data-virtualized-turns-below` says whether more follows (`moreBelow`).
- There is no model button in the header any more. The title bar floats beside the chat's title (`headerRoom`).

Claude:

- Two parts of a chat can be in the page at once: in the saved one, messages 1 to 31 and 62 to 65 of 65. `ThreadIndex.mergeAll` tells them apart by their places.
- The page has a marker for loading older messages, so the places may count from the first message fetched. The index follows if they shift, and does not take place 1 alone for the start of the chat.
- An answer has several parts of text (`data-reply-words`), with lines about steps and thinking between them. Only the parts are the text of the message (`bodyOnly`).
- Each message has a box with a fixed height here, too (`transcript-row`).
- There is an empty `<main>` in front of the real one (`main`).

Gemini:

- A question and its answer share one id, so the message ids are made of it and the role. An answer made anew may get another id; its marks are then found by the text.
- Footnotes, source buttons, suggestions and labels for screen readers are inside the text and left out (`skip`).
- The title of the chat is only in the list and in the browser tab.
- Gems have not been looked at; no saved page has one.

**Not known yet:** a first try on the live sites worked for both. How they fetch older messages, what ids a message has while it is being written, and whether their editors mind our toolbars still has to be seen there.

## Tests

- **Contract test** (`test/sites/contract.test.ts`): one set of checks for the page model, run on every page in `test/fixtures/sites/` (made up) and `test/captures/` (real, with filler text). A new variant is done when it passes.
- **Pages** start with a comment that gives origin, address and expected variant. The origin is `synthetic`, or `captured <month>` for a saved page.
- **Boundary test** (`test/sites/boundary.test.ts`): fails when a site's name, host or selector appears outside `src/sites/`, or when the manifest names other hosts than the definitions.
- **Report test** (`test/sites/page-report.test.ts`): nothing private in a report, and the extension reads a saved page like the original.
- **Browser tests** run the main scenarios on both page structures of ChatGPT, and `test/e2e/sites.test.ts` on simulated pages of Claude and Gemini.
- Old variants stay while the vendor may still serve them, and are removed on purpose, with a note in the changelog.

Tests on fixtures can't tell when a live page changes. That is what the health state is for.

## Not included

- **Loading new selectors from a server.** It would repair pages without a release, but puts what the extension reads under the control of a server. Chrome's store also forbids remote code. Reconsider if breakage becomes frequent.
- **The vendors' private interfaces.** They would be more complete than the page, but are undocumented, use the user's login, and change as well.
- **Finding messages by appearance or with a model.** It guesses, and marks need certainty.

## Permissions

Each new site is a new host, and Chrome asks the user to accept it. Sites other than ChatGPT are therefore optional: switched on with the extension's icon on a page of the site, or in Options. Chrome then asks for that one site. The service worker registers the content scripts for it (`startOnSites` in `src/background.ts`), the same ones that the manifest starts on ChatGPT.

## Order of work

1. Done: page layer with ChatGPT behind it.
2. Done: health state, the icon's message, Copy page structure, and saving a page without its text.
3. Done: shared storage.
4. Done: library page.
5. Done: Claude and Gemini, from captured pages.
6. Next: use both on the live sites for longer.
