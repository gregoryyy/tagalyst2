import { KeyboardController } from '../test-exports';

describe('KeyboardController', () => {
    const container = document.createElement('main');
    let deps: any;
    let controller: any;

    const press = (init: KeyboardEventInit, target: Element = document.body) => {
        const evt = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...init });
        target.dispatchEvent(evt);
        return evt.defaultPrevented;
    };

    beforeEach(async () => {
        document.body.replaceChildren(container);
        deps = {
            threadActions: { toggleAll: jest.fn(), collapseByFocus: jest.fn(), collapse: jest.fn() },
            exportController: { copyThread: jest.fn() },
            threadDom: { getNavigationNodes: () => [] },
            focusController: { getMatches: () => [] },
        };
        controller = new KeyboardController(deps);
        controller.attach(container);
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    afterEach(() => controller.detach());

    it('leaves browser shortcuts alone', () => {
        expect(press({ key: 'c', metaKey: true })).toBe(false);
        expect(press({ key: 's', metaKey: true })).toBe(false);
        expect(press({ key: 'c', ctrlKey: true })).toBe(false);
        expect(press({ key: 'ArrowLeft', altKey: true })).toBe(false);
        expect(deps.exportController.copyThread).not.toHaveBeenCalled();
    });

    it('runs shortcuts with exactly their modifiers, also when Alt composes a character', () => {
        expect(press({ key: 'c', ctrlKey: true, altKey: true })).toBe(true);
        expect(deps.exportController.copyThread).toHaveBeenLastCalledWith(container, true);
        press({ key: '\u00e7', code: 'KeyC', ctrlKey: true, altKey: true, metaKey: true });
        expect(deps.exportController.copyThread).toHaveBeenLastCalledWith(container, false);
        press({ key: 'ArrowLeft', ctrlKey: true, altKey: true, metaKey: true });
        expect(deps.threadActions.toggleAll).toHaveBeenCalledWith(container, false);
    });

    it('ignores typing, also inside a shadow root, and menus', () => {
        const host = document.createElement('div');
        const input = document.createElement('input');
        host.attachShadow({ mode: 'open' }).append(input);
        const menu = document.createElement('div');
        menu.setAttribute('role', 'menu');
        document.body.append(host, menu);
        expect(press({ key: 'ArrowDown' }, input)).toBe(false);
        expect(press({ key: 'ArrowDown' }, menu)).toBe(false);
        expect(press({ key: 'ArrowDown' })).toBe(true);
    });
});
