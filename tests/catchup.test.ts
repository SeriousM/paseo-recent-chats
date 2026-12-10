import { describe, expect, it } from "vitest";
import { CATCH_UP_KEY, CATCH_UP_MAX, parseCatchUp, readCatchUp, readLastReply, REPLY_KEY, REPLY_MAX, replySummary } from "../shared/catchup";
import { requestOf } from "../shared/request";

describe("parseCatchUp", () => {
  it("reads the two lines of a plain answer", () => {
    expect(parseCatchUp("LEFT: Tests pass, PR open\nNEXT: you review the PR", 7)).toEqual({ left: "Tests pass, PR open", next: "you review the PR", at: 7 });
  });

  it("returns null when a field is missing or empty", () => {
    expect(parseCatchUp("LEFT: Tests pass", 1)).toBeNull();
    expect(parseCatchUp("LEFT: Tests pass\nNEXT:   ", 1)).toBeNull();
    expect(parseCatchUp("Sorry, I cannot help with that.", 1)).toBeNull();
  });

  it("drops markdown around the labels and values, and cuts long values", () => {
    const answer = ["Here you go:", "", "- **LEFT:** `Build fixed`", "## NEXT: _you merge_", "TITLE: ignored"].join("\n");
    expect(parseCatchUp(answer, 1)).toEqual({ left: "Build fixed", next: "you merge", at: 1 });
    const long = parseCatchUp(`LEFT: ${"x".repeat(200)}\nNEXT: y`, 1);
    expect(long?.left).toHaveLength(CATCH_UP_MAX);
    expect(long?.left.endsWith("…")).toBe(true);
  });
});

describe("replySummary", () => {
  it("skips headings and code, drops markdown marks, and keeps one line", () => {
    const reply = ["# Done", "", "I fixed **the bug** in `store.ts`.", "```ts", "const x = 1;", "```", "- See [the PR](https://example.com)."].join("\n");
    expect(replySummary(reply)).toBe("I fixed the bug in store.ts. See the PR.");
  });

  it("cuts a long reply to REPLY_MAX with an ellipsis", () => {
    const summary = replySummary(`${"word ".repeat(100)}\nmore`);
    expect(summary).toHaveLength(REPLY_MAX);
    expect(summary.endsWith("…")).toBe(true);
    expect(summary).not.toContain("\n");
  });
});

describe("reading stored values", () => {
  it("returns null for missing or malformed metadata", () => {
    for (const metadata of [undefined, null, "x", 3, {}, { [CATCH_UP_KEY]: { left: "a" } }, { [CATCH_UP_KEY]: "a" }]) {
      expect(readCatchUp(metadata)).toBeNull();
    }
    for (const metadata of [undefined, null, [], { [REPLY_KEY]: "old string form" }, { [REPLY_KEY]: { text: "", at: 1 } }, { [REPLY_KEY]: { text: "a" } }]) {
      expect(readLastReply(metadata)).toBeNull();
    }
  });

  it("reads well-formed values", () => {
    expect(readCatchUp({ [CATCH_UP_KEY]: { left: "a", next: "b", at: 2 } })).toEqual({ left: "a", next: "b", at: 2 });
    expect(readLastReply({ [REPLY_KEY]: { text: "hi", at: 3 } })).toEqual({ text: "hi", at: 3 });
  });
});

describe("requestOf", () => {
  it("reads a tool permission with Paseo's default buttons", () => {
    expect(requestOf({ id: "p1", kind: "tool", name: "Bash", input: { command: "rm -rf build" } })).toEqual({
      id: "p1",
      kind: "tool",
      title: "Bash",
      description: "rm -rf build",
      actions: [
        { id: "reject", label: "Deny", behavior: "deny", variant: "danger" },
        { id: "accept", label: "Allow", behavior: "allow", variant: "primary" },
      ],
      questions: [],
      input: { command: "rm -rf build" },
    });
  });

  it("reads a single question with its options and no buttons", () => {
    const input = { questions: [{ question: "Which branch?", header: "Branch", options: [{ label: "main", description: "default" }, { label: "dev" }] }] };
    const request = requestOf({ id: "q1", kind: "question", title: "Question", input });
    expect(request?.actions).toEqual([]);
    expect(request?.questions).toEqual([
      { question: "Which branch?", header: "Branch", options: [{ label: "main", description: "default" }, { label: "dev" }], multiSelect: false, allowOther: false },
    ]);
    expect(request?.input).toBe(input);
  });

  it("returns undefined without an id", () => {
    expect(requestOf({ kind: "tool" })).toBeUndefined();
    expect(requestOf(null)).toBeUndefined();
  });
});
