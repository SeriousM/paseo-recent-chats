import { describe, expect, it } from "vitest";
import { filterModels } from "../client/model-search";

const providers = [
  { provider: "plexus", label: "Plexus", models: [{ id: "plexus/claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "plexus/gpt-6-mini", label: "GPT-6 mini" }] },
  { provider: "plx", label: "PLX gateway", models: [{ id: "plx/haiku-5", label: "Haiku 5" }] },
];

describe("filterModels", () => {
  it("lists every model with its id when nothing is searched", () => {
    expect(filterModels(providers, " ").map((choice) => choice.id)).toEqual(["plexus/claude-opus-5-5", "plexus/gpt-6-mini", "plx/haiku-5"]);
  });

  it("finds models by a part of their id, case-insensitively", () => {
    expect(filterModels(providers, "PLX/").map((choice) => choice.id)).toEqual(["plx/haiku-5"]);
    expect(filterModels(providers, "opus-5-5").map((choice) => choice.id)).toEqual(["plexus/claude-opus-5-5"]);
  });

  it("needs every word, across provider, name and id", () => {
    expect(filterModels(providers, "plexus mini").map((choice) => choice.id)).toEqual(["plexus/gpt-6-mini"]);
    expect(filterModels(providers, "gateway opus")).toEqual([]);
  });
});
