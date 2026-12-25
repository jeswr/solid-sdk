// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepFocus, movedOn, pageMoved } from "../src/shell/focus-keeper";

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
  // Browsers drop focus from a disabled control; jsdom does not, nor lets it be blurred then.
  button.blur();
  button.disabled = true;
  expect(focused()).toBe("BODY");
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
it.each([
  ["to the next one on coming back when the item is gone", ["row-b"], "open-c"],
  ["to the heading when its neighbours are gone too", ["row-a", "row-b", "row-c"], "title"],
])("goes %s", async (_, gone, expected) => {
  const list = get("main-content").innerHTML;
  get("open-b").focus();
  go("/drive/f/b");
  draw(`<h1 id="title">Harbour Map</h1><a id="back" href="/drive">Back</a>`);
  await settle();
  get("back").focus();
  go("/drive");
  draw(list);
  for (const id of gone) get(id).remove();
  await settle(2_300);
  expect(focused()).toBe(expected);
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

/** Rows whose only control acts at once, as in a group's members or a message's attachments. */
const removable = (tag: string) =>
  draw(
    `<h1 id="title">Members</h1><div id="rows">${["x", "y", "z"]
      .map(
        (name) => `<${tag} id="row-${name}">${name}<button id="${name}">Remove</button></${tag}>`,
      )
      .join("")}</div>`,
  );
it("reads out the next row where Remove is all there is, so a second Enter removes nobody", async () => {
  removable("li");
  get("x").focus();
  get("row-x").remove();
  await settle();
  expect(focused()).toBe("row-y");
  get("title").tabIndex = -1;
  get("title").focus();
  expect(get("row-y").hasAttribute("tabindex")).toBe(false);
});
it("does not take another item's Remove for the one that went, in a list without rows", async () => {
  removable("div");
  get("x").focus();
  get("row-x").remove();
  await settle();
  expect(focused()).toBe("title");
});
it("does not take the page back to a row that went after the person scrolled on", async () => {
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  fireEvent.keyDown(document.body, { key: "Tab" });
  get("more-b").focus();
  fireEvent.wheel(document.body);
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("more-c");
  expect(scroll).not.toHaveBeenCalled();
  fireEvent.keyDown(get("more-c"), { key: "Enter" });
  get("row-c").remove();
  await settle();
  expect(focused()).toBe("more-a");
  expect(scroll).toHaveBeenCalledTimes(1);
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});
it("leaves alone who let go of something that goes away later", async () => {
  get("more-b").focus();
  get("more-b").blur();
  await settle(2_000);
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("BODY");
});
it("leaves alone who pressed an empty part of the page", async () => {
  get("more-b").focus();
  get("more-b").blur();
  fireEvent.pointerDown(document.body);
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("BODY");
});
it("moves from the heading of a loading page to the real one", async () => {
  draw(`<h1 id="loading" tabindex="-1">Opening Money</h1>`);
  get("loading").focus();
  draw(`<button id="import">Import</button><h1 id="title">Money</h1>`);
  await settle();
  expect(focused()).toBe("title");
});
it("goes to the heading when a link, not Back, leads to a page seen before", async () => {
  const drive = get("main-content").innerHTML;
  get("open-b").focus();
  go("/tasks");
  draw(`<h1 id="tasks">Tasks</h1>`);
  pageMoved();
  await settle();
  get("rail").focus();
  go("/drive");
  draw(drive);
  fireEvent.click(get("rail"));
  (document.activeElement as HTMLElement).blur();
  pageMoved();
  expect(focused()).toBe("title");
});
it("and to the item when it is Back, from another app too", async () => {
  const drive = get("main-content").innerHTML;
  get("open-b").focus();
  go("/tasks");
  draw(`<h1 id="tasks">Tasks</h1>`);
  await settle();
  expect(focused()).toBe("tasks");
  go("/drive");
  fireEvent.popState(window);
  draw(drive);
  await settle();
  expect(focused()).toBe("open-b");
});
it("gives focus back on a page that never stops changing", async () => {
  get("new").focus();
  const box = dialog();
  get("ok").focus();
  box.remove();
  for (let at = 0; at < 5; at++) {
    get("rail").textContent = `Home ${at}`;
    await settle(20);
  }
  expect(focused()).toBe("new");
});
it("keeps to the list when the row had put itself in the address", async () => {
  get("more-b").focus();
  go("/drive?selected=b");
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("more-c");
});
it("does not take a heading in an editor for the page's", async () => {
  draw(`<div contenteditable="true"><h1 id="written">My words</h1></div><h1 id="title">Page</h1>`);
  fireEvent.keyDown(document.body, { key: "d" });
  go("/publish");
  pageMoved();
  expect(focused()).toBe("title");
});
it("does not take a renumbered Remove for the one that went", async () => {
  const pictures = (left: number) =>
    Array.from(
      { length: left },
      (_, at) =>
        `<li id="picture-${at}"><button aria-label="Remove image ${at + 1}"></button></li>`,
    ).join("");
  draw(`<h1 id="title">Note</h1><ul id="pictures">${pictures(3)}</ul>`);
  document.querySelector<HTMLElement>("#pictures button")?.focus();
  get("pictures").innerHTML = pictures(2);
  await settle();
  expect(focused()).toBe("picture-0");
});
it("gives focus back once a whole form is no longer busy", async () => {
  draw(
    `<h1 id="title">Group</h1><fieldset id="form"><input id="name"><button id="save">Save</button></fieldset>`,
  );
  const [form, save] = [get("form") as HTMLFieldSetElement, get("save") as HTMLButtonElement];
  const busy = async (after: () => void = () => {}) => {
    save.focus();
    // jsdom only drops focus from a control that is not disabled yet.
    save.blur();
    form.disabled = true;
    expect(focused()).toBe("BODY");
    await settle();
    form.disabled = false;
    after();
    await settle();
  };
  await busy();
  expect(focused()).toBe("save");
  // Saved: there is nothing more to save.
  await busy(() => {
    save.disabled = true;
  });
  expect(focused()).toBe("name");
});
it("leaves the page where Page Down took it", async () => {
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  get("more-b").focus();
  fireEvent.keyDown(get("more-b"), { key: "PageDown" });
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("more-c");
  expect(scroll).not.toHaveBeenCalled();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});
it("gives focus back to what opened a dialog when the page's address settled in between", async () => {
  history.replaceState(null, "", "/calendar");
  draw(`<h1 id="title">Week</h1><button id="create">Create calendar</button>`);
  get("create").focus();
  history.replaceState(null, "", "/calendar/week");
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><input id="name"></div>`,
  );
  get("name").focus();
  get("dialog").remove();
  await settle();
  expect(focused()).toBe("create");
});
it("goes to the next row when the item that was open beside the list is deleted", async () => {
  history.replaceState(null, "", "/tasks");
  get("open-b").focus();
  const table = get("row-b").parentElement as HTMLElement;
  history.pushState(null, "", "/tasks?task=b");
  table
    .closest("main")
    ?.insertAdjacentHTML(
      "beforeend",
      `<section id="detail"><button id="delete">Delete</button></section>`,
    );
  get("delete").focus();
  history.pushState(null, "", "/tasks");
  get("detail").remove();
  get("row-b").remove();
  await settle();
  expect(get("row-c").contains(document.activeElement)).toBe(true);
});
it("does not land on a tick in the next row, which Space would change", async () => {
  draw(
    `<h1 id="title">Notes</h1><ul>${["a", "b"]
      .map(
        (name) =>
          `<li id="card-${name}"><input type="checkbox" id="tick-${name}"><button id="body-${name}">Note ${name}</button></li>`,
      )
      .join("")}</ul>`,
  );
  get("body-a").focus();
  get("card-a").remove();
  await settle();
  expect(focused()).toBe("card-b");
});
it("goes Back to the item, not to the whole page or a button that stayed", async () => {
  get("main-content").focus();
  get("new").focus();
  get("open-b").focus();
  const list = get("list").outerHTML;
  go("/drive/f/b");
  get("list").outerHTML = `<p id="file">File</p>`;
  get("title").focus();
  history.replaceState(null, "", "/drive");
  window.dispatchEvent(new PopStateEvent("popstate"));
  get("title").blur();
  get("file").outerHTML = list;
  fireEvent.keyDown(document.body, { key: "ArrowLeft", altKey: true });
  pageMoved();
  await settle();
  expect(focused()).toBe("open-b");
});
it("finds the item again when closing it draws the list anew", async () => {
  get("open-b").focus();
  go("/drive?item=b");
  get("main-content").insertAdjacentHTML(
    "beforeend",
    `<section id="detail"><button id="close">Close</button></section>`,
  );
  get("close").focus();
  go("/drive");
  const list = get("list").outerHTML;
  get("detail").remove();
  get("list").outerHTML = list;
  await settle();
  expect(focused()).toBe("open-b");
});
it("goes to the next row when a dialog with its own address deletes the item", async () => {
  get("open-b").focus();
  go("/drive?item=b");
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><button id="delete">Delete</button></div>`,
  );
  get("delete").focus();
  go("/drive");
  get("dialog").remove();
  get("row-b").remove();
  await settle();
  expect(focused()).toBe("open-c");
});
it("gives focus back to a button that was away while its dialog was open", async () => {
  const plus = `<button id="plus" aria-label="New trip"></button>`;
  draw(
    `<h1 id="title">Trips</h1>${plus}<section id="messages" tabindex="-1" aria-live="polite"></section>`,
  );
  get("plus").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><input id="name"></div>`,
  );
  get("name").focus();
  get("plus").remove();
  await settle();
  get("dialog").remove();
  get("title").insertAdjacentHTML("afterend", plus);
  await settle();
  expect(focused()).toBe("plus");
  get("plus").remove();
  await settle();
  // Never where messages appear.
  expect(focused()).toBe("title");
});
it("returns to the button in a drawer when the dialog it opened closes", async () => {
  // Radix gives focus to the drawer itself then, and the next Tab began at its top.
  draw(`<h1>Contacts</h1>`);
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="drawer" tabindex="-1"><a href="/contacts" id="all">All</a><button id="new">New label</button></div>`,
  );
  get("all").focus();
  get("new").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><input id="name"></div>`,
  );
  get("name").focus();
  get("dialog").remove();
  get("drawer").focus();
  await settle();
  expect(focused()).toBe("new");
});
it("returns to the button when the page settled on its full address under the dialog", async () => {
  // As /calendar does on /calendar/week. The heading had focus then.
  history.replaceState(null, "", "/calendar");
  draw(`<h1 id="title">Calendar</h1><button id="new">Create calendar</button>`);
  get("new").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><input id="name"></div>`,
  );
  get("name").focus();
  history.replaceState(null, "", "/calendar/week");
  get("name").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  get("dialog").remove();
  await settle();
  expect(focused()).toBe("new");
});

it("goes to the neighbour, not to the first of several alike, when a dialog deletes one", async () => {
  const card = (id: string) =>
    `<div id="${id}"><button id="${id}-menu" aria-haspopup="menu" aria-label="More actions"></button></div>`;
  draw(`<h1>Cards</h1><div>${["a", "b", "c", "d"].map(card).join("")}</div>`);
  get("c-menu").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><button id="yes">Delete</button></div>`,
  );
  get("yes").focus();
  get("dialog").remove();
  get("c").remove();
  await settle();
  expect(focused()).toBe("d-menu");
});
it("returns to the button after Cancel too when the page settled under the dialog", async () => {
  history.replaceState(null, "", "/calendar");
  draw(`<h1 id="title">Calendar</h1><button id="new">Create calendar</button>`);
  get("new").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><input id="name"><button id="cancel">Cancel</button></div>`,
  );
  get("name").focus();
  history.replaceState(null, "", "/calendar/week");
  get("name").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  get("cancel").focus();
  get("dialog").remove();
  await settle();
  expect(focused()).toBe("new");
});
it("leaves focus on a panel that the app chose", async () => {
  draw(
    `<h1>Tasks</h1><ul><li id="one"><a href="/1" id="first">One</a></li><li><a href="/2" id="second">Two</a></li></ul>`,
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="panel" tabindex="-1"><input id="note"></div>`,
  );
  get("note").focus();
  get("first").focus();
  get("one").remove();
  get("panel").focus();
  await settle();
  expect(focused()).toBe("panel");
});

it("goes on from the next row when an item opened from a list is deleted on a phone", async () => {
  // The list makes way for the item there, so nothing of it is left to go by.
  const list = (names: string[]) =>
    `<ul>${names.map((name) => `<li id="row-${name}"><button id="${name}">${name}</button></li>`).join("")}</ul>`;
  go("/places?view=list");
  draw(list(["fern", "garden", "harbour"]));
  get("garden").focus();
  go("/places?view=list&place=garden");
  draw(`<h1 id="title" tabindex="-1">garden</h1><button id="delete">Delete</button>`);
  get("delete").focus();
  go("/places?view=list");
  draw(list(["fern", "harbour"]));
  await settle(600);
  expect(focused()).toBe("row-harbour");
});

it("does better than the page as a whole, which a closing pane falls back on", async () => {
  get("open-b").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="pane"><button id="remove">Delete</button></div>`,
  );
  get("remove").focus();
  get("row-b").remove();
  get("pane").remove();
  get("main-content").focus();
  await settle();
  expect(focused()).toBe("open-c");
  // A press on an empty part of the page is a choice.
  get("row-c").remove();
  fireEvent.pointerDown(get("main-content"));
  get("main-content").focus();
  await settle();
  expect(focused()).toBe("main-content");
});

it.each([
  ["renamed", ["fern", "grove", "harbour"], "row-grove"],
  ["renamed and the next one has gone", ["fern", "grove"], "row-fern"],
])("on a phone, goes to the item or beside it when it was %s", async (_, names, expected) => {
  const list = (names: string[]) =>
    `<ul>${names.map((name) => `<li id="row-${name}"><button id="${name}">${name}</button></li>`).join("")}</ul>`;
  go("/places?view=list");
  draw(list(["fern", "garden", "harbour"]));
  get("garden").focus();
  go("/places?view=list&place=garden");
  draw(`<h1 id="title" tabindex="-1">garden</h1><button id="edit">Edit</button>`);
  get("edit").focus();
  go("/places?view=list");
  draw(list(names));
  await settle(600);
  expect(focused()).toBe(expected);
});
it("waits for the item's own row when the rows come one after another", async () => {
  const main = get("main-content").innerHTML;
  get("open-b").focus();
  go("/drive/f/b");
  draw(`<h1 id="title">Harbour Map</h1><a id="back" href="/drive">Back</a>`);
  await settle();
  get("back").focus();
  go("/drive");
  draw(main);
  const row = get("row-b");
  row.remove();
  await settle(200);
  get("row-a").after(row);
  await settle(200);
  expect(focused()).toBe("open-b");
});
it("stays on the page as a whole when there is nothing better yet", async () => {
  // Opening someone else's chat room shows only its outline at first.
  draw(`<button id="open">Open</button>`);
  get("open").focus();
  draw("<p>Loading</p>");
  get("main-content").focus();
  await settle(600);
  expect(focused()).toBe("main-content");
});
it("returns to the opener when its list was drawn again under the dialog", async () => {
  get("open-b").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><input id="name"></div>`,
  );
  get("name").focus();
  get("list").replaceWith(get("list").cloneNode(true));
  await settle();
  get("dialog").remove();
  await settle();
  expect(focused()).toBe("open-b");
});
it("finds the place in a drawer when a menu and its dialog close together over it", async () => {
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="drawer" tabindex="-1"><ul><li id="x"><button id="more-x" aria-haspopup="menu">X</button></li><li><button id="more-y" aria-haspopup="menu">Y</button></li></ul></div>
     <div role="menu" id="menu"><button id="item">Delete</button></div>`,
  );
  get("more-x").focus();
  get("item").focus();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div role="dialog" id="dialog"><button id="yes">Delete</button></div>`,
  );
  get("yes").focus();
  for (const id of ["x", "menu", "dialog"]) get(id).remove();
  get("drawer").focus();
  await settle();
  expect(focused()).toBe("more-y");
});

it("tells an app that shows its own place later whether the person has moved on since", async () => {
  expect(movedOn()).toBe(false);
  get("open-b").focus();
  expect(movedOn()).toBe(true);
  // The page has its heading at once. What was saved is drawn only when the data has come.
  fireEvent.keyDown(get("open-b"), { key: "Enter" });
  go("/calendar/week");
  get("list").remove();
  pageMoved();
  expect(focused()).toBe("title");
  expect(movedOn()).toBe(false);
  // Tab: the person goes on from there.
  fireEvent.keyDown(get("title"), { key: "Tab" });
  expect(movedOn()).toBe(true);
});
