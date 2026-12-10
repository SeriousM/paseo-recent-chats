import { describe, expect, it } from "vitest";
import { groupByProject } from "../client/by-project";
import { moveInOrder } from "../client/order";
import type { TriageRow } from "../client/triage";

const NOW = Date.UTC(2026, 11, 10, 12);
const HOUR = 3_600_000;

function row(agentId: string, change: Partial<TriageRow> = {}): TriageRow {
  return {
    key: `h1:${agentId}`,
    hostId: "h1",
    hostLabel: "desk",
    agentId,
    workspaceId: "w1",
    projectName: "Everything",
    workspaceName: "master",
    branch: "main",
    agentName: "opus-5.5",
    title: agentId,
    provider: "claude",
    bucket: "inactive",
    pinned: false,
    led: "idle",
    released: false,
    failed: false,
    sortAt: NOW - HOUR,
    ...change,
  };
}

describe("chats grouped by project", () => {
  it("puts the project with the newest chat first, the chats that need you first inside it, and leaves hidden chats out", () => {
    const groups = groupByProject([
      row("old", { sortAt: NOW - 5 * HOUR }),
      row("asks", { bucket: "unread", led: "permission", sortAt: NOW - 9 * HOUR }),
      row("mail", { projectName: "Mail", sortAt: NOW - 2 * HOUR }),
      row("fresh", { sortAt: NOW }),
      row("hidden", { sortAt: NOW + HOUR, parked: true }),
      row("other-host", { hostId: "h2", key: "h2:other-host", sortAt: NOW - 3 * HOUR }),
    ]);
    expect(groups.map((group) => group.key)).toEqual(["h1:Everything", "h1:Mail", "h2:Everything"]);
    expect(groups[0]?.rows.map((r) => r.agentId)).toEqual(["asks", "fresh", "old"]);
    expect(groups[0]?.unread).toBe(1);
  });
});

describe("moving an item in a stored order", () => {
  it("puts the shown ones in their new order and keeps the others behind", () => {
    const shown = ["h1:alpha", "h1:bravo", "h1:charlie"];
    expect(moveInOrder(["h2:x", "h1:charlie"], shown, "h1:charlie", 0)).toEqual(["h1:charlie", "h1:alpha", "h1:bravo", "h2:x"]);
    expect(moveInOrder([], shown, "h1:alpha", 99)).toEqual(["h1:bravo", "h1:charlie", "h1:alpha"]);
  });
});
