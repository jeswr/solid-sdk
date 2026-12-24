// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepFocus, pageMoved } from "../src/shell/focus-keeper";

let stop: () => void;
const get = (id: string) => document.getElementById(id) as HTMLElement;
const focused = () => document.activeElement?.id || document.activeElement?.tagName;
/** Lets the removal be noticed and the keeper settle. */
const settle = (ms = 60) => vi.advanceTimersByTimeAsync(ms);
const go = (url: string) => history.pushState(null, "", url);

beforeEach(() => {
  vi.useFakeTimers();
  go("/drive");
  document.body.innerHTML = `
    <nav><a id="rail" href="/home">Home</a></nav>
    <main id="main-content" tabindex="-1">
      <h1 id="title">My Drive</h1>
      <button id="new">New</button>
      <ul id="list">
        ${["a", "b", "c"]
          .map(
            (name) => `<li id="row-${name}">
              <a id="open-${name}" href="/drive/f/${name}">File ${name}</a>
              <button id="more-${name}" aria-haspopup="menu">More for ${name}</button>
              <button id="delete-${name}">Delete ${name}</button>
            </li>`,
          )
          .join("")}
      </ul>
    </main>`;
  stop = keepFocus();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

it("moves to the same menu in the next row when the focused row goes, then to the previous", async () => {
  get("more-b").focus();
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("more-c");
  get("row-c").remove();
  await settle();
  expect(focused()).toBe("more-a");
});
it("never lands on another row's Delete, which a second Enter would press", async () => {
  get("delete-b").focus();
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("open-c");
});
it("focuses the next row itself when rows are what has focus", async () => {
  for (const name of ["a", "b", "c"]) get(`row-${name}`).tabIndex = -1;
  get("row-c").focus();
  get("row-c").remove();
  await settle();
  expect(focused()).toBe("row-b");
});
it("leaves a list that is now empty for what is beside it", async () => {
  get("row-a").remove();
  get("row-c").remove();
  get("more-b").focus();
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("new");
});
it("finds the same control when the list was drawn again", async () => {
  get("more-b").focus();
  const html = get("list").innerHTML;
  get("list").innerHTML = html;
  await settle();
  expect(focused()).toBe("more-b");
});
it("uses the rows that replaced the old ones", async () => {
  get("more-b").focus();
  const kept = get("list").innerHTML.replace(/<li id="row-b">[\s\S]*?<\/li>/, "");
  get("list").innerHTML = kept;
  await settle();
  expect(focused()).toBe("more-a");
});
it("lets an app that moves focus itself win", async () => {
  get("more-b").focus();
  get("row-b").remove();
  get("new").focus();
  await settle();
  expect(focused()).toBe("new");
});

const dialog = (html = `<button id="ok">OK</button>`, role = "dialog") => {
  const el = document.createElement("div");
  el.setAttribute("role", role);
  el.tabIndex = -1;
  el.innerHTML = html;
  document.body.append(el);
  return el;
};
it("returns to what opened a dialog, through the menu it was chosen from", async () => {
  get("more-b").focus();
  const menu = dialog(`<div id="item" role="menuitem" tabindex="-1">Rename</div>`, "menu");
  get("item").focus();
  const box = dialog();
  menu.remove();
  get("ok").focus();
  await settle();
  box.remove();
  await settle();
  expect(focused()).toBe("more-b");
});
it("goes to the neighbour when the row went while its dialog was open", async () => {
  get("more-b").focus();
  const box = dialog();
  get("ok").focus();
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("ok");
  box.remove();
  await settle();
  expect(focused()).toBe("more-c");
});
it("stays inside an open dialog, also when the dialog took focus itself", async () => {
  get("new").focus();
  const box = dialog(`<button id="previous">Previous</button><button id="next">Next</button>`);
  get("next").focus();
  get("next").remove();
  box.focus();
  await settle();
  expect(focused()).toBe("previous");
});
it("does not go to another message after answering one", async () => {
  get("new").focus();
  const toasts = document.createElement("ol");
  toasts.dataset.sonnerToaster = "";
  toasts.innerHTML = `<li id="one"><button id="undo">Undo</button></li><li><button>Undo</button></li>`;
  document.body.append(toasts);
  get("undo").focus();
  get("one").remove();
  await settle();
  expect(focused()).toBe("new");
});
it("skips what is hidden, inert or disabled", async () => {
  get("rail").focus();
  get("new").focus();
  const box = dialog();
  get("ok").focus();
  (get("new") as HTMLButtonElement).disabled = true;
  box.remove();
  await settle();
  expect(focused()).toBe("rail");
});
it("gives focus back to a control that was only busy", async () => {
  const button = get("new") as HTMLButtonElement;
  button.focus();
  button.disabled = true;
  // Browsers drop focus from a disabled control; jsdom does not.
  button.blur();
  await settle();
  button.disabled = false;
  await settle();
  expect(focused()).toBe("new");
});
it("does not raise a phone's keyboard", async () => {
  get("rail").focus();
  get("new").insertAdjacentHTML("afterend", `<input id="field">`);
  get("field").focus();
  const box = dialog();
  get("ok").focus();
  fireEvent(
    get("ok"),
    Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType: "touch" }),
  );
  box.remove();
  await settle();
  expect(focused()).toBe("rail");
});

/** What an app draws at another address. */
const draw = (html: string) => {
  get("main-content").innerHTML = html;
};
it("lands on the heading of a page that opened over the focused link", async () => {
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  get("open-b").focus();
  go("/drive/f/b");
  draw(`<h1 id="title">Harbour Map</h1><a href="/drive">Back</a>`);
  await settle();
  expect(focused()).toBe("title");
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  focus.mockRestore();
});
it("waits for the heading, and settles for the main area", async () => {
  get("open-b").focus();
  go("/drive?item=b");
  draw("Loading");
  await settle();
  expect(focused()).toBe("BODY");
  draw(`<h1 id="title">Harbour Map</h1>`);
  await settle(100);
  expect(focused()).toBe("title");
  go("/drive?item=c");
  draw("Loading");
  await settle(2_300);
  expect(focused()).toBe("main-content");
});
it("returns to the item on coming back, once the list is drawn", async () => {
  const list = get("main-content").innerHTML;
  get("open-b").focus();
  go("/drive/f/b");
  draw(`<h1 id="title">Harbour Map</h1><a id="back" href="/drive">Back</a>`);
  await settle();
  get("back").focus();
  go("/drive");
  draw(`<h1>My Drive</h1>`);
  await settle(300);
  expect(focused()).toBe("BODY");
  draw(list);
  await settle(100);
  expect(focused()).toBe("open-b");
});
it("goes to the heading on coming back when the item is gone", async () => {
  const list = get("main-content").innerHTML;
  get("open-b").focus();
  go("/drive/f/b");
  draw(`<h1 id="title">Harbour Map</h1><a id="back" href="/drive">Back</a>`);
  await settle();
  get("back").focus();
  go("/drive");
  draw(list);
  get("row-b").remove();
  await settle(2_300);
  expect(focused()).toBe("title");
});
it("goes to the heading when a shortcut or a link moved the page with nothing focused", async () => {
  fireEvent.keyDown(document.body, { key: "d" });
  go("/tasks");
  pageMoved();
  expect(focused()).toBe("title");
});
it("leaves focus alone after a press elsewhere, on the same page, and once stopped", () => {
  fireEvent.keyDown(document.body, { key: "d" });
  pageMoved();
  expect(focused()).toBe("BODY");
  fireEvent.pointerDown(get("new"));
  fireEvent.click(get("new"));
  go("/tasks");
  pageMoved();
  expect(focused()).toBe("BODY");
  fireEvent.click(get("rail"));
  stop();
  go("/home");
  pageMoved();
  expect(focused()).toBe("BODY");
});
it("never takes focus from an autofocused field", () => {
  fireEvent.keyDown(document.body, { key: "d" });
  go("/docs/new");
  draw(`<h1>New</h1><input id="name">`);
  get("name").focus();
  pageMoved();
  expect(focused()).toBe("name");
});
