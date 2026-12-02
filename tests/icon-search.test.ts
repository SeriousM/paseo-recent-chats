import { describe, expect, it } from "vitest";
import { kebabName, knownIcon, pascalName, searchIcons } from "../client/icon-search";

const PICKS = ["Camera", "Video", "Gamepad2", "ChartBar", "Folder"];

describe("icon search", () => {
  it("converts between the app's and the site's names, digits included", () => {
    expect(kebabName("Gamepad2")).toBe("gamepad-2");
    expect(kebabName("ChartBar")).toBe("chart-bar");
    expect(pascalName("folder-git-2")).toBe("FolderGit2");
    expect(pascalName("arrow right")).toBe("ArrowRight");
  });

  it("knows an icon by either name and rejects a partial or unknown one", () => {
    expect(knownIcon("camera")).toBe("Camera");
    expect(knownIcon("ArrowRight")).toBe("ArrowRight");
    expect(knownIcon("arrow-right")).toBe("ArrowRight");
    expect(knownIcon("cam")).toBeNull();
    expect(knownIcon("no-such-icon")).toBeNull();
  });

  it("narrows the quick picks and suggests other icons, best names first, without repeating a pick", () => {
    const found = searchIcons("cam", PICKS);
    // Video matches through its search word "camera".
    expect(found.picks).toEqual(["Camera", "Video"]);
    expect(found.more).not.toContain("Camera");
    expect(found.more[0]).toMatch(/^Camera/);
    expect(found.more.length).toBeGreaterThan(0);
  });

  it("finds icons by their search words too, and lists every pick for an empty query", () => {
    expect(searchIcons("photo", PICKS).picks).toContain("Camera");
    expect(searchIcons("  ", PICKS)).toEqual({ picks: PICKS, more: [] });
    expect(searchIcons("zzzzqq", PICKS)).toEqual({ picks: [], more: [] });
  });
});
