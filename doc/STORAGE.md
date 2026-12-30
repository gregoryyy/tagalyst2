# Shared storage

Status: implemented for ChatGPT, Claude and Gemini, with the library page; with a history import for each. It goes with [SITES.md](SITES.md).

Goal: one place to find everything from ChatGPT, Claude, Gemini and later sites: marks, and the text of the chats.

## Decisions

| Question | Decision |
|---|---|
| Snippets | Adjustable: by paragraphs (default) or a number of characters. The search by meaning has [its own way](#search-by-meaning). |
| What is searched | Whole chats. Ranking, filters and facets can be changed later. |
| Sync between computers | None. An import that merges, and a copy in a folder instead. |
| Tag names | One set for all sites, lower case. |

Two consequences run through the design. Texts are stored whole and as facts, and everything that may change (snippets, ranking, facets) is made from them. And texts are kept apart from marks: marks are the user's work and can't be recreated, texts can.

## Two stores

| | Marks and chats | Texts |
|---|---|---|
| Where | `chrome.storage.local` | IndexedDB `tagalyst` of the extension |
| Key | `chat:<site>:<chatId>` | chat key and message key |
| Types | `ChatRecord`, `Mark` in `src/shared/records.ts` | `TextRecord` in `src/worker/text-store.ts` |
| Read by | every tab and the library, with change events | worker and the extension's pages |

Both belong to the extension, so all sites share them. The `unlimitedStorage` permission lifts the limit of 10 MB; Chrome shows no warning for it.

**Chats.** One record per chat with title, the user's name for it, project, link, counts, star, tags, note and all marks. Every opened chat has one, for the counts in the sidebar.

**Marks.** What the user attached to one message, with role, position, snippet and dates. Converted marks have no dates, and none are invented.

**Texts.** One entry per message: Markdown, role, hash, place in the chat (`ordinal`, `prev`), first and last time saved. Markdown keeps paragraphs, lists and code apart, which later methods for snippets need. `ordinal` is only set when the whole chat is known; `prev` links neighbours before that. Earlier branches of an edited chat stay.

## Snippets

`src/shared/snippets.ts` has a list of methods. A method turns a text into spans:

```ts
snippetStrategies.chars = { split: (text, size) => [{ start: 0, end: 300 }, …] };
```

- `logic` joins whole Markdown blocks (heading with its paragraph, list, table, code, formula) up to the size. `chars` cuts after a number of characters.
- The setting names the method and the size: `snippetStrategy` and `snippetSize`. Options shows both. Installations from before 0.8.2 keep `chars` until it is changed there.
- A method may return a promise, so one that asks a model fits in.
- A mark keeps its first snippet and the name of the method that made it. When the setting changes, the worker makes all of them again from the stored texts. Marks whose text is not stored follow when their chat is next opened.
- Snippets of whole chats, for search, are not stored. The search makes them when it needs them, or keeps an index that can be thrown away.

To add a method: an entry in the list, and its name in the setting.

## One writer

The service worker (`src/worker/store.ts`) makes all changes, one after the other. Tabs and pages read directly and send commands: `mark.update`, `mark.locate`, `chat.update`, `chat.texts`, and from the extension's own pages also `doc.update`, import and delete.

- A command says what changed, not what the result should be. Two tabs can then change the same message without losing anything.
- Each command can be repeated without harm. Chrome may stop a worker at any time; the tab then sends the command again.
- If the user's change could not be saved, the page says so.
- The worker takes the site from the sender's address, never from the message. Links are only kept if they lead to that site.

## Finding a message again

1. One of the mark's keys is the message's key: the site's id, or a hash if it has none.
2. If the whole chat is known and the mark's message is not in it: role and text are equal. A short text must also be in the same place, because "yes" is often said twice.
3. For an answer that was marked while it was being written: exactly one answer starts with the stored beginning.
4. Otherwise the mark is unplaced. It stays stored with its snippet, and is never moved to a message that merely looks similar.

After 2 and 3 the new key is added to the mark. The old one stays, so the mark is also found if the site goes back.

## Saving texts

The page hands over a chat's text two seconds after it has stopped changing, in small steps, and only what is new. Only what the browser has loaded can be saved: of a long chat, the part that was scrolled through. Chats that were not opened with this version are not in the store.

## Conversion from schema 2

The worker converts on first start, in one write. The old keys stay for one version so that the previous version still works; the next version removes them. If the conversion fails, nothing is written at all and the page says so. Export leaves the old keys out.

## Export and import

Export writes both stores into one JSON file, without texts if the box in Options is cleared. Import accepts files of all versions, checks them first, and asks:

- **Add to what is here**: joins chat by chat and mark by mark. Nothing is dropped; different notes are joined; of a text the newer one stays, with the earlier date of the two. The order of a document stays as it is here.
- **Replace everything**: texts are only replaced if the file has some.

A mark that was deleted on one computer comes back from the other, because the file doesn't say what was deleted.

## History from a site's export file

"Add history…" in the library reads the ZIP files that ChatGPT, Claude and Google Takeout give out, or the JSON file from one of them. `zip.ts` and `history-import.ts` read it as a stream, chat by chat. What a chat looks like in the file is in `src/sites/history-formats.ts`, one reader per site.

- It is joined like any import. Marks and newer texts stay; the dates of messages come from the file.
- All branches of a chat are read. Only messages of the last one get a place.
- System messages, tool output and hidden messages are left out; pictures become `[Image]`.
- Claude: the parts of a message that are text; thinking and the use of tools are left out, and files become `[File: name]`. If messages name the one they follow, that makes the order, otherwise their place in the file. The ids are those of the page.
- Gemini: Takeout has a list of activities, each with a prompt (`title`, after "Prompted "), the answer as HTML and the time. With a link to a chat, entries are joined to it; no description shows that real files have one. Without, each becomes a chat of its own, `activity-<time>`, that can't be opened. In other languages than English the words in front of the prompt stay, as they are not known.
- An answer from Google's list is left out if a Gemini chat here has one that begins with the same 100 letters. The other way round it isn't checked: chats indexed after the import are there twice.
- The readers follow public descriptions of the formats and have not been tried with real files. For Gemini the descriptions contradict each other; two of the forms they describe are read.

## Reading a site's chats one by one

"Index all … chats" in the library opens the chats of one site in a window of its own. The extension there saves each one as if the user had opened it; there is no second way of reading, and no call to a site's internal interfaces.

- `ChatReader` (`src/worker/reader.ts`) keeps the state in `chrome.storage.session`: it is gone with the browser, and nothing starts by itself. `ReadingService` (`src/content/services/reading.ts`) does the page's part, and only in that tab.
- First the page scrolls the site's list of chats (`listPath` in `src/sites/hosts.ts`) until nothing new comes. Each chat gets a record with its title, so it can be found by title before it was read.
- Then each chat that is not in the index as a whole is opened, loaded to its start, and saved. After a pause of 12 to 20 seconds the page asks for the next one.
- `readAt` in a chat's record is when all of it was last saved, from the first message to the last. Any visit sets it, and a site's export file does, too. A chat that was only read in part comes again in the next run.
- Chats that have gone on elsewhere, such as on a phone, are found by the order of the site's list, which has the last used first. The order is kept under `order:<site>`. The next time, the chats at the end that are still in their old order are unchanged; the first one out of order, going up, has moved to the front, and all above it were used even later. They get `changedAt` and count as "in part" until they are read again (`Records.isWhole`).
- The order can't tell when a chat at the top has gone on and stayed there. So the first five are opened in every run. More than five that went on in just their old order are missed until one of them is opened.
- When the order was not kept yet, chats above a new one are taken for changed. Chats that are pinned above the others, or that went on in this browser, can be read again without need.
- The lists give no dates in the pages saved in December 2026, so there is only the order. That each site sorts its list like this has not been checked on the live pages.
- A chat that is read again joins what is stored, so only its new part has to load.
- Each message is saved with its height and the width of its column (`height`, `width`), unless it is collapsed. `ThreadIndex.heights()` turns them into heights at the present width, and judges messages without them by the length of their text, on the scale of the others. The overview bar takes its places from these, so they are right before the site has loaded the chat. In a simulated chat of 50 prompts with a picture in 12 answers, the marks were off by at most 0.5% of the bar on the second visit, and by up to 21% when judged by text length alone. How the site itself estimates heights while scrolling can't be changed from outside.
- An alarm (permission `alarms`) gives up a page that says nothing for two minutes. After five failures in a row the run stops, and the window stays so that the user can see why.
- A page nobody sees gets no animation frames. Our own drawing then uses a timer, but sites may load less; hence the window that should stay visible.

## Size

Measured in December 2026 in a cloud container with made-up texts of 1,500 characters, 24 messages per chat: 72,000 messages (108 million characters) take 161 MB on disk. It takes 0.2 to 0.4 s until the results of a search are shown, and 0.5 to 0.6 s to choose excerpts for a question. With `unlimitedStorage` the database may use the free disk. Texts in other scripts than Latin take more.

Memory of the library page with these 72,000 messages:

| | 0.8.16 | 0.8.17 |
|---|---|---|
| Kept by the page (JavaScript) | 279 MB | 163 MB |
| Its process at rest | 333 MB | 203 MB |
| At most while it opens | 465 to 581 MB | 341 to 381 MB |
| At most when the user comes back to it | 644 to 680 MB | 211 MB |

Before, each text was kept a second time in lower case, and everything was read again at each return. Now the lower case is made during the search. It still grows with the number of messages.

So the search has no index of words: going through the texts is fast enough. Statistics are counted when they are shown, and not stored.

### When something happened

`savedAt` is when a message was first saved. For an old chat that is the time of its indexing, so it can't tell what was done last. The history uses, in this order:

| Known | From | Shown as |
|---|---|---|
| `writtenAt` | The message was seen to come about: added at the end of a chat that was open, the first prompt after the page for a new chat, or an answer that got longer at least three times (`WrittenTimes`). Or a history file has its time. | 14:20 |
| `savedAt`, more than a minute after the first message of the chat and behind all that was there then | The chat was read again and had gone on. | by 14:20 |
| `changedAt` of a chat that was not read since | The site's list has moved it up. | by 14:20, not indexed again yet |
| nothing | | under “without a date”, in the order of the site's list |

Changes of marks are dated by `updatedAt`. Known limits: a chat with one prompt that is opened from the site's search on the page for a new chat can be taken for new. A new version of an old prompt is dated only while its answer is being written. History files that were added before 0.8.19 have to be added again to give their dates.

## Copy in a folder

"Keep a copy in a folder…" writes the library to a folder the user chooses:

```
chats/<site>/<id>.json        chat, marks and texts, to read in again
markdown/<site>/<title>.md    the same for people and other programs
```

- The browser's own storage stays the one that is worked with. `unlimitedStorage` already lifts its limit, so the folder is not needed for space. It is a backup, it survives removing the extension, and other programs can search it.
- Only an open library page can write there, and only what has changed. Chrome may ask for permission again after a restart; until then nothing is copied.
- Nothing is lost through the folder: texts deleted in the browser stay in the files. If the browser's library was emptied or replaced, nothing is written until the folder has been read in ("Join"). `__tagalyst_library_id__` ties the two together.
- Changes made to the files by hand are only read when joining.

## Documents

All messages with the same tag make a document (`document-view.ts`). Title and order are stored under `doc:<tag>`; messages tagged later come at the end, in the order of their chat. It can be copied or saved as Markdown, and printed.

## The open chat

A page may read the stored texts of its own chat (`chat.known`; the worker finds the chat by the tab's site and the id). `known-chat.ts` follows `prev` from the first loaded message to the start, so prompts have their numbers, and copies are whole, before the site has loaded that part. `start` marks a first message for which nothing older came although there was time to load it. Versions before 0.8.4 could take the first loaded message for the start, so a `prev: null` from them without `start` is not trusted.

## Asking with excerpts

"Ask AI" in the library finds messages that may help with a question and puts them, with the question, into the message field of a new chat in the user's own account at ChatGPT, Claude or Gemini. For the last two Chrome asks for access first, if they are not switched on yet. No key is needed, and the extension never presses send.

- `ask.ts` finds the excerpts. Unlike the search it takes any of the words: rare ones count more, endings and common words (English, German) are ignored, and an answer also counts for what its prompt says. It finds words, not meanings. With the search by meaning on, `blend` adds both scores, the words with a weight of 0.2, and an answer also comes in when its prompt is close.
- `listChats` adds the user's chats, one line each: title, month, start of the first prompt. The AI is asked to name those that fit by meaning. The list takes up to half of the room, first chats with hits, then the newest; a checkbox leaves it out. The filters of the library apply to it too.
- A long message is cut to the pieces that fit. At most four messages come from one chat. The numbers are in `ASKING`.
- `message` writes the text. Excerpts are numbered and have date and link, so that the answer can point to them. They are marked as quotations, and can't close their own frame.
- Messages made this way are left out when the next question is asked.
- The worker keeps the text in `chrome.storage.session` for the new tab only, until the page has it or the tab is closed. `src/content/services/ask.ts` types it in, behind a draft that may be there, and again if the site replaces the field while it starts.
- A site takes questions if `newChatPath` is set in `src/sites/hosts.ts`.

## Search by meaning

Off until the user downloads the model in the library, under Index. `src/library/meaning.ts` says what is compared and how, `meaning-worker.ts` runs the model, `meaning-view.ts` keeps everything up to date.

- **Model:** `snowflake-arctic-embed-m-v2.0` (Apache 2.0), 8 bit, 328 MB with its tokenizer, from huggingface.co in a fixed version. A file with another SHA-256 is not kept. The extension may not load code from elsewhere, so the runtime (ONNX Runtime for WebAssembly, MIT) and the tokenizer (Apache 2.0) come with it.
- **Work:** each message is cut where its topic may change: at each paragraph, together with the heading above it, and between the items of a list, in groups of up to 200 characters. Lines under 60 characters go with the next paragraph, and paragraphs far over 600 are cut. The model turns each into 768 numbers, of which the first 256 are kept; it is trained for that, and in the test they were as good as all. In front of the first piece go the title of the chat and the prompt it answers, as "wait until it doubles" says little without them. Later pieces stay plain: they may be about something else. That happens while the library is open, newest messages first, with at most half of the processor's threads, and goes on the next time where it stopped. A changed text, title or prompt is done again.
- **Storage:** the database `tagalyst-meaning` has the model and one record per message, 256 bytes per piece. The files of an earlier model are deleted when the library opens. It can be thrown away and made again, so the library page writes it itself, it is in no export, and "Delete texts" empties it too: such numbers tell something about the text.
- **Search:** the question goes through the model and is compared with every piece. Below 0.2, or 0.6 of the best, nothing is shown; below 0.28 it is under "Weak matches", or under "Nothing is clearly close in meaning" if there is nothing better; what also has some of the words moves up; nor more than 3 messages per chat and 30 in all.
- **Memory:** the page takes about 490 MB while the model works, 720 MB for a moment while it starts, and after a minute without work it is ended, which leaves about 90 MB; the next question starts it again in two to three seconds. Up to 0.8.16 it was 1,240 MB while working and 1,330 MB at the start, because the runtime read the model by holding it three times. `model-parts.ts` now gives it a description that says where in the file the weights are, so each is copied once to its place. The numbers it makes are the same. Measured with an empty library, as memory of the process that is not backed by files.
- **Threads** need a page isolated from others (`cross_origin_embedder_policy`, `cross_origin_opener_policy` in the manifest), and WebAssembly needs `wasm-unsafe-eval`. Neither allows code from the web.

Measured in December 2026 with made-up chats and questions, English and German. 55 questions share few words with the text they are about, 7 are exact terms. The chats have a title, a prompt and a short answer; 50 are about the questions, 50 about other things, and 500 have paragraphs of software documentation. The values were chosen with other questions (69, about the other 50 chats); these were only used to check.

| Right chat first / among the first three, of 55 | Ask AI | Close in meaning |
|---|---|---|
| By words only | 7 / 11 | – |
| 0.8.10: lists joined by place, pieces without context | 21 / 34 | 29 / 42 |
| Scores added | 33 / 41 | 29 / 44 |
| Title and prompt in front, limit of 0.6 (0.8.11) | 38 / 45 | 39 / 48 |

In a test with answers about four things each, title and prompt in front of the first piece only were best: texts with the first thing were found far better (39 instead of 25 first), those with a later one slightly worse (21 instead of 25 first, 27 in both cases among the first three). That was measured with the smaller model.

That model, `paraphrase-multilingual-MiniLM-L12-v2`, saw no connection in many of the questions that failed. So 0.8.12 has a larger one. Compared with 61 new questions about the same 100 chats, not used to choose anything:

| Right chat first / among the first three, of 61 | Ask AI | Close in meaning | Somewhere in that list, and its length |
|---|---|---|---|
| Smaller model (0.8.11) | 40 / 48 | 40 / 50 | 52, 11.2 |
| Larger model (0.8.12) | 48 / 51 | 48 / 52 | 56, 6.0 |

The search by words finds hardly any of these, as it wants all words. For 20 questions that no chat answers, the list was empty only once and had 9 messages on average, so a list does not mean that something fits. Real chats are longer and their titles can be worse; less is to be expected there.

Up to 0.8.12, paragraphs were joined up to 600 characters, so a piece could be about several things and was close to none of them. Compared with 7 written answers of five or six sections (32 questions) and 10 answers put together from five unrelated texts each (62 questions), all in one library and not used to choose anything:

| Answers about several things, of 94 | Right one first / among the first three | Within the limits of the list |
|---|---|---|
| Joined up to 600 characters (0.8.12) | 55 / 68 | 66 |
| Cut at paragraphs and list items (0.8.13) | 67 / 82 | 86 |

Most of the gain is in the mixed answers. In those written about one subject it is small: 23 instead of 21 of 32 first. The model gets the same amount of text, so it takes about as long; there are more rows to store and compare, and for questions without an answer about one more wrong hit.

Whether anything fits can only be told roughly. The closeness is higher for a right chat than for the best one of an unanswerable question in 71 of 100 pairs. So weak matches are marked and not hidden. With the line at 0.28, on questions not used to choose it:

| | Nothing clearly close | Right chat above the line / below it |
|---|---|---|
| 93 questions that a chat answers | 10, although the right one is in the list | 68 / 18 |
| 40 questions that no chat answers | 25, rightly | – |

Not better at telling it: how far a score stands out from the rest of the library, the words in common, the question read without its prefix, and the second model named below, which was no better than guessing.

Tried and left out:

- Joining neighbouring paragraphs that are close in meaning, at three limits: never better than single paragraphs, mostly worse, and it needs the model twice.
- The title in front of the later pieces too, or the score of the first piece added to theirs: worse.

- `multilingual-e5-small`: worse in all variants.
- `paraphrase-multilingual-mpnet-base-v2` (296 MB): between the two.
- `granite-embedding-97m-multilingual-r2`: about as good as the smaller model, but its scores do not tell whether anything fits.
- A second model that reads the question together with each of the best 20 (`mmarco-mMiniLMv2-L12-H384-v1`): worse, slow, and another 135 MB.
- Title and prompt in front of every piece: worse where an answer has several topics.

1,200 short messages took a bit more than three minutes with two threads in a cloud container that was also busy with other things; the smaller model took one minute.

## Privacy

- On disk, not encrypted: the text of every chat that is opened, titles and links. The setting "Keep the text of chats I open" turns this off, and "Delete texts" removes what is there.
- The download of the language model tells huggingface.co the user's address on the internet, and nothing about the chats.
- Nothing else leaves the computer, unless the user sends a question with excerpts; then these go to the AI site. The library shows them first, and any of them can be left out. An exported file and the folder contain all of it, readable by every program; a folder that is synchronized by a cloud service is sent there.

## The library page

`options/library.html`, opened from the popup of the icon. Each part that may change is on its own in `src/library/`:

| File | What it decides |
|---|---|
| `documents.ts` | what can be found: each message with its mark, and each chat; the fields that are searched |
| `search.ts` | what matches: all words, phrases in quotes, any case; which piece of a text is shown |
| `ranking.ts` | the order. `rankHit` turns the facts of a hit into a number, with the weights in `RANKING` |
| `facets.ts` | the filters. A facet is an entry in `libraryFacets` with a name and a function that gives a document's values |
| `markdown-view.ts` | how a text is drawn: Markdown, formulas (KaTeX), diagrams (Mermaid), SVG |
| `meaning.ts`, `meaning-worker.ts`, `meaning-view.ts` | what is close in meaning, and the model for it |
| `ask.ts`, `ask-view.ts` | which excerpts go with a question, and the text of the message |
| `document-view.ts` | documents from messages with one tag |
| `sources.ts`, `zip.ts`, `history-import.ts`, `folder.ts` | reading in a history, and the folder |
| `library.ts` | the page |

- Without a query the page shows everything that is marked.
- Ranking looks at where the words are (title, tag, note, highlight, text), how often, how long the text is, whether it is marked, and its age.
- A word that is only in the title finds the chat, not each of its messages.
- Snippets are cut with the method from the settings; the piece with most of the words is shown.
- Tags, notes and stars can be changed there; the changes go through the worker like all others.
- Markdown from chats is drawn. HTML in it stays text, diagrams and SVG are shown as pictures so that no script in them can run, and pictures from the web are only links.

**Without an index.** The page reads all texts when it opens and goes through them for each search. The worker notes under `texts:<chat>` in `chrome.storage.session` which chats got new texts; when the user comes back to the page, it reads only those again. An index follows if this is too slow with real data.

**Opening a hit.** The worker shows the chat in its tab, or in a new one, and passes on the message's keys and the places of its neighbours. `src/content/services/jump.ts` scrolls there. In a chat that loads only a part of itself it judges the distance by the neighbours, or goes upwards if it knows none. It stops when the user scrolls, clicks or types, and says so if the message is not there.
