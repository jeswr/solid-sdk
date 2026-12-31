// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import { compareDrafts } from "../src/apps/publish/lib/compare";
import { editorDraft, freshPage } from "../src/apps/publish/lib/editor";

const base = {
  ...editorDraft(freshPage("post", [])),
  title: "Walk",
  body: "Hill\n\nWood\n\nLake",
};

describe("comparing writing", () => {
  it("offers each separate edit and leaves a shared decision for the writer", () => {
    const mine = { ...base, summary: "About the hill", keywords: "walks" };
    const other = { ...base, summary: "About the wood", published: "2026-01-01" };
    expect(compareDrafts(base, mine, other)).toEqual([
      { field: "summary" },
      { field: "keywords", choice: "mine" },
      { field: "published", choice: "other" },
    ]);
    expect(compareDrafts(undefined, base, other)).toEqual([
      { field: "summary" },
      { field: "published" },
    ]);
    expect(compareDrafts(base, mine, mine)).toEqual([]);
  });

  it("combines separate blocks without rewriting unchanged Markdown", () => {
    const mine = { ...base, body: "Hill\n\nWood\n\nLake and valley" };
    const other = { ...base, body: "# Hill\n\nWood\n\nLake" };
    const selection = [
      { field: "body", choice: "both", combined: "# Hill\n\nWood\n\nLake and valley" },
    ];
    expect(compareDrafts(base, mine, other)).toEqual(selection);
    expect(compareDrafts(base, other, mine)).toEqual(selection);
  });

  it("requires a decision for an overlap or a change to the meaning of another block", () => {
    for (const [body, left, right] of [
      ["Word", "Words", "More"],
      ["", "Words", "More"],
      ["\nTop\n\nEnd", "\nTitle\n\nEnd", "\nTop\n\nEnd."],
      ["Top\n\nEnd", "Top\n\nOne\n\nEnd", "Top\n\nTwo\n\nEnd"],
      ["Top\n\nEnd", "Top\n\nEnd\n\nNew", "Top\n\nEnd\n\nLater"],
      ["A\n\nB\n\nC", "A\n\nNew\n\nC", "One\n\nTwo\n\nC"],
      ["Top\n\nEnd", "Top\n\n[End][key]", "[key]: https://example.org/\n\nEnd"],
      ["Top\n\nEnd", "- Top\n\nEnd", "Top\n\n- End"],
      ["Top\n\nEnd", "\nTitle\n\nEnd", "Top\n\nChanged"],
    ] as const) {
      expect(
        compareDrafts({ ...base, body }, { ...base, body: left }, { ...base, body: right }),
      ).toEqual([{ field: "body" }]);
    }
  });
});
