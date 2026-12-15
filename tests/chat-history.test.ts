import { describe, expect, it } from "vitest";
import { currentHistory, EMPTY_HISTORY, jump, merge, restoreHistory, stampedEntries, step, use, useAll, visit, type ChatHistory } from "../client/chat-history";

const T = 1_000_000;
const visitAll = (keys: readonly string[], from: ChatHistory = EMPTY_HISTORY, now = T) =>
  keys.reduce((history, key) => visit(history, key, now), from);

describe("chat visit history", () => {
  it("a message sent to several chats makes them the most recent, the chat on screen staying current", () => {
    const sent = useAll(visitAll(["a", "b", "c"]), ["a", "x"], T + 50);
    expect(sent.entries).toEqual(["b", "c", "a", "x"]);
    expect(sent.entries[sent.index]).toBe("c");
    expect(sent.stamps.x).toBe(T + 50);
  });

  it("jumping to a chat keeps the order until it is used", () => {
    const jumped = jump(visitAll(["a", "b", "c"]), "a", T)!;
    const arrived = visit(jumped, "a", T + 100);
    expect(arrived.entries).toEqual(["a", "b", "c"]);
    expect(arrived.index).toBe(0);
    expect(use(arrived, "a", T).entries).toEqual(["b", "c", "a"]);
    expect(jump(visitAll(["a"]), "x", T)).toBeNull();
  });

  it("records each newly open chat once and goes back and forward through them", () => {
    const history = visitAll(["a", "b", "b", "c"]);
    expect(history).toMatchObject({ entries: ["a", "b", "c"], index: 2 });
    const back = step(history, -1, T);
    expect(back?.key).toBe("b");
    expect(step(back!.history, 1, T)?.key).toBe("c");
    expect(step(history, 1, T)).toBeNull();
    expect(step(EMPTY_HISTORY, -1, T)).toBeNull();
  });

  it("keeps forward while a step arrives: chats shown on the way do not count, its own chat ends the arrival", () => {
    const back = step(visitAll(["a", "b", "c"]), -1, T)!.history;
    // The chat being left and a tab behind it show up before "b" opens.
    const passing = visitAll(["c", "a"], back, T + 100);
    expect(passing).toMatchObject({ entries: ["a", "b", "c"], index: 1 });
    const arrived = visit(passing, "b", T + 200);
    expect(arrived).toMatchObject({ index: 1, arriving: null });
    expect(step(arrived, 1, T + 300)?.key).toBe("c");
  });

  it("opening another chat in the middle keeps everything: the chat walked to moves up, the new one is newest", () => {
    const arrived = visit(step(visitAll(["a", "b", "c"]), -1, T)!.history, "b", T);
    expect(visit(arrived, "d", T)).toMatchObject({ entries: ["a", "c", "b", "d"], index: 3 });
    // Back from d: the chat walked to, then the one left for it.
    expect(step(visit(arrived, "d", T), -1, T)?.key).toBe("b");
    // A step that never arrived leaves the order alone.
    const stuck = step(visitAll(["a", "b", "c"]), -1, T)!.history;
    expect(visit(stuck, "d", T + 10_000)).toMatchObject({ entries: ["a", "b", "c", "d"], index: 3 });
  });

  it("keeps each chat once: switching between two chats does not pile up pairs", () => {
    expect(visitAll(["a", "b", "c", "b", "c", "b"])).toMatchObject({ entries: ["a", "c", "b"], index: 2 });
  });

  it("a message sent in the chat walked to makes it the most recent", () => {
    const back = step(visitAll(["a", "b", "c"]), -1, T)!.history;
    expect(use(visit(back, "b", T), "b", T)).toMatchObject({ entries: ["a", "c", "b"], index: 2 });
    expect(use(back, "c", T)).toBe(back);
  });

  it("keeps the newest 50 visits", () => {
    const history = visitAll(Array.from({ length: 60 }, (_, i) => `k${i}`));
    expect(history.entries).toHaveLength(50);
    expect(history.entries[0]).toBe("k10");
    expect(history.index).toBe(49);
  });

  it("passes over closed chats and drops them, folding the repeats this leaves", () => {
    // A, B, C, D, then A again (moves to the end); C and D are closed. Back from A goes to B, then nowhere.
    const history = visitAll(["a", "b", "c", "d", "a"]);
    const gone = (key: string) => key === "c" || key === "d";
    const back = step(history, -1, T, gone);
    expect(back).toMatchObject({ key: "b", history: { entries: ["b", "a"], index: 0 } });
    expect(step(back!.history, -1, T, gone)).toBeNull();
    expect(step(visitAll(["c", "a"]), -1, T, gone)).toBeNull();
  });
});

describe("away from chats (a plugin panel on screen)", () => {
  it("back returns to the chat left last, forward still goes ahead", () => {
    const history = visitAll(["a", "b", "c"]);
    expect(step(history, -1, T, undefined, true)?.key).toBe("c");
    const back = step(history, -1, T)!.history;
    expect(step(back, -1, T, undefined, true)?.key).toBe("b");
    expect(step(back, 1, T, undefined, true)?.key).toBe("c");
  });

  it("skips the chat left last when it is gone", () => {
    expect(step(visitAll(["a", "b", "c"]), -1, T, (key) => key === "c", true)?.key).toBe("b");
  });
});

describe("saved history", () => {
  it("is put back once after a start, and never over visits of this session", () => {
    const holder = globalThis as Record<string, unknown>;
    delete holder["__paseoRecentChats.history.v3"];
    restoreHistory(["a", "b", "a", "c"], 2);
    expect(currentHistory()).toMatchObject({ entries: ["b", "a", "c"], index: 1 });
    restoreHistory(["x"], 0);
    expect(currentHistory().entries).toEqual(["b", "a", "c"]);
    delete holder["__paseoRecentChats.history.v3"];
  });
});

describe("history shared by devices", () => {
  it("merges another device's copy by when each chat took its place, keeping the chat on screen current", () => {
    const here = visitAll(["a", "b"], EMPTY_HISTORY, T); // a, b at T
    const back = step(visit(here, "c", T + 10), -1, T + 20)!.history; // on b, walking
    const merged = merge(back, [
      { key: "d", at: T + 5 },
      { key: "a", at: T + 30 },
    ]);
    // b took its place again at T + 10, when c was opened from it.
    expect(merged.entries).toEqual(["d", "b", "c", "a"]);
    expect(merged.entries[merged.index]).toBe("b");
    expect(merged.arriving).toEqual(back.arriving);
    // Older or equal stamps change nothing; a merge of both ways gives the same order.
    expect(merge(merged, stampedEntries(back))).toBe(merged);
    expect(merge(visitAll(["d"], EMPTY_HISTORY, T + 5), stampedEntries(merged)).entries).toEqual(merged.entries);
  });
});
