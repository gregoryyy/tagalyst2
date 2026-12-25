import { ThreadDom, Utils } from '../test-exports';

const U = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';

describe('message detection', () => {
    it('reads the structure keyed by search units', () => {
        document.body.innerHTML = `<main>
            <div data-chatgpt-search-unit-key="t1:user" data-chatgpt-search-message-ids="${U}"><p id="q">Q</p></div>
            <div data-chatgpt-search-unit-key="t1:assistant"><div data-chatgpt-selection-message-id="${A}">A</div></div>
            <div data-chatgpt-search-unit-key="t1:reasoning">hidden steps</div>
        </main>`;
        const messages = Utils.findMessages(document);
        expect(messages.map((el: Element) => Utils.getMessageRole(el))).toEqual(['user', 'assistant']);
        expect(messages.map((el: Element) => Utils.getMessageId(el))).toEqual([U, A]);
        expect(Utils.closestMessage(document.getElementById('q')!.firstChild)).toBe(messages[0]);
        expect(ThreadDom.defaultGetPairs(document.body)[0]).toMatchObject({ queryId: U, responseId: A });
    });

    it('counts a message once where both kinds of marks are present', () => {
        document.body.innerHTML = `<div data-chatgpt-search-unit-key="t1:user">
            <div data-message-author-role="user" data-message-id="${U}">Q</div></div>`;
        expect(Utils.findMessages(document).map((el: Element) => Utils.getMessageId(el))).toEqual([U]);
    });

    it('does not use position-based unit keys as ids', () => {
        document.body.innerHTML = '<div data-chatgpt-search-unit-key="fallback-turn-3:user">Q</div>';
        expect(Utils.getMessageId(document.body.firstElementChild)).toBeNull();
    });
});
