// Your own groups of chats: a chat can be in several. Kept in the synced settings (every host and device).
import type { Prefs } from "../shared/settings";
import type { TriageRow } from "./triage";

export type ChatGroup = Prefs["chatGroups"][number];

/** A new group named `name`, holding `chat` when given. */
export function addGroup(groups: readonly ChatGroup[], name: string, now: number, chat?: string): ChatGroup[] {
  return [...groups, { id: `g${now.toString(36)}`, name, chats: chat ? [chat] : [] }];
}

/** Puts `key` into the group, or takes it out when it is in already. */
export const toggleInGroup = (groups: readonly ChatGroup[], id: string, key: string): ChatGroup[] =>
  groups.map((group) =>
    group.id !== id ? group : { ...group, chats: group.chats.includes(key) ? group.chats.filter((chat) => chat !== key) : [...group.chats, key] },
  );

export const renameGroup = (groups: readonly ChatGroup[], id: string, name: string): ChatGroup[] =>
  groups.map((group) => (group.id === id ? { ...group, name } : group));

export const removeGroup = (groups: readonly ChatGroup[], id: string): ChatGroup[] => groups.filter((group) => group.id !== id);

/** The group chosen, when it still exists; null: All chats. */
export const chosenGroup = (groups: readonly ChatGroup[], id: string | null): ChatGroup | null =>
  id === null ? null : (groups.find((group) => group.id === id) ?? null);

/** The rows of the group; every row for All chats (null). */
export function groupFilter(all: readonly TriageRow[], group: ChatGroup | null): readonly TriageRow[] {
  if (!group) return all;
  const keys = new Set(group.chats);
  return all.filter((row) => keys.has(row.key));
}
