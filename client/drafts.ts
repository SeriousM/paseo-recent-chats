// Chats with text typed in their composer that is not sent yet. Paseo hands each host's copy of the plugin
// the composers of its own host's chats only (`client.composers`), so every copy reads its host's chats and
// publishes them here, on globalThis, where the list (drawn by whichever copy) reads all of them. Like
// peers.ts, the shape is a contract between plugin versions: change it together with the key.
import { useSyncExternalStore } from "react";

const KEY = "__paseoRecentChats.drafts.v1";

interface Shared {
  /** hostId -> keys of that host's chats with a draft. */
  byHost: Map<string, ReadonlySet<string>>;
  listeners: Set<() => void>;
}

function shared(scope: object = globalThis): Shared {
  const holder = scope as Record<string, Shared | undefined>;
  return (holder[KEY] ??= { byHost: new Map(), listeners: new Set() });
}

/** Replaces the chats with a draft of one host. */
export function publishDrafts(hostId: string, keys: ReadonlySet<string>): void {
  const state = shared();
  const before = state.byHost.get(hostId);
  if (before && before.size === keys.size && [...keys].every((key) => before.has(key))) return;
  state.byHost.set(hostId, keys);
  for (const listener of [...state.listeners]) {
    try {
      listener();
    } catch {
      // Another copy's failing listener must not keep the rest from updating.
    }
  }
}

export const hasDraft = (key: string): boolean => {
  const host = key.slice(0, key.indexOf(":"));
  return shared().byHost.get(host)?.has(key) ?? false;
};

const SHOWN_KEY = "__paseoRecentChats.listsShown.v1";
const shownCount = (): { count: number } =>
  ((globalThis as Record<string, unknown>)[SHOWN_KEY] ??= { count: 0 }) as { count: number };

/** Counts a mounted list (any host's copy) until the returned cleanup; drafts are read only while one is. */
export function markListShown(): () => void {
  shownCount().count += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    shownCount().count -= 1;
  };
}

export const listShown = (): boolean => shownCount().count > 0;

const draftCount = (): number => [...shared().byHost.values()].reduce((sum, keys) => sum + keys.size, 0);

/** How many chats, on every host, have unsent text in their composer. */
export function useDraftCount(): number {
  return useSyncExternalStore((listener) => {
    const state = shared();
    state.listeners.add(listener);
    return () => void state.listeners.delete(listener);
  }, draftCount);
}

/** True while the chat has unsent text in its composer. */
export function useHasDraft(key: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const state = shared();
      state.listeners.add(listener);
      return () => void state.listeners.delete(listener);
    },
    () => hasDraft(key),
  );
}
