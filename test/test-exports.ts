// Side-effect imports to register globals.
require('../src/shared/config');
require('../src/shared/storage');
require('../src/sites/hosts');
require('../src/shared/records');
require('../src/shared/snippets');
require('../src/worker/text-store');
require('../src/worker/store');
require('../src/worker/reader');
require('../src/library/documents');
require('../src/library/ranking');
require('../src/library/facets');
require('../src/library/search');
require('../src/sites/history-formats');
require('../src/library/zip');
require('../src/library/history-import');
require('../src/library/folder');
require('../src/library/document-view');
require('../src/library/ask');
require('../src/worker/meaning-store');
require('../src/library/meaning');
require('../src/library/model-parts');
require('../src/library/statistics');
require('../src/library/history');
require('../src/content/constants');
require('../src/content/utils');
require('../src/content/services/shadow-host');
require('../src/sites/page-model');
require('../src/sites/chatgpt');
require('../src/sites/claude');
require('../src/sites/gemini');
require('../src/sites/current');
require('../src/content/services/storage');
require('../src/content/services/thread-index');
require('../src/content/services/jump');
require('../src/content/services/chat-texts');
require('../src/content/dom/message-adapters');
require('../src/content/dom/thread-dom');
require('./support/api-shim');
require('./support/fakes');
require('../src/content/services/render-scheduler');
require('../src/content/services/thread-metadata');
require('../src/content/services/transcript');
require('../src/content/services/thread-renderer');
require('../src/content/services/dom-watcher');
require('../src/content/controllers/thread-metadata');
require('../src/content/state/focus');
require('../src/content/markdown');
require('../src/content/services/page-report');
require('../src/content/services/page-health');
require('../src/content/controllers/top-panel');
require('../src/content/controllers/keyboard');
require('../src/content/controllers/sidebar-labels');
require('../src/content/controllers/project-list-labels');
require('../src/shared/globals');
require('../src/content/globals');

// Extract from globals set by the modules.
const globals = globalThis as any;

export const Utils = globals.Utils;
export const EXT_ATTR = globals.EXT_ATTR;
export const RenderScheduler = globals.RenderScheduler;
export const FocusService = globals.FocusService;
export const FocusController = globals.FocusController;
export const FOCUS_MODES = globals.FOCUS_MODES;
export const focusMarkerColors = globals.focusMarkerColors;
export const TopPanelController = globals.TopPanelController;
export const TAGALYST_CONFIG_STORAGE_KEY = globals.TAGALYST_CONFIG_STORAGE_KEY;
export const TAGALYST_DEFAULT_CONFIG = globals.TAGALYST_DEFAULT_CONFIG;
export const tagalystStorage = globals.tagalystStorage;
export const ThreadMetadataService = globals.ThreadMetadataService;
export const ThreadMetadataController = globals.ThreadMetadataController;
export const DomMessageAdapter = globals.DomMessageAdapter;
export const DomPairAdapter = globals.DomPairAdapter;
export const ThreadDom = globals.ThreadDom;
export const TranscriptService = globals.TranscriptService;
export const ApiThreadAdapter = globals.ApiThreadAdapter;
export const ThreadIndex = globals.ThreadIndex;
export const MarkdownSerializer = globals.MarkdownSerializer;
export const KeyboardController = globals.KeyboardController;
export const DomWatcher = globals.DomWatcher;
export const FakeThreadAdapter = globals.FakeThreadAdapter;
export const FakeMessageAdapter = globals.FakeMessageAdapter;
export const ThreadRenderService = globals.ThreadRenderService;
export const ToolbarController = globals.ToolbarController;
export const {
    sleep,
    hashString,
    normalizeText,
    placeCaretAtEnd,
    mountFloatingEditor,
    markExtNode,
    closestExtNode,
    isExtensionNode,
    mutationTouchesExternal,
} = globals.Utils || {};
export const SidebarLabelController = globals.SidebarLabelController;
export const ProjectListLabelController = globals.ProjectListLabelController;
export const sitePage = globals.sitePage;
export const PageModel = globals.PageModel;
export const siteDefinitions = globals.siteDefinitions;
export const PageReport = globals.PageReport;
export const Records = globals.Records;
export const TagalystStore = globals.TagalystStore;
export const StorageService = globals.StorageService;
export const ChatTextService = globals.ChatTextService;
export const snippetStrategies = globals.snippetStrategies;
export const splitSnippets = globals.splitSnippets;
export const LibraryDocs = globals.LibraryDocs;
export const LibrarySearch = globals.LibrarySearch;
export const libraryFacets = globals.libraryFacets;
export const RANKING = globals.RANKING;
export const HistoryImport = globals.HistoryImport;
export const LabelDocuments = globals.LabelDocuments;
export const historyFormats = globals.historyFormats;
export const ModelParts = globals.ModelParts;
export const LibraryHistory = globals.LibraryHistory;
export const WrittenTimes = globals.WrittenTimes;
export const TextStore = globals.TextStore;
export const TextNews = globals.TextNews;
export const LibraryAsk = globals.LibraryAsk;
export const ASKING = globals.ASKING;
export const MeaningIndex = globals.MeaningIndex;
export const MEANING = globals.MEANING;
export const MEANING_MODEL = globals.MEANING_MODEL;
export const ChatReader = globals.ChatReader;
export const LibraryStatistics = globals.LibraryStatistics;
