// The chats grouped by project, for the project list (the folder button in the list's header). Pure.
import { LED_RANK, type TriageRow } from "./triage";

export interface ProjectGroup {
  /** `${hostId}:${projectName}`, the key project styles (icon, colour) are saved under. */
  key: string;
  hostId: string;
  hostLabel: string;
  name: string;
  /** Most urgent first, then newest. */
  rows: TriageRow[];
  /** Chats in Needs you. */
  unread: number;
  /** The newest time any of its chats sorts on. */
  lastAt: number;
}

/**
 * Projects with something new first: newest chat first. Hidden chats are left out. Inside a project the chats
 * that need you come first, then the newest.
 */
export function groupByProject(rows: readonly TriageRow[]): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();
  for (const row of rows) {
    if (row.parked) continue;
    const key = `${row.hostId}:${row.projectName}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, hostId: row.hostId, hostLabel: row.hostLabel, name: row.projectName, rows: [], unread: 0, lastAt: 0 };
      groups.set(key, group);
    }
    group.rows.push(row);
    if (row.bucket === "unread") group.unread += 1;
    group.lastAt = Math.max(group.lastAt, row.sortAt);
  }
  const list = [...groups.values()];
  for (const group of list) group.rows.sort((a, b) => LED_RANK[a.led] - LED_RANK[b.led] || b.sortAt - a.sortAt);
  return list.sort((a, b) => b.lastAt - a.lastAt || a.key.localeCompare(b.key));
}
