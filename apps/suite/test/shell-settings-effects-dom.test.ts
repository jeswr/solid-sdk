// AUTHORED-BY Claude Opus 5.5
import { createRequire } from "node:module";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, h } from "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, within } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/home" }));

const { loadPreferences } = await import("../src/shell/settings/preferences");
const { CommandPalette } = await import("../src/shell/search/command-palette");

beforeEach(() => {
  localStorage.clear();
  push.mockClear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("rail pin migration", () => {
  it("moves device-wide pins into the first account once", () => {
    localStorage.setItem("suite.rail.v1", JSON.stringify({ pinned: ["photos", "docs"] }));
    expect(loadPreferences("alice").rail).toEqual({ pinned: ["photos", "docs"] });
    expect(localStorage.getItem("suite.rail.v1")).toBeNull();
    expect(JSON.parse(localStorage.getItem("suite.prefs.v1.alice") as string).rail).toEqual({
      pinned: ["photos", "docs"],
    });
    // A second account never inherits the first account's pins.
    expect(loadPreferences("bob").rail.pinned).not.toEqual(["photos", "docs"]);
    expect(localStorage.getItem("suite.prefs.v1.bob")).toBeNull();
  });
  it("keeps an account's own pins and the legacy key when signed out", () => {
    localStorage.setItem("suite.rail.v1", JSON.stringify({ pinned: ["photos"] }));
    expect(loadPreferences("").rail.pinned).not.toEqual(["photos"]);
    expect(localStorage.getItem("suite.rail.v1")).not.toBeNull();
    localStorage.setItem("suite.prefs.v1.carol", JSON.stringify({ rail: { pinned: ["tasks"] } }));
    expect(loadPreferences("carol").rail).toEqual({ pinned: ["tasks"] });
  });
  it("retries the migration when the account copy cannot be saved", () => {
    localStorage.setItem("suite.rail.v1", JSON.stringify({ pinned: ["photos"] }));
    const setItem = vi
      .spyOn(Object.getPrototypeOf(localStorage) as Storage, "setItem")
      .mockImplementation(() => {
        throw new Error("quota");
      });
    expect(loadPreferences("dave").rail).toEqual({ pinned: ["photos"] });
    setItem.mockRestore();
    expect(localStorage.getItem("suite.rail.v1")).not.toBeNull();
  });
});

describe("command palette actions", () => {
  it("lists shell actions in their own group and runs the chosen one", async () => {
    const run = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(true);
      return h(CommandPalette, {
        open,
        onOpenChange: setOpen,
        onSearch: vi.fn(),
        actions: [{ id: "theme", label: "Switch to dark theme", run, keys: "Shift+D" }],
      });
    }
    render(h(Harness));
    const dialog = screen.getByRole("dialog");
    const group = within(dialog).getByRole("group", { name: "Actions" });
    const option = within(group).getByRole("option", { name: /Switch to dark theme/ });
    expect(option.textContent).toContain("Shift+D");
    await act(() => {
      fireEvent.click(option);
    });
    expect(run).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
