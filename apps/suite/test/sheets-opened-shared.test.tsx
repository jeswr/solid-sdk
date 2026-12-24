// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { OpenedFromOthers } from "../src/apps/sheets/components/opened-shared";
import {
  forgetWorkbook,
  openedWorkbooks,
  rememberWorkbook,
} from "../src/apps/sheets/lib/opened-shared";

const handOver = vi.hoisted(() => vi.fn());
vi.mock("@/shell/search/search-context", () => ({ useAppSearchItems: handOver }));

const ME = "https://bob.example/profile#me";
const KEY = `suite.sheets.opened.v1:${ME}`;
const book = (name: string) => `https://alice.example/sheets/${name}/`;
const names = (account = ME) => openedWorkbooks(account).map(({ title }) => title);
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("offers what an account opened, newest first and once each, and only to that account", () => {
  rememberWorkbook(ME, book("a"), "Budget");
  rememberWorkbook(ME, book("b"), "Rota");
  rememberWorkbook(ME, book("a"), "Budget 2027");
  expect(names()).toEqual(["Budget 2027", "Rota"]);
  expect(names("https://carol.example/#me")).toEqual([]);
  for (let count = 0; count < 60; count++) rememberWorkbook(ME, book(`n${count}`), "x".repeat(300));
  expect(openedWorkbooks(ME)).toHaveLength(50);
  expect(names()[0]).toHaveLength(200);
  expect(forgetWorkbook(ME, book("n59"))).toHaveLength(49);
  expect(openedWorkbooks(ME)).toHaveLength(49);
});

it("ignores damaged entries, unsafe addresses and blocked device storage", () => {
  const good = { container: book("a"), title: "Budget", opened: 1 };
  localStorage.setItem(
    KEY,
    JSON.stringify([
      null,
      7,
      { ...good, title: 3 },
      { ...good, container: "javascript:alert(1)/" },
      { ...good, container: "https://alice.example/file" },
      { ...good, opened: "today" },
      good,
    ]),
  );
  expect(openedWorkbooks(ME)).toEqual([good]);
  for (const damaged of ["{}", "not json"]) {
    localStorage.setItem(KEY, damaged);
    expect(openedWorkbooks(ME)).toEqual([]);
  }
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  expect(() => rememberWorkbook(ME, book("a"), "Budget")).not.toThrow();
});

it("lists them with their owner's address, lets search find them, and forgets one", () => {
  const own = [{ container: "https://bob.example/sheets/mine/", title: "Mine" }];
  const list = <OpenedFromOthers account={ME} own={own} when={() => "Just now"} />;
  const { container } = render(list);
  expect(container.innerHTML).toBe("");
  cleanup();
  rememberWorkbook(ME, book("a"), "Budget");
  rememberWorkbook(ME, book("b"), "Rota");
  render(list);
  expect(screen.getByRole("link", { name: /^Budget/ }).textContent).toBe(
    "Budgetalice.example · opened just now",
  );
  const searched = () => handOver.mock.lastCall as unknown as [string, string, { id: string }[]];
  expect(searched()).toEqual([
    ME,
    "sheets",
    [
      expect.objectContaining({ title: "Mine" }),
      expect.objectContaining({ title: "Rota" }),
      expect.objectContaining({ id: book("a") }),
    ],
    true,
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Remove Budget from this list" }));
  expect(screen.queryByRole("link", { name: /^Budget/ })).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Opened from other people" }),
  );
  expect(names()).toEqual(["Rota"]);
  expect(searched()[2].map(({ id }) => id)).toEqual([own[0]?.container, book("b")]);
});
