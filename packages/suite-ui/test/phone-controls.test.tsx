// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// @ts-expect-error The shared WCAG script is a dependency-free ESM module.
import { contrast } from "../../../scripts/contrast.mjs";
// @ts-expect-error The token parser is a dependency-free ESM module.
import { parseTokens } from "../../../scripts/token-css.mjs";
import { Checkbox, FilterChips, Toaster, toast } from "../src/index.js";
import { CheckField } from "../src/sharing/primitives.js";

beforeEach(() =>
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })),
);
afterEach(cleanup);

/** The package's rules as a touch screen applies them; jsdom has no pointer to match. */
const touch = ["components", "sharing"]
  .map((name) => readFileSync(`src/styles/${name}.css`, "utf8"))
  .join("\n")
  .replaceAll("@media (pointer: coarse)", "@media all")
  // Nor does it resolve custom properties.
  .replaceAll("var(--space-6)", "24px")
  .replaceAll("var(--primary)", "blue")
  .replaceAll("var(--accent)", "gray");

it("draws a 24px checkbox on touch screens, with a 44px hit area", () => {
  render(
    <>
      <style>{"button { min-height: 44px; }"}</style>
      <style>{touch}</style>
      <Checkbox aria-label="Select" />
      <CheckField checked onChange={() => {}}>
        Notify
      </CheckField>
    </>,
  );
  for (const box of screen.getAllByRole("checkbox")) {
    const { minHeight, minWidth, position } = getComputedStyle(box);
    expect(minHeight).toBe("24px");
    expect(minWidth).not.toBe("44px");
    expect(position).toBe("relative");
  }
  // 24px less a 1px border each side, plus 11px each side, is 44px.
  expect(touch).toMatch(
    /button\[role="checkbox"\]:is\(\[data-slot="checkbox"\], \.su-checkbox\)::after \{\s*content: "";\s*position: absolute;\s*inset: -11px;/u,
  );
});

it("puts a toast's Close in the row, after its text and action, on touch screens", async () => {
  render(
    <>
      <Toaster />
      <style>{touch}</style>
    </>,
  );
  toast("Removed access for Sage Brook", { action: { label: "Undo", onClick: () => {} } });
  const close = await screen.findByRole("button", { name: "Close toast" });
  const style = getComputedStyle(close);
  expect([style.position, style.transform, style.order]).toEqual(["static", "none", "1"]);
  expect([style.minWidth, style.minHeight]).toEqual(["44px", "44px"]);
  expect(getComputedStyle(screen.getByRole("button", { name: "Undo" })).order).not.toBe("1");
  toast.dismiss();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
});

it("ticks and fills a chosen filter without changing any chip's box", () => {
  render(
    <>
      <style>{touch}</style>
      <FilterChips
        label="Type"
        options={[
          { id: "a", label: "Chosen" },
          { id: "b", label: "Other" },
        ]}
        value={["a"]}
        onChange={() => {}}
        resultCount={2}
      />
      <a className="suite-chip" href="/notes">
        Notes
      </a>
    </>,
  );
  const chosen = screen.getByRole("button", { name: "Chosen" });
  const other = screen.getByRole("button", { name: "Other" });
  const tick = (chip: HTMLElement) =>
    getComputedStyle(chip.querySelector(".suite-chip-check") as Element);
  expect([tick(chosen).visibility, tick(other).visibility]).toEqual(["visible", "hidden"]);
  expect(tick(other).position).toBe("absolute");
  for (const property of ["padding-inline", "border-top-width", "font-weight", "min-height"])
    expect(getComputedStyle(chosen).getPropertyValue(property)).toBe(
      getComputedStyle(other).getPropertyValue(property),
    );
  // A link to a resource is not a filter.
  const link = screen.getByRole("link", { name: "Notes" });
  expect(link.querySelector(".suite-chip-check")).toBeNull();
  expect(getComputedStyle(link).backgroundColor).toBe("rgb(128, 128, 128)");
  expect(getComputedStyle(link).position).not.toBe("relative");
  expect(getComputedStyle(chosen).backgroundColor).toBe("rgb(0, 0, 255)");
});

it.each(["light", "dark"])("keeps chip text and the chosen fill AA in the %s theme", (theme) => {
  const css = readFileSync("src/styles/components.css", "utf8");
  expect(css).toMatch(
    /button\.suite-chip\[aria-pressed="true"\] \{\s*background: var\(--primary\);\s*color: var\(--primary-foreground\)/u,
  );
  const tokens = parseTokens(readFileSync("src/styles/tokens.css", "utf8"))[theme];
  expect(contrast(tokens["--primary-foreground"], tokens["--primary"])).toBeGreaterThanOrEqual(4.5);
  expect(contrast(tokens["--foreground"], tokens["--surface"])).toBeGreaterThanOrEqual(4.5);
  // The fill against the outline-only chips beside it.
  expect(contrast(tokens["--primary"], tokens["--surface"])).toBeGreaterThanOrEqual(3);
});
