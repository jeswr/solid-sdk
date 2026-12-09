// AUTHORED-BY Claude Opus 5.5
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps bare-element defaults at zero specificity so component classes win", () => {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  // A bare `button:not([data-slot])` (0,1,1) would beat `.suite-primary` (0,1,0).
  const bare = css.match(/^[^\n{]*(?:button|input|select):not\(\[data-slot\]\)[^\n{]*\{/gm) ?? [];
  expect(bare.length).toBeGreaterThan(0);
  for (const selector of bare) expect(selector.startsWith(":where(")).toBe(true);
});

/** The bodies of every `@media (prefers-reduced-motion: reduce)` block, brace-matched. */
function reducedBlocks(css: string): string[] {
  const blocks: string[] = [];
  for (const match of css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g)) {
    let depth = 1;
    let index = (match.index ?? 0) + match[0].length;
    const start = index;
    while (depth > 0 && index < css.length) {
      if (css[index] === "{") depth += 1;
      else if (css[index] === "}") depth -= 1;
      index += 1;
    }
    blocks.push(css.slice(start, index - 1));
  }
  return blocks;
}

it("replaces motion with an 80ms opacity fade under reduced motion (01 §2.6)", () => {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const blocks = reducedBlocks(css);
  expect(blocks.length).toBeGreaterThan(0);
  const declarations = blocks.flatMap((block) =>
    [...block.matchAll(/\b(animation|transition)\s*:\s*([^;]+);/g)].map(
      ([, property, value]) => [property, (value ?? "").trim()] as const,
    ),
  );
  expect(declarations.length).toBeGreaterThan(0);
  // A blanket `transition: none` would remove the fades §2.6 keeps.
  expect(declarations).not.toContainEqual(["transition", "none"]);
  for (const [property, value] of declarations) {
    if (property === "animation") {
      expect(value).toBe("none");
    } else {
      expect(value).toMatch(/^opacity var\(--duration-fade, 80ms\) linear$/);
    }
  }
  // Nothing moves: no transform or other property is transitioned.
  for (const block of blocks) expect(block).not.toMatch(/transition(-property)?\s*:[^;]*transform/);
});
