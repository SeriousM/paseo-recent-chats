// Pure read/unread transitions on the overlay. Persistence lives in the store.
import type { Overlay, OverlayEntry } from "./triage";

const PRUNE_AFTER_MS = 30 * 86_400_000;

/** Opening a chat or pressing the check button: dismisses native attention and a Later mark. */
export function markRead(overlay: Overlay, keys: readonly string[], now: number): Overlay {
  const next = { ...overlay };
  for (const key of keys) next[key] = { ...next[key], dismissedAt: now };
  return next;
}

/** Later: unread again until the chat is next opened or dismissed. */
export function markUnread(overlay: Overlay, key: string, now: number): Overlay {
  return { ...overlay, [key]: { ...overlay[key], unreadAt: now } };
}

/** Marked Later, or its reminder is due, and not opened or marked read since. */
export function isLater(overlay: Overlay, key: string, now = Date.now()): boolean {
  const entry = overlay[key];
  const read = entry?.dismissedAt ?? 0;
  if (entry?.unreadAt !== undefined && entry.unreadAt > read) return true;
  return entry?.remindAt !== undefined && entry.remindAt <= now && entry.remindAt > read;
}

/** Remind me: read now, unread again at `at`. Replaces an earlier reminder. */
export function remindLater(overlay: Overlay, key: string, at: number, now: number): Overlay {
  return { ...overlay, [key]: { ...overlay[key], dismissedAt: now, remindAt: at } };
}

/** Hide or show a chat again. */
export function setHidden(overlay: Overlay, key: string, hidden: boolean, now: number): Overlay {
  const entry = overlay[key];
  if (hidden) return entry?.hiddenAt !== undefined ? overlay : { ...overlay, [key]: { ...entry, hiddenAt: now } };
  if (entry?.hiddenAt === undefined) return overlay;
  const { hiddenAt: _hiddenAt, ...rest } = entry;
  const next = { ...overlay };
  if (Object.keys(rest).length === 0) delete next[key];
  else next[key] = rest;
  return next;
}

/** Drops a chat's reminder. An entry left with no information is removed. */
export function cancelReminder(overlay: Overlay, key: string): Overlay {
  const entry = overlay[key];
  if (entry?.remindAt === undefined) return overlay;
  const { remindAt: _remindAt, ...rest } = entry;
  const next = { ...overlay };
  if (Object.keys(rest).length === 0) delete next[key];
  else next[key] = rest;
  return next;
}

/**
 * Keeps a chat unread at `at` (its place in Needs you) while it is only being looked at: Paseo clears its own
 * attention flag as soon as the chat is on screen, which would otherwise take it out of Needs you.
 */
export function keepUnread(overlay: Overlay, key: string, at: number): Overlay {
  if ((overlay[key]?.unreadAt ?? -1) >= at) return overlay;
  return { ...overlay, [key]: { ...overlay[key], unreadAt: at } };
}

/** Pin a chat: it is listed in the Pinned section until unpinned. Pinning an already pinned chat keeps its place. */
export function pinChat(overlay: Overlay, key: string, now: number): Overlay {
  if (overlay[key]?.pinnedAt !== undefined) return overlay;
  return { ...overlay, [key]: { ...overlay[key], pinnedAt: now } };
}

/** Unpin a chat. An entry left with no information is removed. */
export function unpinChat(overlay: Overlay, key: string): Overlay {
  const entry = overlay[key];
  if (entry?.pinnedAt === undefined) return overlay;
  const { pinnedAt: _pinnedAt, ...rest } = entry;
  const next = { ...overlay };
  if (Object.keys(rest).length === 0) delete next[key];
  else next[key] = rest;
  return next;
}

/**
 * Drop entries for chats that no longer exist and entries untouched for a month (pins excepted).
 * `live` null means the chat list is not loaded yet: keep everything.
 */
export function pruneOverlay(overlay: Overlay, live: ReadonlySet<string> | null, now: number): Overlay {
  if (!live) return overlay;
  const next: Record<string, Overlay[string]> = {};
  for (const [key, entry] of Object.entries(overlay)) {
    const touched = Math.max(entry.unreadAt ?? 0, entry.dismissedAt ?? 0, entry.remindAt ?? 0);
    // A pin never ages out; it goes when the chat does or when it is unpinned.
    const keep = entry.pinnedAt !== undefined || entry.hiddenAt !== undefined || now - touched < PRUNE_AFTER_MS;
    if (live.has(key) && keep) next[key] = entry;
  }
  return Object.keys(next).length === Object.keys(overlay).length ? overlay : next;
}

/**
 * One view of the copies kept on several hosts. A chat whose marks sit on more than one host (left behind
 * while its own host was unreachable, or from before marks moved to the chat's host) takes the latest
 * read and Later time, and its earliest pin so it keeps its place in the Pinned section.
 */
export function mergeOverlays(copies: readonly Overlay[]): Overlay {
  if (copies.length === 1) return copies[0] ?? {};
  const merged: Record<string, OverlayEntry> = {};
  for (const copy of copies) {
    for (const [key, entry] of Object.entries(copy)) {
      const seen = merged[key];
      if (!seen) {
        merged[key] = entry;
        continue;
      }
      const next: OverlayEntry = {};
      const unreadAt = Math.max(seen.unreadAt ?? -1, entry.unreadAt ?? -1);
      const dismissedAt = Math.max(seen.dismissedAt ?? -1, entry.dismissedAt ?? -1);
      const pinnedAt = Math.min(seen.pinnedAt ?? Infinity, entry.pinnedAt ?? Infinity);
      const remindAt = Math.max(seen.remindAt ?? -1, entry.remindAt ?? -1);
      if (remindAt >= 0) next.remindAt = remindAt;
      const hiddenAt = Math.min(seen.hiddenAt ?? Infinity, entry.hiddenAt ?? Infinity);
      if (hiddenAt !== Infinity) next.hiddenAt = hiddenAt;
      if (unreadAt >= 0) next.unreadAt = unreadAt;
      if (dismissedAt >= 0) next.dismissedAt = dismissedAt;
      if (pinnedAt !== Infinity) next.pinnedAt = pinnedAt;
      merged[key] = next;
    }
  }
  return merged;
}
