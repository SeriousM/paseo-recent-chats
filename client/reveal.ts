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
