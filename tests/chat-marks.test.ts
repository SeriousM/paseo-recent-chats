import { describe, expect, it } from "vitest";
import { MARKS_KEY, readMarks, sameMarks, stampMarks, withMarks } from "../client/chat-marks";

describe("chat marks in metadata", () => {
  it("reads only stamped marks with numeric fields", () => {
    expect(readMarks({ [MARKS_KEY]: { at: 5, pinnedAt: 3, hiddenAt: "x" } })).toEqual({ at: 5, pinnedAt: 3 });
    expect(readMarks({ [MARKS_KEY]: { pinnedAt: 3 } })).toBeNull();
    expect(readMarks({})).toBeNull();
    expect(readMarks(null)).toBeNull();
  });

  it("override the documents per chat; empty marks (an unpin) remove the document entry", () => {
    const base = { "h:a": { pinnedAt: 1 }, "h:b": { dismissedAt: 2 } };
    const merged = withMarks(base, new Map([["h:a", stampMarks(undefined, 9)], ["h:c", stampMarks({ remindAt: 7 }, 9)]]));
    expect(merged).toEqual({ "h:b": { dismissedAt: 2 }, "h:c": { remindAt: 7 } });
  });

  it("compare marks without their time", () => {
    expect(sameMarks(stampMarks({ pinnedAt: 1 }, 5), stampMarks({ pinnedAt: 1 }, 9))).toBe(true);
    expect(sameMarks(stampMarks({ pinnedAt: 1 }, 5), stampMarks({}, 5))).toBe(false);
  });
});
