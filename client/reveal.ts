// Alt+J: show the chat on screen in the list. Every list unfolds what hides it and its row scrolls into view.
// Shared on globalThis, since the key may be taken by another host's copy of the plugin than the one drawing
// the list. Like peers.ts, the shape is a contract between plugin versions: change it together with the key.
import { useSyncExternalStore } from "react";

const KEY = "__paseoRecentChats.reveal.v1";

interface Shared {
  request: { key: string; id: number } | null;
  listeners: Set<() => void>;
}

function shared(scope: object = globalThis): Shared {
  const holder = scope as Record<string, Shared | undefined>;
  return (holder[KEY] ??= { request: null, listeners: new Set() });
}

export function requestReveal(key: string): void {
  const state = shared();
  state.request = { key, id: (state.request?.id ?? 0) + 1 };
  for (const listener of [...state.listeners]) {
    try {
      listener();
    } catch {
      // Another copy's failing listener must not keep the rest from updating.
    }
  }
}

export function useRevealRequest(): { key: string; id: number } | null {
  return useSyncExternalStore(
    (listener) => {
      const state = shared();
      state.listeners.add(listener);
      return () => void state.listeners.delete(listener);
    },
    () => shared().request,
  );
}

// Alt+S: open the list's search and put the cursor in it. A counter on globalThis, for the same reason.
const SEARCH_KEY = "__paseoRecentChats.searchRequest.v1";

interface SharedSearch {
  count: number;
  listeners: Set<() => void>;
}

function search(scope: object = globalThis): SharedSearch {
  const holder = scope as Record<string, SharedSearch | undefined>;
  return (holder[SEARCH_KEY] ??= { count: 0, listeners: new Set() });
}

export function requestSearch(): void {
  const state = search();
  state.count += 1;
  for (const listener of [...state.listeners]) {
    try {
      listener();
    } catch {
      // Another copy's failing listener must not keep the rest from updating.
    }
  }
}

/** Grows by one with each request; 0 before the first. */
export function useSearchRequest(): number {
  return useSyncExternalStore(
    (listener) => {
      const state = search();
      state.listeners.add(listener);
      return () => void state.listeners.delete(listener);
    },
    () => search().count,
  );
}
