/// <reference path="./documents.ts" />

/** What happened in one chat on one day. */
type HistoryEntry = {
    chatKey: string;
    chat: ChatRecord;
    at: number;
    /** False: it is only known to have been there by then. */
    exact: boolean;
    prompts: number;
    answers: number;
    marks: number;
    /** The last thing that happened, to be shown and opened. */
    last: LibraryDoc | null;
    /** The site's list has shown that the chat went on, but it was not read again yet. */
    unread?: boolean;
};
type HistoryDay = { start: number; entries: HistoryEntry[] };
type LibraryPast = { days: HistoryDay[]; undated: LibraryDoc[] };
type HistoryEvent = { doc: LibraryDoc; at: number; exact: boolean; kind: 'message' | 'mark' | 'unread' };

/**
 * What the user did, day by day, across all sites and projects. Sites don't say when a message was
 * written. So a time is only taken for what was seen to come about, what a history file dates, and
 * what was new when a known chat was read again. The rest has no date, rather than that of its indexing.
 */
namespace LibraryHistory {
    /** The first look at a chat takes several steps, in ms. */
    const FIRST_LOOK = 60000;

    /** When each message of a chat was written, or by when; without those of which neither is known. */
    export function timesOf(texts: TextRecord[]): Map<string, { at: number; exact: boolean }> {
        const times = new Map<string, { at: number; exact: boolean }>();
        const others = texts.filter(({ key, writtenAt }) => {
            if (writtenAt) times.set(key, { at: writtenAt, exact: true });
            return !writtenAt;
        });
        const firstLook = others.reduce((first, { savedAt }) => Math.min(first, savedAt), Infinity) + FIRST_LOOK;
        const old = others.filter(({ savedAt }) => savedAt <= firstLook);
        // Older messages come in late, too, when the user scrolls up. New ones are after all that was there.
        const end = old.reduce((last, { ordinal }) => Math.max(last, ordinal ?? Infinity), -1);
        others.forEach(({ key, savedAt, ordinal }) => {
            if (savedAt > firstLook && ordinal !== undefined && ordinal > end) times.set(key, { at: savedAt, exact: false });
        });
        return times;
    }

    const dayOf = (time: number) => new Date(time).setHours(0, 0, 0, 0);

    /** `orders`: by site, ids of its chats in the order of its list. */
    export function build(docs: LibraryDoc[], orders: Record<string, string[]>): LibraryPast {
        const byChat = new Map<string, LibraryDoc[]>();
        docs.forEach(doc => {
            if (!byChat.has(doc.chatKey)) byChat.set(doc.chatKey, []);
            byChat.get(doc.chatKey)!.push(doc);
        });
        const days = new Map<number, HistoryEntry[]>();
        const undated: LibraryDoc[] = [];
        byChat.forEach((ofChat, chatKey) => {
            const whole = ofChat.find(({ kind }) => kind === 'chat')!;
            const { chat } = whole;
            const events: HistoryEvent[] = [];
            const times = timesOf(ofChat.flatMap(({ text }) => (text ? [text] : [])));
            ofChat.forEach(doc => {
                const time = doc.text && times.get(doc.text.key);
                if (time) events.push({ doc, ...time, kind: 'message' });
                if (doc.mark?.updatedAt) events.push({ doc, at: doc.mark.updatedAt, exact: true, kind: 'mark' });
            });
            // Up to 0.8.18 opening a chat for the first time counted as a change, too.
            const isChanged = !Records.isEmpty(chat) || (chat.name && chat.name !== chat.title);
            if (chat.updatedAt && isChanged) events.push({ doc: whole, at: chat.updatedAt, exact: true, kind: 'mark' });
            if (chat.changedAt && !Records.isWhole(chat)) events.push({ doc: whole, at: chat.changedAt, exact: false, kind: 'unread' });
            if (!events.some(({ kind }) => kind !== 'mark')) undated.push(whole);
            const place = ({ doc }: HistoryEvent) => doc.text?.ordinal ?? -1;
            events.sort((a, b) => a.at - b.at || place(a) - place(b));
            const ofDay = new Map<number, HistoryEvent[]>();
            events.forEach(event => {
                const day = dayOf(event.at);
                if (!ofDay.has(day)) ofDay.set(day, []);
                ofDay.get(day)!.push(event);
            });
            ofDay.forEach((some, day) => {
                const last = some[some.length - 1];
                const count = (role: string) => some.filter(({ kind, doc }) => kind === 'message' && doc.text!.role === role).length;
                if (!days.has(day)) days.set(day, []);
                days.get(day)!.push({
                    chatKey, chat, at: last.at, exact: last.exact, prompts: count('user'), answers: count('assistant'),
                    marks: some.filter(({ kind }) => kind === 'mark').length,
                    last: last.doc.kind === 'message' ? last.doc : null,
                    ...(last.kind === 'unread' ? { unread: true } : {}),
                });
            });
        });
        const places = new Map(Object.entries(orders).flatMap(([site, ids]) => ids.map((id, i): [string, number] => [Records.keyOf({ site, chatId: id }), i])));
        const place = ({ chatKey }: LibraryDoc) => places.get(chatKey) ?? Infinity;
        return {
            days: Array.from(days, ([start, entries]) => ({ start, entries: entries.sort((a, b) => b.at - a.at) })).sort((a, b) => b.start - a.start),
            undated: undated.sort((a, b) => (a.chat.site < b.chat.site ? -1 : a.chat.site > b.chat.site ? 1 : 0)
                || (place(a) === place(b) ? 0 : place(a) - place(b)) || (LibraryDocs.titleOf(a.chat) < LibraryDocs.titleOf(b.chat) ? -1 : 1)),
        };
    }

    /** The prompt that led to a message, which says more about what was going on than an answer. */
    export function promptOf(doc: LibraryDoc, byKey: (key: string) => LibraryDoc | undefined): LibraryDoc {
        let at: LibraryDoc | undefined = doc;
        for (let i = 0; at && i < 20; i++) {
            if (at.text?.role === 'user') return at;
            at = at.text?.prev ? byKey(at.text.prev) : undefined;
        }
        return doc;
    }
}

(globalThis as any).LibraryHistory = LibraryHistory;
