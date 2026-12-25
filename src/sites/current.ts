/// <reference path="./page-model.ts" />

/** The page this script runs in. The manifest only starts it on hosts that are defined. */
const sitePage = PageModel.forHost(location.host) || new PageModel(siteDefinitions[0]);

(globalThis as any).sitePage = sitePage;
