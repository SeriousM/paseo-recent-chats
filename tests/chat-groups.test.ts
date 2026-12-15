import { describe, expect, it } from "vitest";
import { addGroup, chosenGroup, groupFilter, removeGroup, renameGroup, toggleInGroup } from "../client/chat-groups";
import type { TriageRow } from "../client/triage";

const rows = ["h:a", "h:b", "h:c"].map((key) => ({ key }) as TriageRow);

describe("chat groups", () => {
  it("adds, toggles, renames and removes, and lists only the chosen group's chats", () => {
    let groups = addGroup([], "Work", 1, "h:a");
    groups = addGroup(groups, "Home", 2);
    const [work, home] = groups;
    groups = toggleInGroup(groups, home!.id, "h:c");
    groups = toggleInGroup(groups, work!.id, "h:c");
    expect(groupFilter(rows, chosenGroup(groups, work!.id)).map((row) => row.key)).toEqual(["h:a", "h:c"]);
    groups = toggleInGroup(groups, work!.id, "h:a");
    expect(chosenGroup(groups, work!.id)?.chats).toEqual(["h:c"]);
    groups = renameGroup(groups, home!.id, "Private");
    expect(groups.map((group) => group.name)).toEqual(["Work", "Private"]);
    groups = removeGroup(groups, work!.id);
    // A deleted group falls back to All chats.
    expect(chosenGroup(groups, work!.id)).toBeNull();
    expect(groupFilter(rows, null)).toBe(rows);
  });
});
