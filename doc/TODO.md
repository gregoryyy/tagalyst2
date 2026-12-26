# TODOs and Roadmap for Tagalyst 2

Also see Issues: https://github.com/gregoryyy/tagalyst2/issues

Bugs / Cleanup
- Check on the live site whether collapsing frees the room of a turn, and whether the title bar sits well in the page header.
- Try “Ask AI” on the live sites: whether the message fields take the text, and how long it may be. The pages where Claude and Gemini start a new chat have not been seen yet.
- Try Claude and Gemini on the live sites: toolbars while an answer is written, loading a whole long chat, collapsing, switching between chats.
- Save a page of Gemini again with 0.14, which keeps the layout.
- Try the history import with a real export file from ChatGPT.
- Check on the live site whether the source of a Mermaid diagram is in the page while the drawing is shown; if not, copies contain the drawing.

Next
- Search by meaning, also to choose the excerpts for a question, and semantic chunks ([STORAGE.md](STORAGE.md#snippets)).
- History import for Claude and Gemini.
- After 0.9: remove the keys of schema 2.
- UI on project overviews. (Issues: #12)
- Performance tuning under large threads; smooth scroll/navigation and highlight rendering. (Issues: #10)

Moonshots
- Text-based interface / agent (WebLLM + command API) for organizing content.
- Generalize to arbitrary web pages (meta-layer akin to Hypothesis, focused on personal organization).


Status / Backlog

Done / Current
- Questions to ChatGPT, Claude and Gemini with excerpts from the library.
- Search and export across chats, documents from messages with one tag (#7, #9), history import, copy in a folder, dark theme, whole-chat export.
- TS refactor and module split landed; services/controllers/page layer are separate; the page kind gates UI to conversation pages only.
- Toolbar/top panels/overview ruler/highlight/keyboard wiring stable for `/c/...` threads (including project threads); overview pages skip UI.
- Highlights + annotations reuse consistent textarea editor; tag editor saves on Enter; note editor saves on Ctrl/Cmd+Enter.
- Markdown export filters out UI, handles LaTeX/canvas, supports focus subsets.
- Tests: Jest unit/jsdom + load smoke; browser tests with the loaded extension (skipped without PUPPETEER_EXECUTABLE_PATH).
- Storage import/export/clear present in Options; YAML keymap drives keyboard shortcuts with fallback defaults.
- Issue refs: #1 (refactor), #2 (export fixes), #3 (tests), #4 (annotations/highlights), #5 (page gating), #6 (keyboard YAML)
