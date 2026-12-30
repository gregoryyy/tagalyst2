# TODOs and Roadmap for Tagalyst 2

Also see Issues: https://github.com/gregoryyy/tagalyst2/issues

Bugs / Cleanup
- Check on the live site whether collapsing frees the room of a turn, and whether the title bar sits well in the page header.
- Try “Ask AI” on the live sites: whether the message fields take the text, and how long it may be. The pages where Claude and Gemini start a new chat have not been seen yet.
- Try Claude and Gemini on the live sites: toolbars while an answer is written, loading a whole long chat, collapsing, switching between chats.
- Save a page of Gemini again with 0.8.6 or later, which keeps the layout.
- Try “Index all … chats” on the live sites: whether the lists load to the end (Claude's page `/chats` has not been seen yet), whether chats load in a window that is not in front, and whether 12 to 20 seconds between chats are enough.
- Continue a few chats on another device, run “Index all … chats” again, and see whether just these are read again. It relies on the sites listing the last used chat first.
- Look at the history after a day's work on the live sites: whether new messages, new chats and chats in projects get their time, and old ones none.
- Try the history import with real files from ChatGPT, Claude and Google Takeout.
- Check on the live site whether the source of a Mermaid diagram is in the page while the drawing is shown; if not, copies contain the drawing.

Next
- Search by meaning: let the graphics card do it, if the first run takes too long on large libraries. That needs a runtime twice as large.
- Compare the search by meaning with real questions; so far it was measured with made-up ones ([STORAGE.md](STORAGE.md#search-by-meaning)).
- Read the lists of chats on ChatGPT's project pages, too.
- The library page still holds one copy of all texts in memory, about 160 MB for 72,000 messages ([STORAGE.md](STORAGE.md#size)). To need less, it would have to search in the database, which is slower.
- After the 0.8 versions: remove the keys of schema 2.
- More sites: a file in `src/sites/` each ([SITES.md](SITES.md)).
- UI on project overviews. (Issues: #12)
- Long chats: the load is measured on simulated pages only ([ARCH.md](ARCH.md#long-chats)); check on the live sites. Many highlights in one long chat are not measured. (Issues: #10)

Moonshots
- Text-based interface / agent (WebLLM + command API) for organizing content.
- Generalize to arbitrary web pages (meta-layer akin to Hypothesis, focused on personal organization).


Status / Backlog

Done / Current
- History: what was done last, across sites, chats and projects.
- Less memory: the library page holds each text once and fetches only chats with new texts, and the language model is no longer held three times.
- History import for Claude and Gemini.
- Less load in long chats: toolbars far from the view are not painted, and what follows from changes of the page is done less often the longer it takes.
- Search by meaning, with a model on the user's computer. Long answers are cut where their topic may change.
- Questions to ChatGPT, Claude and Gemini with excerpts from the library.
- Indexing a site's chats one by one, with their layout, again when they have gone on elsewhere, and statistics of all chats.
- Search and export across chats, documents from messages with one tag (#7, #9), history import, copy in a folder, dark theme, whole-chat export.
- TS refactor and module split landed; services/controllers/page layer are separate; the page kind gates UI to conversation pages only.
- ChatGPT, Claude and Gemini behind one page layer; the last two are switched on by the user.
- One library over the chats of all sites.
- Toolbars, panels, overview bar, highlights and keyboard on the pages of chats, including chats in projects; other pages stay as they are.
- Highlights + annotations reuse consistent textarea editor; tag editor saves on Enter; note editor saves on Ctrl/Cmd+Enter.
- Markdown export filters out UI, handles LaTeX/canvas, supports focus subsets.
- Tests: Jest unit/jsdom + load smoke; browser tests with the loaded extension (skipped without PUPPETEER_EXECUTABLE_PATH).
- Storage import/export/clear present in Options; YAML keymap drives keyboard shortcuts with fallback defaults.
- Issue refs: #1 (refactor), #2 (export fixes), #3 (tests), #4 (annotations/highlights), #5 (page gating), #6 (keyboard YAML)
