// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/contacts",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/welcome/walkthrough", () => ({ WalkthroughDock: () => null }));

const { followsDrawerLink } = await import("../src/components/interim-shell/suite-frame");

let drawer: HTMLElement;
let portal: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = `
    <div id="drawer">
      <a id="query" href="/contacts?label=work"><span id="inner">Work</span></a>
      <a id="as-button" href="#" role="button">Menu</a>
      <a id="no-href">Plain</a>
      <button id="button" type="button">Sort</button>
    </div>
    <div id="portal"><a id="portalled" href="/contacts?label=home">Home</a></div>`;
  drawer = document.getElementById("drawer") as HTMLElement;
  portal = document.getElementById("portal") as HTMLElement;
});

const click = (id: string, modifiers: Partial<Parameters<typeof followsDrawerLink>[0]> = {}) =>
  followsDrawerLink({
    target: document.getElementById(id),
    currentTarget: drawer,
    button: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
  });

it("closes on a plain click of a same-path link that only changes the query, even on its text", () => {
  expect(click("query")).toBe(true);
  expect(click("inner")).toBe(true);
});

it("stays open for modified clicks and other mouse buttons (PR 562 F4)", () => {
  for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"] as const)
    expect(click("query", { [modifier]: true })).toBe(false);
  expect(click("query", { button: 1 })).toBe(false);
});

it("stays open for clicks that follow no drawer link (PR 562 F4)", () => {
  expect(click("button")).toBe(false);
  expect(click("no-href")).toBe(false);
  expect(click("as-button")).toBe(false);
  // React bubbles a portalled menu's clicks to the drawer, but the link is not inside it.
  expect(click("portalled")).toBe(false);
  expect(portal.contains(document.getElementById("portalled"))).toBe(true);
  expect(click("query", { target: document })).toBe(false);
  expect(click("query", { currentTarget: null })).toBe(false);
});
