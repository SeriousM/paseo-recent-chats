import { describe, expect, it, vi } from "vitest";
import { agentSignature, createHostObserver, type HostData } from "../client/host-observer";
import type { PaseoApi } from "../client/paseo-types";

const agent = (id: string, updatedAt: string) => ({ id, updatedAt, archivedAt: null });
const page = (entries: unknown[]) => ({ entries, pageInfo: { nextCursor: null, hasMore: false } });

/** A host whose live subscription delivers its first snapshot and then goes quiet. */
function quietHost(agents: () => unknown[]) {
  const directory = (entries: () => unknown[]) => ({
    list: async (input: { subscribe?: unknown }) => {
      const result = page(entries());
      if (!input.subscribe) return result;
      return {
        ...result,
        subscription: {
          release: async () => {},
          subscribe: (handlers: { snapshot(value: unknown): void }) => {
            handlers.snapshot(result);
            return () => {};
          },
        },
      };
    },
  });
  return {
    agents: directory(() => agents().map((entry) => ({ agent: entry }))),
    workspaces: directory(() => []),
  } as unknown as PaseoApi;
}

describe("host observer refresh", () => {
  it("takes newer chats when the live updates went quiet, and keeps a copy that is already newer", async () => {
    let agents = [agent("a", "2026-12-01T08:00:00Z"), agent("b", "2026-12-02T08:00:00Z")];
    let latest: HostData | null = null;
    const observer = createHostObserver(quietHost(() => agents), (data) => (latest = data));
    observer.start();
    await vi.waitFor(() => expect(latest?.loading).toBe(false));

    agents = [agent("a", "2026-12-02T09:00:00Z"), agent("b", "2026-12-01T00:00:00Z")];
    await observer.refresh();
    const updated = new Map(latest!.agents.map((entry) => [entry.id, entry.updatedAt]));
    expect(updated.get("a")).toBe("2026-12-02T09:00:00Z");
    expect(updated.get("b")).toBe("2026-12-02T08:00:00Z");
    observer.stop();
  });
});

describe("agent signature", () => {
  it("ignores updates the lists do not show (updatedAt, token counts), not ones they do", () => {
    const base = { id: "a", title: "t", status: "running", updatedAt: "1", lastUsage: { outputTokens: 1 }, metadata: {} } as never;
    const tokens = { ...(base as object), updatedAt: "2", lastUsage: { outputTokens: 9 } } as never;
    const renamed = { ...(base as object), title: "u" } as never;
    expect(agentSignature(tokens)).toBe(agentSignature(base));
    expect(agentSignature(renamed)).not.toBe(agentSignature(base));
  });
});
