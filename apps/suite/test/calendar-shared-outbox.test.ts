// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import { CalendarHttpError } from "../src/apps/calendar/lib/model";
import type { EventWrite } from "../src/apps/calendar/state/repository";
import type { SharedRow } from "../src/apps/calendar/state/shared-calendars";
import { createSharedOutbox, sharedOutboxKey } from "../src/apps/calendar/state/shared-outbox";
import type { CalendarInfo } from "../src/apps/calendar/state/view";
import type { PodSession } from "../src/lib/session/pod-session";

const root = "https://person.example/";
const address = "https://owner.example/calendar/";
const container = `${address}team/`;
const url = `${container}one.ttl`;
const data = {
  name: "Tea",
  start: "2026-11-05",
  end: "2026-11-06",
  inCalendar: `${address}team.ttl#it`,
};
const create = { kind: "create", url, data } as const;
const gone = { kind: "delete", url, etag: '"one"' } as const;
afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  let active = true;
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const browser = { onLine: true };
  vi.stubGlobal("navigator", browser);
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () => new Response(null, { status: 204, headers: { etag: '"new"' } }),
  );
  const session: PodSession = {
    mode: "demo",
    webId: `${root}profile#me`,
    storageUrl: root,
    displayName: "Reader",
    fetch: vi.fn(async () => {
      throw new Error("Never send to a personal calendar");
    }),
    active: () => active,
    subscribe: () => () => undefined,
    reset: async () => undefined,
  };
  const account = { webId: session.webId, storageUrl: address, fetch };
  const calendar: CalendarInfo = {
    url: `${address}team.ttl`,
    container,
    etag: null,
    title: "Team",
    colour: "red",
    shared: { host: "owner.example", account, reader: account, canEdit: true },
  };
  const row: SharedRow = { ...calendar, calendar, host: "owner.example", indexes: [] };
  let current = { rows: [row], calendars: [calendar] };
  const changed = vi.fn();
  const key = sharedOutboxKey(session);
  const writes = (): EventWrite[] => JSON.parse(storage.get(key) ?? "{}").writes;
  const open = () => createSharedOutbox(session, () => current, vi.fn(), vi.fn(), changed);
  return {
    calendar,
    session,
    browser,
    fetch,
    row,
    open,
    changed,
    writes,
    storage,
    key,
    close: () => {
      active = false;
    },
    show: (rows: SharedRow[]) => {
      current = { rows, calendars: rows.flatMap((row) => row.calendar ?? []) };
    },
  };
}
it("keeps a failed shared save across a reload, retries on request and never falls back to personal storage", async () => {
  const { session, fetch, open, writes } = setup();
  const box = open();
  fetch.mockRejectedValueOnce(new TypeError("Connection dropped"));
  await box.save(create);
  expect(writes()).toEqual([create]);
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await box.flush();
  expect(writes()).toEqual([{ ...create, stopped: "failed" }]);
  const again = open();
  await again.flush();
  await expect(again.save(gone)).rejects.toThrow("Review your earlier change");
  expect(fetch).toHaveBeenCalledTimes(2);
  await again.review(url, "retry");
  expect(writes()).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(session.fetch).not.toHaveBeenCalled();
});
it("keeps different drafts from two offline tabs through restore, undo and reconnect", async () => {
  const { browser, open, writes, fetch } = setup();
  browser.onLine = false;
  const first = open();
  const second = open();
  const other = { ...gone, url: `${container}other.ttl` };
  await first.save(create);
  second.restore();
  expect(writes()).toEqual([create]);
  await second.save(other);
  expect(writes()).toEqual([create, other]);
  await expect(second.save(gone)).rejects.toThrow("Another tab");
  expect(second.withdrawal(other.url)?.()).toBe(true);
  expect(writes()).toEqual([create]);
  await second.save(other);
  browser.onLine = true;
  await first.flush();
  expect(writes()).toEqual([other]);
  await second.flush();
  expect(writes()).toEqual([]);
  expect(fetch.mock.calls.map(([input]) => String(input))).toEqual([url, other.url]);
});
it("holds a pending deletion for the right calendar and stops if it no longer opens", async () => {
  const { browser, row, show, fetch, open, writes } = setup();
  browser.onLine = false;
  const box = open();
  await box.save(gone);
  expect(writes()).toEqual([gone]);
  browser.onLine = true;
  const { calendar: _calendar, ...entry } = row;
  show([entry]);
  await box.flush();
  expect(writes()).toEqual([gone]);
  show([{ ...entry, error: new CalendarHttpError(403, null) }]);
  await box.flush();
  expect(writes()).toEqual([{ ...gone, stopped: "access" }]);
  expect(fetch).not.toHaveBeenCalled();
  await box.review(url, "discard");
  expect(writes()).toEqual([]);
});
it("sends a conditional deletion and leaves a different calendar's changes alone", async () => {
  const { browser, fetch, open, writes } = setup();
  browser.onLine = false;
  const box = open();
  await box.save(gone);
  await box.save({ ...create, url: `${container}other.ttl` });
  browser.onLine = true;
  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await box.flush();
  expect(writes()).toEqual([{ ...gone, stopped: "access" }]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("if-match")).toBe(gone.etag);
  expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get("if-none-match")).toBe("*");
});
it("refuses mismatched or retired destinations and leaves a later retry to the same account", async () => {
  const { browser, show, fetch, open, writes, close, session, key } = setup();
  const box = open();
  expect(sharedOutboxKey({ ...session, storageUrl: `${root}second/` })).not.toBe(key);
  await expect(
    box.save({ ...create, data: { ...data, inCalendar: `${address}other.ttl#it` } }),
  ).rejects.toThrow("another calendar");
  browser.onLine = false;
  await box.save(create);
  show([]);
  browser.onLine = true;
  await box.flush();
  expect(writes()).toEqual([{ ...create, stopped: "access" }]);
  close();
  expect(fetch).not.toHaveBeenCalled();
});
it("holds the newer edit when a pod gives no version and doesn't allow a read back", async () => {
  const { storage, key, session, fetch, open, writes } = setup();
  const edit = { kind: "update", url, etag: '"old"', data: { ...data, name: "Newer draft" } };
  const other = { ...create, url: `${container}other.ttl` };
  storage.set(key, JSON.stringify({ v: 1, webId: session.webId, writes: [create, edit, other] }));
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const box = open();
  await box.flush();
  expect(writes()).toEqual([
    { ...edit, stopped: "access" },
    { ...other, stopped: "failed" },
  ]);
  await box.review(other.url, "retry");
  expect(writes()).toEqual([{ ...edit, stopped: "access" }]);
  expect(
    fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => String(url)),
  ).toEqual([url, other.url, other.url]);
});
it("does not persist a step that requires confirmation or follow a stored source address", async () => {
  const { storage, key, session, browser, fetch, open, close } = setup();
  const copy = { ...create, data: { ...data, retainFrom: `${root}calendar/place.ttl` } };
  browser.onLine = false;
  const box = open();
  await expect(box.save(copy, true)).rejects.toThrow("Reconnect");
  expect(storage.get(key)).not.toContain("place.ttl");
  storage.set(key, JSON.stringify({ v: 1, webId: session.webId, writes: [copy] }));
  browser.onLine = true;
  await open().flush();
  expect(storage.get(key)).toContain('"stopped":"failed"');
  close();
  await expect(box.save(create)).rejects.toMatchObject({ status: 403 });
  expect(fetch).not.toHaveBeenCalled();
});
