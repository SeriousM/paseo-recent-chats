// Which chats each Triage tab lists, and the Pinned only switch on top of every tab.
import type { TriageRow } from "./triage";
import type { Tab } from "./view-mode";

/** The state tab a row is listed under (besides All and Recent): Hidden chats go with Inactive. */
export const tabOf = (row: TriageRow): "unread" | "running" | "inactive" => (row.parked ? "inactive" : row.bucket);

/**
 * The rows a tab lists, from `all` (the Pinned only switch already applied). Recent: the chats of the back and
 * forward history (`history`, least recently used first), the most recent first, like Ctrl+Tab.
 */
export function tabRows(all: readonly TriageRow[], tab: Tab, history: readonly string[]): readonly TriageRow[] {
  if (tab === "all") return all;
  if (tab !== "recent") return all.filter((row) => tabOf(row) === tab);
  const byKey = new Map(all.map((row) => [row.key, row]));
  const rows: TriageRow[] = [];
  for (let at = history.length - 1; at >= 0; at -= 1) {
    const row = byKey.get(history[at]!);
    if (row) rows.push(row);
  }
  return rows;
}

/** Each tab's count. */
export function tabCounts(all: readonly TriageRow[], history: readonly string[]): Record<Tab, number> {
  const counts: Record<Tab, number> = { all: all.length, recent: tabRows(all, "recent", history).length, unread: 0, running: 0, inactive: 0 };
  for (const row of all) counts[tabOf(row)] += 1;
  return counts;
}

/** The rows every view starts from: only the pinned chats while Pinned only is on. */
export const pinnedFilter = (all: readonly TriageRow[], pinnedOnly: boolean): readonly TriageRow[] =>
  pinnedOnly ? all.filter((row) => row.pinned) : all;
