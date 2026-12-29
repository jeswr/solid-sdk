// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Switch } from "../src/index.js";

afterEach(cleanup);

it("keeps the 40x24 track where a page or a touch screen makes buttons taller", () => {
  const css = readFileSync("src/styles/components.css", "utf8").replace(/^@import.*$/gmu, "");
  render(
    <>
      <style>{css}</style>
      <style>{"button { min-height: 44px; } .page .su-switch { min-height: 40px; }"}</style>
      <div className="page">
        <Switch aria-label="All day" />
        <button type="button" role="switch" aria-checked="false" className="su-switch">
          Personalise
        </button>
        <button type="button">Save</button>
      </div>
    </>,
  );
  for (const name of ["All day", "Personalise"]) {
    const { width, height, minHeight } = getComputedStyle(screen.getByRole("switch", { name }));
    expect([width, height, minHeight]).toEqual(["40px", "24px", "24px"]);
  }
  expect(getComputedStyle(screen.getByRole("button", { name: "Save" })).minHeight).toBe("44px");
  // The touch block must not bring the taller switch back.
  expect(css.slice(css.indexOf("@media (pointer: coarse)"))).not.toMatch(/\[data-slot="switch"\]/u);
});
