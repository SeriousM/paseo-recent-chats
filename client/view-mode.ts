// How the sidebar list looks on this device: chats as Triage tabs or grouped by project, and the Triage tab
// open last. Kept on this device (browser or desktop profile), not synced: a phone and a desktop choose
// separately. Phones keep it in memory. Shared on globalThis so every host's copy of the plugin in this
// app shows the same.
import { useSyncExternalStore } from "react";
import { readDeviceValue, writeDeviceValue } from "./web";

// The global key changes with the shape: after an update, the app may still hold the previous shape under the old key.
const KEY = "__paseoRecentChats.viewMode.v5";
const STORAGE_KEY = "paseo-recent-chats:view-mode:v2";

/** The Triage tabs: every section in one scroll, the chats you had open (most recent first), or one section. */
export const TABS = ["all", "recent", "unread", "running", "inactive"] as const;
export type Tab = (typeof TABS)[number];

export interface ViewMode {
  /** Triage, or the chats grouped by project. */
  view: "triage" | "projects";
  /** The Triage tab shown, kept from the last time. */
  tab: Tab;
  /** Every view lists only the pinned chats. */
  pinnedOnly: boolean;
  /** Every view lists only this group's chats (see chat-groups.ts); null: All chats. */
  group: string | null;
}

const DEFAULTS: ViewMode = { view: "triage", tab: "all", pinnedOnly: false, group: null };

interface Shared {
  value: ViewMode;
  listeners: Set<() => void>;
}

function load(): ViewMode {
  try {
    const raw = readDeviceValue(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== "object" || stored === null) return DEFAULTS;
    const { view, tab, pinnedOnly, group } = stored as Record<string, unknown>;
    return {
      view: view === "projects" ? "projects" : "triage",
      tab: TABS.find((candidate) => candidate === tab) ?? DEFAULTS.tab,
      pinnedOnly: pinnedOnly === true,
      group: typeof group === "string" ? group : null,
    };
  } catch {
    return DEFAULTS;
  }
}

function shared(scope: object = globalThis): Shared {
  const holder = scope as Record<string, Shared | undefined>;
  return (holder[KEY] ??= { value: load(), listeners: new Set() });
}

export function updateViewMode(patch: Partial<ViewMode>): void {
  const state = shared();
  state.value = { ...state.value, ...patch };
  writeDeviceValue(STORAGE_KEY, JSON.stringify(state.value));
  for (const listener of [...state.listeners]) {
    try {
      listener();
    } catch {
      // Another copy's failing listener must not keep the rest from updating.
    }
  }
}

export const currentViewMode = (): ViewMode => shared().value;

export function useViewMode(): ViewMode {
  return useSyncExternalStore((listener) => {
    const state = shared();
    state.listeners.add(listener);
    return () => void state.listeners.delete(listener);
  }, currentViewMode);
}
