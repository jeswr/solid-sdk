// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRouteFocus } from "../src/shell/route-focus";

/** One app's shell: like the real one it is replaced, links and all, when the app changes. */
function Shell({ path, autofocus = false }: { path: string; autofocus?: boolean }) {
  useRouteFocus(path);
  return (
    <>
      <a href="/drive" onClick={(event) => event.preventDefault()}>
        Drive
      </a>
      <button type="button">Open</button>
      <main id="main-content" tabIndex={-1}>
        {/* biome-ignore lint/a11y/noAutofocus: the case under test. */}
        {autofocus && <input aria-label="Title" autoFocus />}
      </main>
    </>
  );
}
const show = (path: string, autofocus = false) => (
  <Shell key={path} path={path} autofocus={autofocus} />
);
const main = () => document.getElementById("main-content");

let view: ReturnType<typeof render>;
beforeEach(() => {
  view = render(show("/home"));
  fireEvent.pointerDown(document.body);
});
afterEach(cleanup);

it("moves focus to the new app's main area after a link is followed, without scrolling", () => {
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  const link = screen.getByRole("link", { name: "Drive" });
  link.focus();
  fireEvent.pointerDown(link);
  fireEvent.click(link);
  view.rerender(show("/drive"));
  expect(document.activeElement).toBe(main());
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  focus.mockRestore();
});
it("does the same after a keyboard shortcut", () => {
  fireEvent.keyDown(document.body, { key: "d" });
  view.rerender(show("/drive"));
  expect(document.activeElement).toBe(main());
});
it("never takes focus from an autofocused field", () => {
  fireEvent.keyDown(document.body, { key: "d" });
  view.rerender(show("/docs/new", true));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Title" }));
});
it("leaves focus alone after any other press, and on the first page", () => {
  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.body, { key: "d" });
  fireEvent.pointerDown(screen.getByRole("button", { name: "Open" }));
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  view.rerender(show("/drive"));
  expect(document.activeElement).toBe(document.body);
});
it("acts once per move: rendering the same page again changes nothing", () => {
  fireEvent.keyDown(document.body, { key: "d" });
  view.rerender(show("/drive"));
  main()?.blur();
  fireEvent.keyDown(document.body, { key: "x" });
  view.rerender(show("/drive"));
  expect(document.activeElement).toBe(document.body);
});
