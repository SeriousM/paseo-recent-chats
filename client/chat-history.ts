// Back and forward through the chats that were open on screen, most recently used last, like Firefox's
// Ctrl+Tab: each chat once, and nothing is ever dropped for opening a chat. Going back or forward walks the
// list without changing it (Ctrl held); opening a chat any other way first moves the chat landed on to the
// end (Ctrl let go), then the opened one. Kept on the device by history-store.tsx, and shared with your other
// devices through every host (store.ts merges the copies by when each chat took its place). Shared on globalThis: opening a chat of another host hands the sidebar
// to that host's copy of the plugin, which must see the same history. Like peers.ts, the shape is a contract
// between plugin versions: change it together with the key.
import { useSyncExternalStore } from "react";

const HISTORY_KEY = "__paseoRecentChats.history.v3";
/** Older visits are dropped beyond this many. */
const MAX_ENTRIES = 50;
/** How long a back or forward step waits for its chat to open before visits count again. */
const ARRIVE_MS = 4000;

export interface ChatHistory {
  /** Chat keys, least recently used first; each once. */
  entries: readonly string[];
  /** Position of the chat on screen in `entries`; -1 while empty. */
  index: number;
  /**
   * Set by a back or forward step until its chat is open (or `until`, epoch ms, has passed). On the way
   * the app shows other chats for a moment (the one being left, a tab behind it); those are not visits.
   */
  arriving: { key: string; until: number } | null;
  /** Per entry, when it took its place (epoch ms): copies from other devices are merged in this order. */
  stamps: Readonly<Record<string, number>>;
}

/** A history entry as the hosts keep it. */
// A type, not an interface: it is written to the hosts as JSON.
export type StampedEntry = { key: string; at: number };

export const EMPTY_HISTORY: ChatHistory = { entries: [], index: -1, arriving: null, stamps: {} };

/** `stamps` with only the entries' own, and `moved` set to `at`. */
function restamp(stamps: Readonly<Record<string, number>>, entries: readonly string[], moved: readonly string[], at: number) {
  const next: Record<string, number> = {};
  for (const entry of entries) next[entry] = moved.includes(entry) ? at : (stamps[entry] ?? 0);
  return next;
}

/**
 * `key` became the open chat at `now`. While a back or forward step is arriving, only its own chat counts
 * (and ends the arrival). The chat at the current position changes nothing. Another one becomes the most
 * recent; the chat a walk through the history ended on becomes the one before it (nothing is dropped).
 */
export function visit(history: ChatHistory, key: string, now: number): ChatHistory {
  if (history.arriving && now < history.arriving.until) {
    return key === history.arriving.key ? { ...history, arriving: null } : history;
  }
  if (history.entries[history.index] === key) return history.arriving ? { ...history, arriving: null } : history;
  // A walk that arrived ended on this chat: it was used, so it moves up next to the new one. A step that never
  // arrived leaves the order alone.
  const landed = !history.arriving && history.index >= 0 ? history.entries[history.index] : undefined;
  const rest = history.entries.filter((entry) => entry !== key && entry !== landed);
  const moved = landed !== undefined ? [landed, key] : [key];
  const entries = [...rest, ...moved].slice(-MAX_ENTRIES);
  return { entries, index: entries.length - 1, arriving: null, stamps: restamp(history.stamps, entries, moved, now) };
}

/**
 * `key` was used (you sent a message in it): it becomes the most recent and the walk ends there, like letting
 * go of Ctrl. Nothing changes when it is not the chat at the current position.
 */
export function use(history: ChatHistory, key: string, now: number): ChatHistory {
  if (history.entries[history.index] !== key || history.index === history.entries.length - 1) return history;
  const entries = [...history.entries.filter((entry) => entry !== key), key];
  return { entries, index: entries.length - 1, arriving: null, stamps: restamp(history.stamps, entries, [key], now) };
}

/**
 * `keys` were used without opening them (a message sent to a whole group): they become the most recent, in
 * this order, as if each was written in by hand. The chat on screen stays the current position.
 */
export function useAll(history: ChatHistory, keys: readonly string[], now: number): ChatHistory {
  if (keys.length === 0) return history;
  const entries = [...history.entries.filter((entry) => !keys.includes(entry)), ...keys].slice(-MAX_ENTRIES);
  const current = history.entries[history.index];
  const index = current === undefined ? entries.length - 1 : entries.indexOf(current);
  return { ...history, entries, index: index < 0 ? entries.length - 1 : index, stamps: restamp(history.stamps, entries, keys, now) };
}

/**
 * The history after going `by` steps (-1 back, 1 forward) at `now`, with the chat to open; null at either end.
 * Chats that are `gone` (archived, closed) are passed over and dropped from the history. `away`: no chat or
 * terminal is on screen (a plugin panel, settings), so back returns to the chat at the current position.
 */
export function step(
  history: ChatHistory,
  by: -1 | 1,
  now: number,
  gone: (key: string) => boolean = () => false,
  away = false,
): { history: ChatHistory; key: string } | null {
  const kept: string[] = [];
  let index = -1;
  history.entries.forEach((entry, at) => {
    if (at === history.index) index = kept.length;
    // The chat on screen stays even when gone, so the step is counted from it.
    if (at === history.index || !gone(entry)) kept.push(entry);
  });
  // Consecutive repeats left after dropping are folded, keeping the position on the current entry.
  const entries: string[] = [];
  let current = -1;
  kept.forEach((entry, at) => {
    if (entries[entries.length - 1] !== entry) entries.push(entry);
    if (at === index) current = entries.length - 1;
  });
  const target = away && by < 0 && current >= 0 && !gone(entries[current]!) ? current : current + by;
  const key = entries[target];
  if (key === undefined) return null;
  return { history: { entries, index: target, arriving: { key, until: now + ARRIVE_MS }, stamps: restamp(history.stamps, entries, [], 0) }, key };
}

/**
 * The history after jumping straight to `key` (a press in the Recent tab) at `now`, like several back or
 * forward steps at once: the order stays until the chat is used. Null when `key` is not in the history.
 */
export function jump(history: ChatHistory, key: string, now: number): ChatHistory | null {
  const index = history.entries.lastIndexOf(key);
  return index < 0 ? null : { ...history, index, arriving: { key, until: now + ARRIVE_MS } };
}

/** The history as the hosts keep it, least recently used first. */
export const stampedEntries = (history: ChatHistory): StampedEntry[] =>
  history.entries.map((key) => ({ key, at: history.stamps[key] ?? 0 }));

/**
 * `history` with another device's copy merged in: each chat at its latest place (the newest stamp wins),
 * ordered by stamp. The chat on screen stays the current position, so back and forward go on from it.
 */
export function merge(history: ChatHistory, other: readonly StampedEntry[]): ChatHistory {
  const stamps: Record<string, number> = { ...history.stamps };
  const keys = [...history.entries];
  let changed = false;
  for (const { key, at } of other) {
    const seen = stamps[key];
    if (seen === undefined) keys.push(key);
    if (seen === undefined || at > seen) {
      stamps[key] = at;
      changed = true;
    }
  }
  if (!changed) return history;
  // Stable: equal stamps keep this device's order.
  const entries = keys.sort((a, b) => stamps[a]! - stamps[b]!).slice(-MAX_ENTRIES);
  const current = history.entries[history.index];
  const index = current === undefined ? -1 : entries.indexOf(current);
  return { ...history, entries, index: index < 0 ? entries.length - 1 : index, stamps: restamp(stamps, entries, [], 0) };
}

interface Shared {
  history: ChatHistory;
  listeners: Set<() => void>;
}

function shared(scope: object = globalThis): Shared {
  const holder = scope as Record<string, Shared | undefined>;
  return (holder[HISTORY_KEY] ??= { history: EMPTY_HISTORY, listeners: new Set() });
}

function set(next: ChatHistory): void {
  const state = shared();
  if (next === state.history) return;
  state.history = next;
  for (const listener of [...state.listeners]) {
    try {
      listener();
    } catch {
      // Another copy's failing listener must not keep the rest from updating.
    }
  }
}

/** The history now (for saving it on the device). */
export const currentHistory = (): ChatHistory => shared().history;

/**
 * Puts back a saved history after an app start; ignored once this session has visits of its own (or a copy
 * from the hosts). `savedStamps` go with `saved` (none before they were kept).
 */
export function restoreHistory(saved: readonly string[], savedIndex: number, savedStamps: readonly number[] = []): void {
  const stampOf = new Map(saved.map((entry, at) => [entry, savedStamps[at] ?? at]));
  let entries = saved;
  let index = savedIndex;
  if (shared().history.entries.length > 0 || entries.length === 0) return;
  // Histories saved before each chat was kept once may hold repeats: the latest visit of each stays.
  const unique = entries.filter((entry, at) => entries.lastIndexOf(entry) === at);
  const dropped = entries.slice(0, Math.max(index, 0) + 1).filter((entry, at) => entries.lastIndexOf(entry) !== at).length;
  index -= dropped;
  entries = unique;
  const kept = entries.slice(-MAX_ENTRIES);
  set({
    entries: kept,
    index: Math.min(Math.max(index - (entries.length - kept.length), 0), kept.length - 1),
    arriving: null,
    stamps: Object.fromEntries(kept.map((entry) => [entry, stampOf.get(entry) ?? 0])),
  });
}

/** Calls `listener` after each change of the history. Returns the unsubscribe. */
export function subscribeHistory(listener: () => void): () => void {
  const state = shared();
  state.listeners.add(listener);
  return () => void state.listeners.delete(listener);
}

/** Records that you sent a message in `key` (see `use`). */
export const recordChatUsed = (key: string): void => set(use(shared().history, key, Date.now()));

/** Records that you sent a message to each of `keys` from the list (see `useAll`). */
export const recordChatsUsed = (keys: readonly string[]): void => set(useAll(shared().history, keys, Date.now()));

/** Merges another device's copy from the hosts (see `merge`). */
export const mergeIntoHistory = (other: readonly StampedEntry[]): void => set(merge(shared().history, other));

/** Records `key` as the chat now open on screen. */
export const recordOpenChat = (key: string): void => set(visit(shared().history, key, Date.now()));

/** Moves back or forward and returns the chat key to open, or null when there is none. */
export function moveInHistory(by: -1 | 1, gone?: (key: string) => boolean, away = false): string | null {
  const next = step(shared().history, by, Date.now(), gone, away);
  if (!next) return null;
  set(next.history);
  return next.key;
}

/** Moves to `key` without reordering (see `jump`); false when it is not in the history. */
export function jumpInHistory(key: string): boolean {
  const next = jump(shared().history, key, Date.now());
  if (next) set(next);
  return next !== null;
}

export function useChatHistory(): ChatHistory {
  return useSyncExternalStore(
    (listener) => {
      const state = shared();
      state.listeners.add(listener);
      return () => void state.listeners.delete(listener);
    },
    () => shared().history,
  );
}
