import { describe, expect, it, vi } from "vitest";
import { registerShortcuts, SHORTCUTS } from "../client/shortcuts";

const altKeys = new Map<string, () => boolean>();
vi.mock("../client/web", () => ({
  onAltKey: (code: string, handler: () => boolean) => {
    altKeys.set(code, handler);
    return () => altKeys.delete(code);
  },
}));
let openChat: string | null = null;
vi.mock("../client/open-chat", () => ({ currentOpenChat: () => openChat }));


const commands = () => {
  const calls: string[] = [];
  const record = (name: string) => (key: string) => (calls.push(`${name} ${key}`), true);
  return {
    calls,
    run: { pin: record("pin"), later: record("later"), rename: record("rename"), inbox: record("inbox"), focusHost: record("focusHost"), reveal: record("reveal") },
  };
};

describe("chat shortcuts", () => {
  it("are Paseo actions with keys where the app offers them, run on the chat Paseo hands over", () => {
    const actions = new Map<string, { context: string; run?: (context: unknown) => void }>();
    const bindings: { action: string; combo: string }[] = [];
    const client = {
      addAction: (action: { id: string; context: string; run?: (context: unknown) => void }) => (actions.set(action.id, action), () => actions.delete(action.id)),
      addKeybinding: (binding: { action: string; combo: string }) => (bindings.push(binding), () => {}),
    };
    const { calls, run } = commands();
    const stop = registerShortcuts(client as never, run, () => "h1");
    expect(bindings.map((binding) => `${binding.action}=${binding.combo}`)).toContain("pin=Alt+P");
    expect(actions.size).toBe(SHORTCUTS.length);
    actions.get("pin")?.run?.({ agent: { hostId: "h2", id: "a1" } });
    expect(calls).toEqual(["pin h2:a1"]);
    expect(actions.get("search")?.context).toBe("agent");
    stop();
    expect(actions.size).toBe(0);
  });

  it("fall back to Alt keys on the page in older apps; marks only for chats of this copy's host", () => {
    const { calls, run } = commands();
    const stop = registerShortcuts({} as never, run, () => "h1");
    openChat = "h2:a1";
    expect(altKeys.get("KeyP")?.()).toBe(false);
    expect(altKeys.get("KeyJ")?.()).toBe(true);
    openChat = "h1:a1";
    expect(altKeys.get("KeyP")?.()).toBe(true);
    expect(calls).toEqual(["reveal h2:a1", "pin h1:a1"]);
    stop();
    expect(altKeys.size).toBe(0);
  });
});
