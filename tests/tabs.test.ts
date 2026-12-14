import { describe, expect, it } from "vitest";
import { pinnedFilter, tabCounts, tabRows } from "../client/tabs";
import type { TriageRow } from "../client/triage";

const row = (key: string, bucket: TriageRow["bucket"], extra: Partial<TriageRow> = {}): TriageRow =>
  ({ key, bucket, pinned: false, parked: false, ...extra }) as TriageRow;

const all = [
  row("h:a", "unread"),
  row("h:b", "running", { pinned: true }),
  row("h:c", "inactive", { pinned: true }),
  row("h:d", "inactive", { parked: true }),
];

describe("tabs", () => {
  it("lists the history's chats most recent first, skipping chats no longer listed", () => {
    expect(tabRows(all, "recent", ["h:c", "h:gone", "h:a", "h:b"]).map((r) => r.key)).toEqual(["h:b", "h:a", "h:c"]);
  });

  it("puts pinned chats in the tab of their state, hidden chats in Inactive", () => {
    expect(tabRows(all, "running", []).map((r) => r.key)).toEqual(["h:b"]);
    expect(tabRows(all, "inactive", []).map((r) => r.key)).toEqual(["h:c", "h:d"]);
    expect(tabCounts(all, ["h:a"])).toEqual({ all: 4, recent: 1, unread: 1, running: 1, inactive: 2 });
  });

  it("Pinned only narrows every tab, Recent included", () => {
    const pinned = pinnedFilter(all, true);
    expect(tabRows(pinned, "recent", ["h:a", "h:c"]).map((r) => r.key)).toEqual(["h:c"]);
    expect(tabCounts(pinned, ["h:a", "h:c"])).toEqual({ all: 2, recent: 1, unread: 0, running: 1, inactive: 1 });
    expect(pinnedFilter(all, false)).toBe(all);
  });
});
