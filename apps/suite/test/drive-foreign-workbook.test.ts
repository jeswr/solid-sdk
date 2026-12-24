// AUTHORED-BY Claude Opus 5.6
// A friend's spreadsheet and its fictional pod: shown as a table, read without the network.
import { beforeEach, expect, it, vi } from "vitest";
import { foreignPreviewFetch, foreignSecondaryFetch } from "../src/apps/drive/lib/preview/foreign";
import { isWorkbookAddress, readWorkbook } from "../src/apps/drive/lib/preview/workbook";
import { workbookLayout } from "../src/apps/sheets/lib/model";
import { workbookHref } from "../src/apps/sheets/lib/routes";
import { seedFriendsPod } from "../src/lib/demo-pod/seed-friends";
import { h, mount } from "./drive-ui-dom";

const FRIENDS = "https://friends.demo.pod/";
const BOOK = `${FRIENDS}sheets/trip-budget/`;
const layout = workbookLayout(BOOK);
let files: Map<string, string>;
const client = {
  read: vi.fn(async (url: string) => {
    const body = files.get(url);
    if (body === undefined) throw new Error("Not found");
    return new Blob([body]);
  }),
};
const recordOpen = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/drive/state/drive-context", () => ({ useDrive: () => ({ client }) }));
vi.mock("../src/apps/drive/state/shared", () => ({ useRecordSharedOpen: () => recordOpen }));

import { ForeignWorkbook } from "../src/apps/drive/components/foreign-workbook";

beforeEach(async () => {
  recordOpen.mockClear();
  files = new Map(
    (await seedFriendsPod(Date.now())).map(({ path, body }) => [`${FRIENDS}${path}`, String(body)]),
  );
});
const snapshot = (value: unknown) => files.set(layout.snapshot, JSON.stringify(value));

it("recognises only a folder directly inside sheets/", () => {
  expect(isWorkbookAddress(BOOK)).toBe(true);
  expect(isWorkbookAddress(`${FRIENDS}sheets/`)).toBe(false);
  expect(isWorkbookAddress(`${BOOK}history/`)).toBe(false);
  expect(isWorkbookAddress(`${FRIENDS}photos/trip/`)).toBe(false);
});

it("reads the title and the cells of every sheet, bounded", async () => {
  expect(await readWorkbook(client, BOOK)).toEqual({
    title: "Trip budget",
    tables: [
      {
        name: "Budget",
        rows: [
          ["Item", "Cost"],
          ["Train", "45"],
          ["Lunch", "20"],
        ],
        truncated: false,
      },
    ],
  });
  snapshot({
    sheets: {
      a: {
        name: " ",
        cellData: { "2": { "1": { v: true }, "0": { v: { rich: 1 } } }, "0": {}, meta: {} },
      },
      b: { name: "Empty" },
      c: { name: "Long", cellData: { "500": { "0": { v: 1 } } } },
      d: { name: "Wide", cellData: { "0": { "40": { v: 1 }, "0": { v: "x" } } } },
      e: null,
    },
  });
  const { tables } = await readWorkbook(client, BOOK);
  expect(tables[0]).toEqual({
    name: "Sheet",
    rows: [
      ["", ""],
      ["", ""],
      ["", "true"],
    ],
    truncated: false,
  });
  expect(tables[1]).toEqual({ name: "Empty", rows: [], truncated: false });
  expect([tables[2]?.rows.length, tables[2]?.truncated]).toEqual([200, true]);
  expect([tables[3]?.rows[0]?.length, tables[3]?.truncated]).toEqual([26, true]);
  expect(tables[4]?.rows).toEqual([]);
});

it("shows the table and records the open by its title", async () => {
  const view = await mount(h(ForeignWorkbook, { url: BOOK, fallback: h("p", null, "Folder") }));
  await vi.waitFor(() => expect(view.host.querySelector("caption")?.textContent).toBe("Budget"));
  expect([...view.host.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual([
    "Item",
    "Cost",
    "Train",
    "45",
    "Lunch",
    "20",
  ]);
  // Someone who may edit it isn't told that they can't, and is one step from Sheets.
  expect(view.host.textContent).not.toContain("View only");
  expect(view.host.querySelector("header a")?.getAttribute("href")).toBe(workbookHref(BOOK));
  expect(view.host.textContent).not.toContain("Folder");
  expect(recordOpen).toHaveBeenCalledWith({ url: BOOK, name: "Trip budget", kind: "folder" });
  await view.unmount();
});

it("falls back to the folder when there is no workbook to read", async () => {
  files.delete(layout.index);
  const view = await mount(h(ForeignWorkbook, { url: BOOK, fallback: h("p", null, "Folder") }));
  await vi.waitFor(() => expect(view.host.textContent).toBe("Folder"));
  expect(recordOpen).not.toHaveBeenCalled();
  await view.unmount();
});

it("reads the demo's fictional pods through the demo session, and nothing else that way", async () => {
  const network = vi.fn<typeof fetch>(async () => new Response("network"));
  vi.stubGlobal("fetch", network);
  const demo = vi.fn<typeof fetch>(async () => new Response("demo"));
  const session = { storageUrl: "https://alice.demo.pod/", fetch: demo, mode: "demo" };
  const doc = `${FRIENDS}docs/launch.ttl`;
  await foreignPreviewFetch(session)(doc);
  await foreignPreviewFetch(session)(new Request(doc));
  await foreignSecondaryFetch(session, doc)(`${FRIENDS}pic.png`);
  expect(demo).toHaveBeenCalledTimes(3);
  expect(network).not.toHaveBeenCalled();
  await foreignPreviewFetch(session)("https://bob.example/x");
  expect(network).toHaveBeenCalledTimes(1);
  // A signed-in session never answers for another pod, whatever its address.
  await foreignPreviewFetch({ ...session, mode: "solid" })(doc);
  expect(demo).toHaveBeenCalledTimes(3);
  expect(network).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
