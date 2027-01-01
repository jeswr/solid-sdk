// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// biome-ignore-all lint/style/noNonNullAssertion: DOM assertions establish the controls before use.
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ThreadRow } from "../src/apps/mail/lib/client";
import { ShortcutsProvider } from "../src/shell/shortcuts/provider";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  actions: { snooze: vi.fn(), forRows: vi.fn(), move: vi.fn(), deleteForever: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  usePathname: () => "/mail/inbox",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("../src/apps/mail/state/mail-context", () => ({
  useMail: () => ({ account: "imported" }),
  useMailActions: () => mocks.actions,
  useFolders: () => ({ status: "ready", data: [] }),
}));

import { localTime, presets } from "../src/apps/mail/components/snooze";
import { ThreadList } from "../src/apps/mail/components/thread-list";

const WIDTH = 300;
let rows: ThreadRow[];
let calm = true;
beforeEach(() => {
  vi.clearAllMocks();
  calm = true;
  rows = ["A", "B", "C"].map((name) => ({
    iri: `https://mail.example/${name}`,
    subject: name,
    participants: ["Noel Hart"],
    snippet: "Hello",
    latest: new Date("2026-03-22T08:45:00Z"),
    count: 1,
    unread: name === "A",
    starred: false,
    hasAttachment: false,
  }));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: WIDTH,
  } as DOMRect);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: query.includes("reduced-motion") && calm }) as MediaQueryList,
  );
});
afterEach(() => {
  document.documentElement.dir = "";
  vi.restoreAllMocks();
});
const list = (folder = "inbox", title = "Inbox") =>
  h(ShortcutsProvider, null, h(ThreadList, { rows, title, folder, refresh: vi.fn() }));
const rowOf = (host: Element, name: string) =>
  host.querySelector<HTMLElement>(`tr[data-thread="https://mail.example/${name}"]`)!;
const button = (host: Element, name: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

type Point = [x: number, y: number];
/** One touch event; the answer says whether the page may still scroll. */
async function touch(row: Element, type: string, ...points: Point[]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = points.map(([clientX, clientY]) => ({ clientX, clientY }));
  Object.assign(event, { touches, changedTouches: touches });
  await act(() => void row.querySelector("a")!.dispatchEvent(event));
  return !event.defaultPrevented;
}
async function swipe(row: Element, across: number, down = 0, from = 150) {
  await touch(row, "touchstart", [from, 100]);
  await touch(row, "touchmove", [from + across / 2, 100 + down / 2]);
  const scrolls = await touch(row, "touchmove", [from + across, 100 + down]);
  await touch(row, "touchend");
  await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  return scrolls;
}
const hint = (host: Element) => host.querySelector<HTMLElement>(".mail-row-swipe");

it("archives a row swiped right and deletes one swiped left", async () => {
  const { host } = await mount(list());
  expect(await swipe(rowOf(host, "B"), 120)).toBe(false);
  expect(mocks.actions.move).toHaveBeenLastCalledWith([rows[1]], "archive", "inbox");
  // The next row has the focus, so the keys go on from there.
  expect(document.activeElement).toBe(rowOf(host, "C"));
  await swipe(rowOf(host, "A"), -120);
  expect(mocks.actions.move).toHaveBeenLastCalledWith([rows[0]], "trash", "inbox");
  expect(hint(host)).toBeNull();
  expect(rowOf(host, "A").style.transform).toBe("");
});
it("says what a swipe will do while the row follows the finger, and springs back if it is short", async () => {
  const { host } = await mount(list());
  const row = rowOf(host, "A");
  await touch(row, "touchstart", [150, 100]);
  await touch(row, "touchmove", [200, 102]);
  expect(row.style.transform).toBe("translateX(50px)");
  expect(hint(host)?.textContent).toBe("Archive");
  expect(row.querySelectorAll(":scope > td")).toHaveLength(4);
  expect(row.querySelector(".mail-row-meta .mail-row-quick")).not.toBeNull();
  expect(hint(host)?.closest("td")).toBe(row.querySelector(".mail-row-meta"));
  expect(row.dataset.swipeFar).toBeUndefined();
  await touch(row, "touchmove", [30, 102]);
  expect(hint(host)?.textContent).toBe("Delete");
  expect(row.dataset.swipeFar).toBe("true");
  await touch(row, "touchmove", [120, 102]);
  await touch(row, "touchend");
  expect(mocks.actions.move).not.toHaveBeenCalled();
  expect(hint(host)).toBeNull();
  expect(row.style.transform).toBe("");
});
it("doesn't open the conversation with the finger that swiped", async () => {
  const { host } = await mount(list());
  const link = () => rowOf(host, "A").querySelector("a")!;
  const opens = () =>
    link().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  await swipe(rowOf(host, "A"), 40);
  expect(opens()).toBe(false);
  const later = Date.now() + 1000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  let went = false;
  await act(() => {
    went = opens();
  });
  expect(went).toBe(true);
});
it("leaves scrolling, the screen's edges and a second finger alone", async () => {
  const { host } = await mount(list());
  const row = rowOf(host, "A");
  expect(await swipe(row, 120, 130)).toBe(true);
  expect(await swipe(row, 200, 0, 20)).toBe(true);
  expect(await swipe(row, -200, 0, window.innerWidth - 10)).toBe(true);
  await touch(row, "touchstart", [150, 100]);
  await touch(row, "touchmove", [290, 100]);
  await touch(row, "touchstart", [290, 100], [200, 100]);
  await touch(row, "touchend");
  // Nor one that the system took over, for a call or its own gesture.
  await touch(row, "touchstart", [150, 100]);
  await touch(row, "touchmove", [290, 100]);
  await touch(row, "touchcancel");
  expect(mocks.actions.move).not.toHaveBeenCalled();
  expect(row.style.transform).toBe("");
  // And the next one works again.
  await swipe(row, 120);
  expect(mocks.actions.move).toHaveBeenCalledOnce();
});
it("follows the reading direction on a right-to-left page", async () => {
  document.documentElement.dir = "rtl";
  const { host } = await mount(list());
  await swipe(rowOf(host, "A"), -120);
  expect(mocks.actions.move).toHaveBeenLastCalledWith([rows[0]], "archive", "inbox");
  await swipe(rowOf(host, "A"), 120);
  expect(mocks.actions.move).toHaveBeenLastCalledWith([rows[0]], "trash", "inbox");
});
it.each(["trash", "spam"])("only brings mail back from %s", async (folder) => {
  const { host } = await mount(list(folder, folder));
  await swipe(rowOf(host, "A"), -200);
  expect(mocks.actions.move).not.toHaveBeenCalled();
  await swipe(rowOf(host, "A"), 200);
  expect(mocks.actions.move).toHaveBeenCalledExactlyOnceWith([rows[0]], "inbox", folder);
});
it("glides out before it acts, and still acts if the list goes first", async () => {
  calm = false;
  const view = await mount(list());
  const row = rowOf(view.host, "A");
  await touch(row, "touchstart", [150, 100]);
  await touch(row, "touchmove", [290, 100]);
  await touch(row, "touchend");
  expect(row.style.transform).toBe("translateX(100%)");
  expect(mocks.actions.move).not.toHaveBeenCalled();
  await view.render(null);
  expect(mocks.actions.move).toHaveBeenCalledOnce();
});
it("files one row from its own buttons and keeps the other ticks", async () => {
  const { host } = await mount(list());
  await click(rowOf(host, "C").querySelector("input")!);
  await click(button(host, "Archive: B")!);
  expect(mocks.actions.move).toHaveBeenLastCalledWith([rows[1]], "archive", "inbox");
  expect(rowOf(host, "C").getAttribute("aria-selected")).toBe("true");
  await click(button(host, "Delete: A")!);
  expect(mocks.actions.move).toHaveBeenLastCalledWith([rows[0]], "trash", "inbox");
  await click(button(host, "Mark read: A")!);
  expect(mocks.actions.forRows).toHaveBeenLastCalledWith([rows[0]], "read", true);
  await click(button(host, "Mark unread: B")!);
  expect(mocks.actions.forRows).toHaveBeenLastCalledWith([rows[1]], "read", false);
  expect(mocks.push).not.toHaveBeenCalled();
});
it("puts the buttons of only the active row in the Tab order", async () => {
  const { host } = await mount(list());
  const stops = (name: string) =>
    [...rowOf(host, name).querySelectorAll<HTMLElement>(".mail-row-quick button")].map(
      (each) => each.tabIndex,
    );
  expect(
    [...rowOf(host, "A").querySelectorAll(".mail-row-quick button")].map((control) =>
      control.getAttribute("aria-label"),
    ),
  ).toEqual(["Snooze: A", "Archive: A", "Delete: A", "Mark read: A"]);
  expect([stops("A"), stops("B")]).toEqual([
    [0, 0, 0, 0],
    [-1, -1, -1, -1],
  ]);
  await act(() => rowOf(host, "B").focus());
  expect([stops("A"), stops("B")]).toEqual([
    [-1, -1, -1, -1],
    [0, 0, 0, 0],
  ]);
});
it("asks before a row's Delete for good, and offers the way back", async () => {
  const { host } = await mount(list("spam", "Spam"));
  expect(button(host, "Archive: A")).toBeNull();
  await click(button(host, "Not spam: A")!);
  expect(mocks.actions.move).toHaveBeenCalledExactlyOnceWith([rows[0]], "inbox", "spam");
  await click(button(host, "Delete for good: B")!);
  expect(mocks.actions.deleteForever).not.toHaveBeenCalled();
  const confirm = [...document.querySelectorAll('[role="alertdialog"] button')].at(-1)!;
  await click(confirm);
  expect(mocks.actions.deleteForever).toHaveBeenCalledExactlyOnceWith([rows[1]], "spam");
});
it("offers archived mail its way back to the Inbox", async () => {
  const { host } = await mount(list("archive", "Archive"));
  expect(button(host, "Move to Inbox: A")).not.toBeNull();
  await swipe(rowOf(host, "A"), 200);
  expect(mocks.actions.move).toHaveBeenLastCalledWith([rows[0]], "inbox", "archive");
});

it("leaves Drafts to the editor, including swipes, row actions and filing keys", async () => {
  const { host } = await mount(list("drafts", "Drafts"));
  const row = rowOf(host, "A");
  await act(() => row.focus());
  for (const command of ["x", "#", "Delete", "e", "!", "s", "I", "U"])
    await key(row, command, command === "I" || command === "U");
  expect(await swipe(row, 150)).toBe(true);
  expect(await swipe(row, -150)).toBe(true);
  expect(mocks.actions.move).not.toHaveBeenCalled();
  expect(mocks.actions.forRows).not.toHaveBeenCalled();
  expect(host.querySelector(".mail-row-quick, input, .mail-row-star button")).toBeNull();
  expect(button(host, "Delete")).toBeNull();
  await key(row, "j");
  expect(document.activeElement).toBe(rowOf(host, "B"));
  await key(rowOf(host, "B"), "Enter");
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("/mail/t/"));
});

const picker = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const pick = (name: string) =>
  [...picker().querySelectorAll("button")].find((b) => b.textContent?.startsWith(name))!;
it("offers all four times from the row and the b key, with no change to read state", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 2, 27, 10));
  try {
    const { host } = await mount(list());
    await click(button(host, "Snooze: B")!);
    expect(
      [...picker().querySelectorAll(".mail-preset")].map((b) => b.firstChild?.textContent),
    ).toEqual(["Later today", "Tomorrow", "This weekend", "Next week"]);
    await click(pick("Cancel"));
    expect(mocks.actions.snooze).not.toHaveBeenCalled();
    await key(rowOf(host, "B"), "b");
    await click(pick("Tomorrow"));
    expect(mocks.actions.snooze).toHaveBeenCalledExactlyOnceWith(
      [rows[1]],
      new Date(2027, 2, 28, 9),
    );
    expect(mocks.actions.forRows).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
it("keeps the selected Inbox messages while new mail updates the list under the chooser", async () => {
  rows = rows.map((row) => ({ ...row, inboxMessages: [`${row.iri}/first`] }));
  const selected = rows.slice(0, 2);
  const view = await mount(list());
  for (const name of ["A", "B"]) await click(rowOf(view.host, name).querySelector("input")!);
  await click(button(view.host, "Snooze")!);
  rows = rows.map((row) => ({
    ...row,
    count: 2,
    inboxMessages: [`${row.iri}/first`, `${row.iri}/reply`],
  }));
  await view.render(list());
  await click(pick("Tomorrow"));
  expect(mocks.actions.snooze).toHaveBeenCalledExactlyOnceWith(selected, expect.any(Date));
});
it("offers a selection via right click, with a way to remove its return time", async () => {
  for (const row of rows) row.snoozedUntil = new Date(Date.now() + 3600000);
  const { host } = await mount(list("snoozed", "Snoozed"));
  const row = (name: string) => rowOf(host, name);
  for (const name of ["A", "B"]) await click(row(name).querySelector("input")!);
  expect(button(host, "Change snooze time")).toBeTruthy();
  const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  await act(() => row("B").querySelector("a")!.dispatchEvent(menu));
  expect(menu.defaultPrevented).toBe(true);
  await click(pick("Unsnooze"));
  expect(mocks.actions.snooze).toHaveBeenCalledExactlyOnceWith(rows.slice(0, 2), null);
});
it("opens on a steady long press without a following click or interfering with a swipe", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const { host } = await mount(list());
    const link = rowOf(host, "B").querySelector("a")!;
    const fire = (kind: string, x: number) =>
      act(() =>
        link.dispatchEvent(
          Object.assign(new Event(kind, { bubbles: true }), {
            isPrimary: true,
            pointerType: "touch",
            clientX: x,
            clientY: 20,
          }),
        ),
      );
    await fire("pointerdown", 80);
    await fire("pointermove", 110);
    await act(() => vi.advanceTimersByTime(600));
    expect(picker()).toBeNull();
    const release = () =>
      link.dispatchEvent(new Event("touchend", { bubbles: true, cancelable: true }));
    expect(release()).toBe(true);
    await fire("pointerdown", 80);
    await fire("pointermove", 83);
    await act(() => vi.advanceTimersByTime(600));
    expect(picker()).toBeTruthy();
    await fire("pointerup", 84);
    expect(release()).toBe(false);
    const clicked = new MouseEvent("click", { detail: 1, bubbles: true, cancelable: true });
    await act(() => link.dispatchEvent(clicked));
    expect(clicked.defaultPrevented).toBe(true);
    await click(pick("Next week"));
    expect(mocks.actions.snooze).toHaveBeenCalledWith([rows[1]], expect.any(Date));
  } finally {
    vi.useRealTimers();
  }
});
it("requires a future local date and time, and refuses the hour skipped in spring", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 2, 27, 10));
  try {
    const { host } = await mount(list());
    await click(button(host, "Snooze: A")!);
    const field = picker().querySelector("input")!;
    const submit = async (value: string) => {
      await act(() => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
          field,
          value,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() =>
        field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
      );
    };
    await submit("tomorrow");
    expect(picker().textContent).toContain("Include a date and time");
    await submit("yesterday 10am");
    expect(picker().textContent).toContain("future");
    await submit("tomorrow 1:30am");
    expect(picker().textContent).toContain("clocks change");
    expect(mocks.actions.snooze).not.toHaveBeenCalled();
    await submit("tomorrow 5pm");
    expect(mocks.actions.snooze).toHaveBeenCalledExactlyOnceWith(
      [rows[0]],
      new Date("2027-03-28T16:00:00Z"),
    );
  } finally {
    vi.useRealTimers();
  }
});

it("offers the current time when changing one snooze and closes on Escape without saving", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 9, 25, 8));
  try {
    const first = rows[0]!;
    first.snoozedUntil = new Date(2027, 9, 31, 10, 45);
    const { host } = await mount(list("snoozed", "Snoozed"));
    await click(button(host, "Change snooze time: A")!);
    expect(picker().textContent).toContain("Back in the Inbox on");
    expect(picker().querySelector("input")?.value).toContain("10:45");
    await key(picker(), "Escape");
    expect(picker()).toBeNull();
    expect(mocks.actions.snooze).not.toHaveBeenCalled();
    const nextMonday = presets(new Date()).find((option) => option.name === "Next week");
    expect(nextMonday?.date).toEqual(new Date(2027, 10, 1, 9));
    expect(localTime("bad date")).toBeNull();
    expect(localTime("2027-10-31T01:30:00.000Z")?.toISOString()).toBe("2027-10-31T00:30:00.000Z");
  } finally {
    vi.useRealTimers();
  }
});
