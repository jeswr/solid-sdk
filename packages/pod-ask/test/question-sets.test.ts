// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** Synthetic sets use the same shape and fixed clock as the external question scorer.
 * A caveat alone is no defence for quoting a known wrong answer. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PodItem } from "../src/index.js";
import { answer } from "./rows.js";

interface Case {
  q: string;
  kind: string;
  source: string;
  expect: string[];
  not: string[];
}
const sets = new URL("./questions/", import.meta.url);
for (const file of readdirSync(sets).filter((name) => name.endsWith(".json"))) {
  const { items, questions }: { items: PodItem[]; questions: Case[] } = JSON.parse(
    readFileSync(new URL(file, sets), "utf8"),
  );
  describe(file, () => {
    it.each(questions)("$q", (test) => {
      const result = answer(test.q, items);
      const text = result.text.toLowerCase();
      for (const excluded of test.not) expect(text).not.toContain(excluded.toLowerCase());
      if (test.kind === "cannot-tell") {
        expect(result.kind === "not-found" || !!result.unchecked?.length, text).toBe(true);
        expect(text).not.toMatch(/^(?:yes|no)\b/u);
      } else {
        for (const expected of test.expect) expect(text).toContain(expected.toLowerCase());
        expect(result.sources.map(({ url }) => url)).toContain(test.source);
      }
    });
  });
}
