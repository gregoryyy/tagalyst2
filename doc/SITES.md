# Page layer

Status: steps 1 and 2 are implemented, for ChatGPT, in `src/sites/`. The rest is a proposal and goes with [STORAGE.md](STORAGE.md).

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
| Is the list complete? | `unloadsMessages()` |
| Where may our UI go? | `headerAnchor()`, `pageHeader()`, `composer()`, `hasHeaderActions()` |
| Which chats are listed? | `chatList()`, `projectChats()` |
| Can all this be read? | `health()` |

- The model says what is there. What to do with it (pairs, numbers, matching marks) is shared code and the same for all sites.
- `messageId()` is null when the site shows no lasting id. `messageKey()` then uses a hash of the text, as before; the locator in STORAGE.md will replace that.
- `chatId` and `messageId` go into storage. A new variant must return the same ids for the same chat as the old one, or say in its notes that it can't.

## A site

A `SiteDefinition`, as in `src/sites/chatgpt.ts`: name, hosts, addresses, and per part a list of variants. A variant is a few selectors and small functions, without state, observers or changes to the page. Observing, timing, retrying and repairing stay in `PageController` and `DomWatcher`, once for all sites.

To add a site: a file in `src/sites/`, its hosts and the file in `manifest.json`, a line in `test/test-exports.ts`, and a page in `test/fixtures/sites/<site>/`.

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

The extension doesn't run on Claude and Gemini yet. For these, `npm run capture-script` writes `dist/capture-page.js`. Pasted into the DevTools console of an open chat, it saves the same kind of page.

## Tests

- **Contract test** (`test/sites/contract.test.ts`): one set of checks for the page model, run on every page in `test/fixtures/sites/`. A new variant is done when it passes.
- **Pages** start with a comment that gives origin, address and expected variant. The origin is `synthetic`, or `captured <month>` for a saved page. So far there are only synthetic ones.
- **Boundary test** (`test/sites/boundary.test.ts`): fails when a site's name, host or selector appears outside `src/sites/`, or when the manifest names other hosts than the definitions.
- **Report test** (`test/sites/page-report.test.ts`): nothing private in a report, and the extension reads a saved page like the original.
- **Browser tests** run the main scenarios on both page structures.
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

1. Done: page layer with ChatGPT behind it.
2. Done: health state, the icon's message, Copy page structure, and saving a page without its text.
3. Shared storage.
4. Library page.
5. Claude, from captured pages. The first real test of the model; expect to change it.
6. Gemini.

Open: whether Claude and Gemini show lasting message ids, how they unload long chats, and whether their page headers have room for the title bar. Only captured pages can answer that.
