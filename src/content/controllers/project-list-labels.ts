/// <reference path="./sidebar-labels.ts" />

/**
 * Injects metadata badges into the thread list of a project page.
 */
class ProjectListLabelController extends SidebarLabelController {
    protected readonly marker: string = 'project-labels';
    protected readonly linkSelector: string = 'li[class*="project-item"] a[href*="/c/"]';

    protected findRoot(): Element | null {
        return document.querySelector('main') || document.body;
    }

    protected renderBadge(badge: HTMLElement, meta: ThreadMetadata) {
        badge.style.cssText = 'margin-top:4px;display:block;font-size:12px;opacity:.75;';
        const parts: string[] = [];
        if (meta.length) parts.push(`${meta.length} prompts`);
        if (meta.chars) parts.push(`${meta.chars >= 10000 ? `${Math.round(meta.chars / 1000)}k` : meta.chars} chars`);
        if (meta.tags?.length) parts.push(meta.tags.join(', '));
        if (meta.note) parts.push(meta.note);
        if (meta.starred) parts.push('★');
        badge.textContent = parts.join(' · ');
    }
}

// Expose for tests
(globalThis as any).ProjectListLabelController = ProjectListLabelController;
