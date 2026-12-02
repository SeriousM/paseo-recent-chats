import { describe, expect, it } from "vitest";
import { currentLinger, followOpenChat, holdOpened } from "../client/linger";

describe("letting go of an opened chat", () => {
  it("holds while the previous chat is still reported, and lets go once another chat follows the opened one", () => {
    holdOpened("h1:a", 5, "idle", null);
    // The opened chat's composer has not shown up yet: the previous chat is still the open one.
    followOpenChat("h1:z");
    expect(currentLinger()?.key).toBe("h1:a");
    followOpenChat("h1:a");
    followOpenChat(null);
    expect(currentLinger()?.key).toBe("h1:a");
    followOpenChat("h1:b");
    expect(currentLinger()).toBeNull();
  });

  it("is replaced when another waiting chat is opened", () => {
    holdOpened("h1:a", 5, "idle", null);
    holdOpened("h1:c", 7, "running", null);
    expect(currentLinger()).toEqual({ key: "h1:c", sortAt: 7, status: "running", lastUserMessageAt: null });
  });
});

describe("hold shared between plugin copies", () => {
  it("keeps the hold where another host's copy of the plugin finds it", () => {
    holdOpened("h2:x", 3, "idle", null);
    const shared = (globalThis as unknown as Record<string, { linger: { key: string } | null } | undefined>)[
      "__paseoRecentChats.openedHold.v2"
    ];
    expect(shared?.linger?.key).toBe("h2:x");
  });
});
