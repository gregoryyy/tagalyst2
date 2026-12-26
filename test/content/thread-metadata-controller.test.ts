import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ThreadMetadataController } from '../test-exports';

class StubService {
    meta: any = {};
    read = jest.fn(async () => ({ ...this.meta }));
    write = jest.fn(async (_id: string, meta: any) => {
        this.meta = { ...meta };
    });
    update = async (id: string, change: (meta: any) => void) => {
        const meta = await this.read();
        change(meta);
        await this.write(id, meta);
        return meta;
    };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

class StubEditor {
    openTextEditor = jest.fn();
}

describe('ThreadMetadataController', () => {
    let service: StubService;
    let editor: StubEditor;
    let controller: any;
    let parent: HTMLElement;
    let container: HTMLElement;

    beforeEach(() => {
        service = new StubService();
        editor = new StubEditor();
        controller = new ThreadMetadataController(service as any, editor as any);
        document.body.innerHTML = '<header><div id="slot"><button aria-label="Model selector"></button></div></header><main></main>';
        parent = document.getElementById('slot')!;
        container = document.querySelector('main')!;
    });

    it('renders metadata header with length and name', async () => {
        controller.ensure(container, 't1');
        await controller.render('t1', { name: 'Alpha', tags: ['x'], note: 'n', length: 3 });
        const header = parent.lastElementChild as HTMLElement;
        expect(header.id).toBe('ext-thread-meta');
        expect(header.querySelector('.ext-thread-meta-name')?.textContent).toBe('Alpha');
        expect(header.querySelector('.ext-thread-meta-length')?.textContent).toContain('3 prompt');
    });

    it('saves edited name on blur', async () => {
        controller.ensure(container, 't1');
        await controller.render('t1', { name: 'Old' });
        const nameEl = parent.querySelector('.ext-thread-meta-name') as HTMLElement;
        nameEl.textContent = ' New Name ';
        nameEl.dispatchEvent(new Event('blur'));
        await flush();
        expect(service.write).toHaveBeenCalledWith('t1', expect.objectContaining({ name: 'New Name' }));
    });

    it('invokes tag editor and saves tags', async () => {
        service.meta = { tags: ['old'] };
        controller.ensure(container, 't1');
        await controller.render('t1', service.meta);
        const button = parent.querySelector('.ext-thread-meta-edit-tags') as HTMLButtonElement;
        button.click();
        await flush();
        expect(editor.openTextEditor).toHaveBeenCalled();
        const options = editor.openTextEditor.mock.calls[0][0] as any;
        await options.onSave('foo, bar');
        expect(service.write).toHaveBeenCalledWith('t1', expect.objectContaining({ tags: ['foo', 'bar'] }));
    });

    it('toggles star', async () => {
        controller.ensure(container, 't1');
        await controller.render('t1', {});
        const btn = parent.querySelector('.ext-thread-meta-star') as HTMLButtonElement;
        btn.click();
        await flush();
        expect(service.write).toHaveBeenCalledWith('t1', expect.objectContaining({ starred: true }));
    });

    it('debounces late header mounts by retrying ensure', async () => {
        controller.ensure(container, 't1');
        await controller.render('t1', {});
        const header = parent.querySelector('#ext-thread-meta') as HTMLElement;
        expect(header).toBeTruthy();
        // Simulate removal and re-ensure
        header?.remove();
        const again = controller.ensure(container, 't1');
        await controller.render('t1', {});
        expect(again).toBeTruthy();
    });

    it('does not mount in an answer that has a heading', () => {
        document.body.innerHTML = '<main><div data-message-author-role="assistant"><h1>Heading</h1></div></main>';
        const header = controller.ensure(document.querySelector('main'), 't1');
        expect(header.isConnected).toBe(true);
        expect(document.querySelector('main #ext-thread-meta')).toBeNull();
    });

    it('moves into the page header once that exists', () => {
        document.body.innerHTML = '<main></main>';
        container = document.querySelector('main')!;
        const header = controller.ensure(container, 't1');
        expect(header.classList.contains('ext-thread-meta--floating')).toBe(true);
        document.body.insertAdjacentHTML('afterbegin', '<header><button data-testid="model-switcher-dropdown-button"></button></header>');
        controller.place(container);
        expect(document.querySelector('header #ext-thread-meta')).toBe(header);
        expect(header.classList.contains('ext-thread-meta--floating')).toBe(false);
    });
});
