// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Choosing what to add from a file.
import { MAX_BOX_DOCUMENTS } from "@jeswr/solid-recipe";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ImportReview } from "../src/apps/recipes/components/import-review";

afterEach(cleanup);
const item = (name: string) => ({
  data: { name, ingredients: [`100 g ${name}`], instructions: [], keywords: [], favourite: false },
  problems: [],
});

// A box with more documents than can be listed at once didn't open any more.
it("adds only as many recipes as the box can still show", () => {
  const add = vi.fn();
  render(
    <ImportReview
      collection={{
        items: ["Bread", "Soup", "Jam"].map(item),
        unread: [{ name: "Pie", problem: "It is too large." }],
      }}
      box={[]}
      taken={MAX_BOX_DOCUMENTS - 2}
      offline={false}
      onAdd={add}
      onBack={() => {}}
    />,
  );
  expect(screen.getByText("1 recipe couldn't be read")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Untick 1 to make them fit");
  expect(screen.getByRole("button", { name: "Add 3 recipes" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Soup" }));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add 2 recipes" }));
  expect(add).toHaveBeenCalledWith([item("Bread"), item("Jam")]);
});
