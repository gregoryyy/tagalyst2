/// <reference path="../services/thread-metadata.ts" />
/// <reference path="../controllers/editor.ts" />
/// <reference path="../services/shadow-host.ts" />

/**
 * Renders and edits thread-level metadata (name, tags, note, length).
 */
class ThreadMetadataController {
    private headerEl: HTMLElement | null = null;
    private nameEl: HTMLElement | null = null;
    private tagsEl: HTMLElement | null = null;
    private noteEl: HTMLElement | null = null;
    private lengthEl: HTMLElement | null = null;
    private charsEl: HTMLElement | null = null;
    private titleMarkerEl: HTMLElement | null = null;
    private projectEl: HTMLElement | null = null;
    private starButton: HTMLButtonElement | null = null;
    private currentThreadId: string | null = null;
    private isEditingName = false;
    /** Whether the prompt count covers the whole thread. */
    private complete = true;
    private nameBeforeEdit: string | null = null;
    private renderedTitle = '';
    private titleOwner = { title: '', threadId: '' };
    private titleRefreshTimer: number | null = null;

    constructor(private readonly service: ThreadMetadataService, private readonly editor: EditorController) { }

    /** True while the header for this thread is on the page; the site may have dropped it. */
    isMounted(threadId: string) {
        return !!this.headerEl?.isConnected && this.currentThreadId === threadId;
    }

    remove() {
        this.headerEl?.remove();
        this.headerEl = null;
        this.currentThreadId = null;
        this.isEditingName = false;
        if (this.titleRefreshTimer) clearTimeout(this.titleRefreshTimer);
        this.titleRefreshTimer = null;
    }

    ensure(container: HTMLElement, threadId: string) {
        if (this.isMounted(threadId)) return this.headerEl;
        this.remove();
        const header = document.createElement('div');
        header.id = 'ext-thread-meta';
        header.className = 'ext-thread-meta ext-toolbar';
        header.style.display = 'flex';
        header.style.alignItems = 'center';
        header.style.justifyContent = 'space-between';
        header.style.flex = '1 1 auto';
        header.style.width = 'auto';
        header.style.maxWidth = '100%';
        header.style.margin = '0';
        header.style.gap = '12px';
        header.style.padding = '.25rem .65rem';
        header.style.borderRadius = '12px';
        header.innerHTML = `
            <div class="ext-thread-meta-left" style="display:flex;flex-direction:column;gap:0;flex:1 1 auto;min-width:0;">
                <div class="ext-thread-meta-project" style="font-size:11px;color:#555;font-weight:600;line-height:1.2;display:none;"></div>
                <div class="ext-thread-meta-name" contenteditable="true" aria-label="Thread name" style="font-size:15px;font-weight:600;line-height:1.3;"></div>
                <div class="ext-thread-meta-sub" style="display:flex;flex-wrap:wrap;gap:6px;font-size:12px;color:#444;align-items:center;margin-top:-2px;">
                    <span class="ext-thread-meta-length"></span>
                    <span class="ext-thread-meta-chars"></span>
                    <span class="ext-thread-meta-tags"></span>
                    <span class="ext-thread-meta-note"></span>
                    <span class="ext-thread-meta-title-changed" style="display:none;color:#2b7a0b;font-weight:600;">Title changed</span>
                </div>
            </div>
            <div class="ext-thread-meta-right ext-toolbar" style="display:flex;gap:6px;flex-shrink:0;padding:0;border:none;box-shadow:none;background:transparent;">
                <button type="button" class="ext-thread-meta-edit-name" title="Edit title (C)"><span class="ext-btn-icon">✎<small>C</small></span></button>
                <button type="button" class="ext-thread-meta-edit-tags" title="Edit tags (T)"><span class="ext-btn-icon">✎<small>T</small></span></button>
                <button type="button" class="ext-thread-meta-edit-note" title="Edit annotation (A)"><span class="ext-btn-icon">✎<small>A</small></span></button>
                <button type="button" class="ext-thread-meta-star" title="Star thread" aria-pressed="false"><span class="ext-btn-icon" style="transform: translate(0,0);">☆</span></button>
            </div>
        `;
        Utils.markExtNode(header);
        this.headerEl = header;
        this.place(container);
        this.nameEl = header.querySelector('.ext-thread-meta-name');
        this.tagsEl = header.querySelector('.ext-thread-meta-tags');
        this.noteEl = header.querySelector('.ext-thread-meta-note');
        this.lengthEl = header.querySelector('.ext-thread-meta-length');
        this.charsEl = header.querySelector('.ext-thread-meta-chars');
        this.titleMarkerEl = header.querySelector('.ext-thread-meta-title-changed');
        this.projectEl = header.querySelector('.ext-thread-meta-project');
        this.starButton = header.querySelector('.ext-thread-meta-star');
        this.currentThreadId = threadId;
        this.bindEditors(threadId);
        return header;
    }

    /**
     * Puts the bar beside the model selector, or over the transcript while there is none. Call
     * regularly: the site's header can appear after the thread and be replaced at any time.
     */
    place(container: HTMLElement) {
        const header = this.headerEl;
        if (!header || this.isEditingName) return;
        if (this.currentThreadId && document.title !== this.renderedTitle) {
            const threadId = this.currentThreadId;
            this.renderedTitle = document.title;
            this.service.read(threadId).then(meta => this.render(threadId, meta));
        }
        const button = ThreadMetadataController.findModelButton();
        if (button?.parentElement) {
            if (button.nextElementSibling === header) {
                this.keepClearOfPanels();
                return;
            }
            header.classList.remove('ext-thread-meta--floating');
            header.style.top = header.style.left = '';
            button.after(header);
            const row = button.parentElement;
            Object.assign(row.style, { display: 'flex', alignItems: 'center', gap: '10px', minWidth: '0' });
            // Let a group inside the header use its width; the header itself would grow in height.
            if (row.tagName !== 'HEADER') row.style.flex = '1 1 auto';
            this.keepClearOfPanels();
            return;
        }
        if (!header.classList.contains('ext-thread-meta--floating') || !header.isConnected) {
            header.classList.add('ext-thread-meta--floating');
            shadowHostService.append(header);
        }
        const rect = container.getBoundingClientRect();
        const top = `${Math.max(rect.top, 0) + 8}px`;
        const left = `${rect.left + 40}px`;
        if (header.style.top !== top) header.style.top = top;
        if (header.style.left !== left) header.style.left = left;
        this.keepClearOfPanels();
    }

    /** The search and tag panels float over the right end of the page header. */
    private keepClearOfPanels() {
        const header = this.headerEl!;
        const panels = shadowHostService.getById('ext-top-panels')?.getBoundingClientRect();
        const bar = header.getBoundingClientRect();
        const overlaps = !!panels?.width && panels.top <= bar.bottom && panels.bottom >= bar.top;
        const maxWidth = overlaps ? `${Math.max(200, Math.round(panels.left - bar.left - 12))}px` : '100%';
        if (header.style.maxWidth !== maxWidth) header.style.maxWidth = maxWidth;
    }

    private static findModelButton() {
        const names = ['[data-testid*="model-switcher"]', '[aria-label*="model" i]', '[aria-label*="mode" i]', '[data-testid*="mode" i]'];
        for (const name of names) {
            const button = Array.from(document.querySelectorAll<HTMLElement>(`header button${name}`))
                .find(el => !Utils.closestMessage(el) && !el.closest('nav, aside') && !Utils.isExtensionNode(el));
            if (button) return button;
        }
        return null;
    }

    async render(threadId: string, meta: ThreadMetadata, complete = this.complete) {
        this.complete = complete;
        if (!this.headerEl || this.currentThreadId !== threadId) return;
        const pageInfo = this.readPageInfo(threadId);
        const linkTitle = pageInfo.threadTitle;
        const pageTitle = linkTitle || this.readDocumentTitle(threadId);
        if (pageTitle && meta.title !== pageTitle) {
            meta = await this.service.update(threadId, stored => { stored.title = pageTitle; });
            if (!this.headerEl || this.currentThreadId !== threadId) return;
        }
        const resolvedName = meta.name || pageTitle || 'Untitled thread';
        if (!meta.name && !pageTitle) {
            this.scheduleTitleRefresh(threadId);
        }
        if (!this.isEditingName) {
            // The document's title can lag behind; only the chat's own link names it for good.
            if (!meta.name && linkTitle) {
                meta = await this.service.update(threadId, stored => { stored.name = stored.name || resolvedName; });
                if (!this.headerEl || this.currentThreadId !== threadId) return;
            }
            if (this.nameEl) this.nameEl.textContent = meta.name || resolvedName;
        }
        if (this.projectEl) {
            if (pageInfo.projectTitle) {
                this.projectEl.textContent = pageInfo.projectTitle;
                this.projectEl.style.display = 'inline';
            } else {
                this.projectEl.style.display = 'none';
                this.projectEl.textContent = '';
            }
        }
        if (this.tagsEl) {
            this.tagsEl.innerHTML = '';
            const tags = Array.isArray(meta.tags) ? meta.tags : [];
            if (!tags.length) {
                const span = document.createElement('span');
                span.className = 'ext-thread-meta-empty';
                span.textContent = 'No tags';
                this.tagsEl.appendChild(span);
            } else {
                tags.forEach(tag => {
                    const pill = document.createElement('span');
                    pill.className = 'ext-thread-meta-pill';
                    pill.textContent = tag;
                    this.tagsEl?.appendChild(pill);
                });
            }
        }
        if (this.noteEl) this.noteEl.textContent = meta.note || '';
        if (this.lengthEl) {
            const count = typeof meta.length === 'number' ? meta.length : 0;
            if (complete) this.lengthEl.textContent = `${count} prompt${count === 1 ? '' : 's'}`;
            else this.lengthEl.textContent = `${count}+ prompts`;
            this.lengthEl.title = complete ? '' : 'ChatGPT has not loaded the start of this chat. Scroll up to count all prompts.';
        }
        if (this.charsEl) {
            const chars = typeof meta.chars === 'number' ? meta.chars : null;
            if (chars != null) {
                const formatted = this.formatLength(chars);
                this.charsEl.textContent = formatted;
                this.charsEl.setAttribute('title', `${chars.toLocaleString()} characters`);
                this.charsEl.setAttribute('aria-label', `${chars.toLocaleString()} characters`);
            } else {
                this.charsEl.textContent = '';
                this.charsEl.removeAttribute('title');
                this.charsEl.removeAttribute('aria-label');
            }
        }
        if (this.titleMarkerEl) {
            const changed = !!meta.name && !!pageTitle && !this.titlesEquivalent(meta.name, pageTitle);
            this.titleMarkerEl.style.display = changed ? 'inline-flex' : 'none';
            this.titleMarkerEl.textContent = changed ? `Title changed (ChatGPT: ${pageTitle || '—'})` : '';
        }
        if (this.starButton) {
            const starred = !!meta.starred;
            this.starButton.setAttribute('aria-pressed', starred ? 'true' : 'false');
            const icon = this.starButton.querySelector<HTMLElement>('.ext-btn-icon');
            if (icon) icon.textContent = starred ? '★' : '☆';
        }
    }

    private bindEditors(threadId: string) {
        const nameButton = this.headerEl?.querySelector<HTMLButtonElement>('.ext-thread-meta-edit-name');
        if (nameButton) {
            nameButton.onclick = () => {
                if (!this.nameEl) return;
                this.nameEl.focus();
                document.execCommand?.('selectAll', false);
            };
        }
        if (this.nameEl) {
            this.nameEl.addEventListener('focus', () => {
                this.isEditingName = true;
                this.nameBeforeEdit = this.nameEl?.textContent || '';
            });
            this.nameEl.addEventListener('blur', () => this.saveName(threadId));
            this.nameEl.addEventListener('keydown', (evt) => {
                if (evt.key === 'Enter') {
                    evt.preventDefault();
                    this.nameEl?.blur(); // saves
                }
            });
        }
        if (this.starButton) {
            this.starButton.onclick = async () => {
                this.render(threadId, await this.service.update(threadId, meta => { meta.starred = !meta.starred; }));
            };
        }
        const editTags = this.headerEl?.querySelector<HTMLButtonElement>('.ext-thread-meta-edit-tags');
        if (editTags) {
            editTags.onclick = async () => {
                const meta = await this.service.read(threadId);
                const current = Array.isArray(meta.tags) ? meta.tags.join(', ') : '';
                this.editor.openTextEditor({
                    anchor: this.headerEl as HTMLElement,
                    value: current,
                    title: 'Thread tags',
                    placeholder: 'comma,separated,tags',
                    saveOnEnter: true,
                    onSave: async (val) => {
                        const tags = (val || '').split(',').map(t => t.trim()).filter(Boolean);
                        this.render(threadId, await this.service.update(threadId, stored => { stored.tags = tags; }));
                    },
                });
            };
        }
        const editNote = this.headerEl?.querySelector<HTMLButtonElement>('.ext-thread-meta-edit-note');
        if (editNote) {
            editNote.onclick = async () => {
                const meta = await this.service.read(threadId);
                const current = typeof meta.note === 'string' ? meta.note : '';
                this.editor.openTextEditor({
                    anchor: this.headerEl as HTMLElement,
                    value: current,
                    title: 'Thread note',
                    placeholder: 'Add details…',
                    saveOnCtrlEnter: true,
                    onSave: async (val) => {
                        const note = (val || '').trim() || undefined;
                        this.render(threadId, await this.service.update(threadId, stored => { stored.note = note; }));
                    },
                });
            };
        }
    }

    private async saveName(threadId: string) {
        if (!this.nameEl) return;
        const text = this.nameEl.textContent || '';
        this.isEditingName = false;
        if (text === this.nameBeforeEdit) return; // a look is not an edit
        const name = text.trim() || undefined;
        this.render(threadId, await this.service.update(threadId, meta => { meta.name = name; }));
    }

    private scheduleTitleRefresh(threadId: string) {
        if (this.titleRefreshTimer) {
            clearTimeout(this.titleRefreshTimer);
        }
        this.titleRefreshTimer = window.setTimeout(async () => {
            this.titleRefreshTimer = null;
            if (this.isEditingName || this.currentThreadId !== threadId) return;
            this.render(threadId, await this.service.read(threadId));
        }, 800);
    }

    /** The tab's title, for when the chat list has no links. Right after a change of chat it is still the old one. */
    private readDocumentTitle(threadId: string): string | null {
        const title = document.title.replace(/^ChatGPT\s*[-–|]\s*|\s*[-–|]\s*ChatGPT$/g, '').trim();
        if (!title || title === 'ChatGPT') return null;
        if (this.titleOwner.title === title && this.titleOwner.threadId !== threadId) return null;
        this.titleOwner = { title, threadId };
        return title;
    }

    private readPageInfo(threadId: string): { threadTitle: string | null; projectTitle: string | null } {
        const path = location.pathname || '';
        const inProject = path.includes('/g/');
        const projectIdMatch = path.match(/\/g\/([^/]+)/);
        const projectId = projectIdMatch ? projectIdMatch[1] : null;
        let threadTitle: string | null = null;
        let projectTitle: string | null = null;

        if (threadId) {
            const navMatch = document.querySelector<HTMLElement>(`nav a[href*="/c/${threadId}"]`);
            const navText = this.extractNavTitle(navMatch);
            if (navText) {
                if (inProject && navText.includes('•')) {
                    const parts = navText.split('•').map(p => p.trim()).filter(Boolean);
                    if (parts.length >= 2) {
                        projectTitle = parts[0];
                        threadTitle = parts.slice(1).join(' • ');
                    } else {
                        threadTitle = navText;
                    }
                } else {
                    threadTitle = navText;
                }
            }
        }

        if (inProject && !projectTitle) {
            const selector = projectId
                ? `nav a[href*="/g/${projectId}"]`
                : 'nav a[href*="/g/"]';
            const projectLink = document.querySelector<HTMLElement>(selector) ||
                document.querySelector<HTMLElement>('nav a[href*="/project"]');
            const text = this.extractNavTitle(projectLink);
            if (text) projectTitle = text;
        }

        return { threadTitle, projectTitle };
    }

    private titlesEquivalent(a: string, b: string): boolean {
        const norm = (s: string) => s.trim().replace(/\s+/g, ' ');
        const A = norm(a);
        const B = norm(b);
        if (A === B) return true;
        // Handle truncated nav titles ending with ellipsis.
        if (B.endsWith('…')) {
            const prefix = B.slice(0, -1);
            if (A.startsWith(prefix)) return true;
        }
        return false;
    }

    private extractNavTitle(node: HTMLElement | null): string | null {
        if (!node) return null;
        const clone = node.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('[data-ext]').forEach(el => el.remove());
        const text = clone.textContent?.trim() || '';
        return text || null;
    }

    private formatLength(length: number) {
        if (length >= 1000) {
            const value = length >= 10000 ? Math.round(length / 1000) : Math.round(length / 100) / 10;
            return `${value}k chars`;
        }
        return `${length} chars`;
    }
}

// Expose for tests
(globalThis as any).ThreadMetadataController = ThreadMetadataController;
