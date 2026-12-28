// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type CalendarEvent, calendarIO } from "../src/apps/calendar/lib/model";
import { deleteEvent, deletionNote, notKeptLater } from "../src/apps/calendar/state/deletion";
import {
  createEventOutbox,
  isNetworkUnavailable,
  networkUnavailable,
} from "../src/apps/calendar/state/outbox";
import {
  type CalendarAccount,
  type EventWrite,
  eventMutations,
} from "../src/apps/calendar/state/repository";
import { createTrash, TRASH_DAYS, trashFolder } from "../src/apps/calendar/state/trash";
import {
  type DeletedEvent,
  deleteForever,
  dropCopy,
  keepCopy,
  loadTrash,
  restoreEvent,
  trashAudience,
} from "../src/apps/calendar/state/trash-store";
import { TRASH_RETENTION_DAYS } from "../src/apps/contacts/lib/model/trash";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { readAudience } from "../src/lib/folder-access";
import type { PodSession } from "../src/lib/session/pod-session";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";

const DAY = 24 * 60 * 60 * 1000;
const zone = "Europe/London";
const folder = trashFolder(DEMO_ROOT);
const calendarAt = (name: string) => ({
  url: `${DEMO_ROOT}calendar/${name}.ttl`,
  container: `${DEMO_ROOT}calendar/${name}/`,
});
const work = calendarAt("work");
const url = `${work.container}plan.ttl`;
const plan: CalendarEvent = {
  name: "Plan",
  uid: "plan",
  start: new Date("2026-11-02T10:00Z"),
  end: new Date("2026-11-02T11:00Z"),
  recurrence: { frequency: "WEEKLY", count: 4 },
  inCalendar: `${work.url}#it`,
};
/** What the calendar can't show has to come back too. */
const BODY = `@prefix s: <http://schema.org/> . @prefix c: <https://w3id.org/jeswr/sched#> .
<> s:name "kept" . <#it> a s:Event; s:name "Plan"; s:startDate "2026-11-02"^^<http://www.w3.org/2001/XMLSchema#date>; s:location [ a s:Place; s:name "Hall"; s:telephone "123" ] .`;

type Hook = (url: string, method: string) => Response | "offline" | undefined;
/** One tab on the demo pod: `hook` answers in the pod's place. */
async function tab() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(0) });
  const net: { hook: Hook | undefined; calls: string[] } = { hook: undefined, calls: [] };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const { url, method } = new Request(input, init);
    net.calls.push(`${method} ${url}`);
    const answer = net.hook?.(url, method);
    if (answer === "offline") throw networkUnavailable();
    return answer ?? pod.fetch(input, init);
  };
  const account: CalendarAccount = {
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch,
    mode: "demo",
  };
  const io = calendarIO(pod.fetch, DEMO_ROOT);
  const notKept = vi.fn();
  const failed = vi.fn();
  const trash = createTrash(account, { notKept, failed });
  const kept = new Map<string, string>();
  const send = eventMutations(
    account,
    () => {},
    () => {},
    () => {},
  );
  const open = () =>
    createEventOutbox(
      DEMO_WEBID,
      { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) },
      (write) => (write.kind === "delete" ? trash.removing(write, () => send(write)) : send(write)),
      () => {},
      () => {},
    );
  const box = open();
  const mutations = {
    resolve: box.resolve,
    create: (to: string, data: CalendarEvent) => box.save({ kind: "create", url: to, data }),
    update: (to: string, data: CalendarEvent, etag: string) =>
      box.save({ kind: "update", url: to, data, etag }),
    delete: (to: string, etag: string, sure?: boolean, exact?: boolean, keep?: string) =>
      box.save({ kind: "delete", url: to, etag, ...(keep ? { keep } : {}) }, sure, exact),
    withdrawal: box.withdrawal,
  };
  const remove = async (
    at: CalendarEvent["start"] = plan.start,
    mode: "all" | "this" = "all",
    from = url,
  ) => {
    const source = await io.loadEvent(from);
    if (!source) throw new Error("No event");
    return trash.deleting((keep) =>
      deleteEvent(account, mutations, source, at, mode, zone, { keep }),
    );
  };
  const inTrash = () =>
    pod
      .snapshot()
      .resources.map(([at]) => at)
      .filter((at) => at.startsWith(folder));
  const text = async (at: string) => {
    const response = await pod.fetch(at);
    return response.ok ? response.text() : response.status;
  };
  const put = (at: string, body: string) =>
    pod.fetch(at, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body });
  await put(url, BODY);
  return {
    pod,
    net,
    account,
    io,
    trash,
    box,
    open,
    kept,
    notKept,
    failed,
    remove,
    inTrash,
    text,
    put,
  };
}
let on: Awaited<ReturnType<typeof tab>>;
beforeEach(async () => {
  vi.useRealTimers();
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  on = await tab();
});
const only = async (account = on.account) => {
  const { items } = await loadTrash(account);
  expect(items).toHaveLength(1);
  return items[0] as DeletedEvent;
};

const answer = (when: boolean, status: number) =>
  when ? new Response(null, { status }) : undefined;

describe("deleting an event", () => {
  it("keeps it, out of its calendar, and says what and when", async () => {
    const before = Date.now();
    const { undo, kept } = await on.remove();
    expect([Boolean(undo), kept]).toEqual([true, true]);
    expect(await on.text(url)).toBe(404);
    const item = await only();
    expect(item).toMatchObject({
      original: url,
      container: work.container,
      event: { name: "Plan" },
    });
    expect(+item.deletedAt).toBeGreaterThanOrEqual(before);
    // No calendar lists it, and Trash is no calendar.
    const from = new Date("2026-11-01");
    const to = new Date("2026-12-01");
    const shown = await on.io.eventsInRange(work.container, from, to, zone);
    expect(shown.map((event) => event.url)).not.toContain(url);
    const calendars = await on.io.listResources(`${DEMO_ROOT}calendar/`);
    expect(calendars.filter((at) => at.includes(".trash"))).toEqual([]);
    expect(on.notKept).not.toHaveBeenCalled();
  });
  it("only sends a deletion that asks for no copy", async () => {
    const send = vi.fn(async () => null);
    await on.trash.removing({ kind: "delete", url, etag: '"1"' }, send);
    expect(send).toHaveBeenCalledOnce();
    expect(on.net.calls).toEqual([]);
  });
  it("copies it before it goes", async () => {
    await on.remove();
    const copied = on.net.calls.findIndex(
      (call) => call.startsWith(`PUT ${folder}`) && call.endsWith(".ttl"),
    );
    expect(copied).toBeGreaterThan(-1);
    expect(on.net.calls.indexOf(`DELETE ${url}`)).toBeGreaterThan(copied);
  });
  it("leaves nothing in Trash once it is undone", async () => {
    const { undo } = await on.remove();
    await undo?.();
    expect(await on.text(url)).toBe(BODY);
    expect(on.inTrash()).toEqual([]);
  });
  it("is still undone when the copy can't be taken away", async () => {
    const { undo } = await on.remove();
    on.net.hook = (at, method) =>
      method === "DELETE" && at.startsWith(folder)
        ? new Response(null, { status: 500 })
        : undefined;
    await undo?.();
    expect(await on.text(url)).toBe(BODY);
    // Restoring that copy only takes it away.
    on.net.hook = undefined;
    await restoreEvent(on.account, await only(), work);
    expect(await on.text(url)).toBe(BODY);
    expect(on.inTrash()).toEqual([]);
  });
  it("keeps it too when who could see it isn't known, which leaves no Undo", async () => {
    on.net.hook = (at, method) =>
      method === "HEAD" && at === url ? new Response(null, { status: 503 }) : undefined;
    expect(await on.remove()).toEqual({ undo: undefined, kept: true });
    await only();
  });
  it("keeps nothing of a repeat taken out of its series", async () => {
    const io = calendarIO(on.pod.fetch, DEMO_ROOT);
    await io.saveEvent(url, plan, { etag: (await io.loadEvent(url))?.etag as string });
    const { undo, kept } = await on.remove(new Date("2026-11-09T10:00Z"), "this");
    expect([Boolean(undo), kept]).toEqual([true, undefined]);
    expect(on.inTrash()).toEqual([]);
  });
  it.each<[string, (at: string, method: string) => boolean, number?]>([
    ["the folder can't be made", (at, method) => method === "PUT" && at === folder],
    ["the copy is refused", (at, method) => method === "PUT" && at !== folder],
    ["who can see the folder isn't known", (_, method) => method !== "PUT"],
    ["the pod is full", (_, method) => method === "PUT", 507],
  ])("deletes it with Undo, and says it isn't kept, when %s", async (_, refused, status = 403) => {
    on.net.hook = (at, method) => answer(at.startsWith(folder) && refused(at, method), status);
    const { undo, kept } = await on.remove();
    expect(kept).toBe(false);
    expect(await on.text(url)).toBe(404);
    expect(on.inTrash()).toEqual([]);
    await undo?.();
    expect(await on.text(url)).toBe(BODY);
  });
  it.each<[string, (at: string, method: string) => Response | "offline" | undefined]>([
    ["the folder can't be made just now", (_, method) => answer(method === "PUT", 503)],
    ["the pod is asked too often", (_, method) => answer(method === "PUT", 429)],
    [
      "who can see the folder can't be asked just now",
      (_, method) => answer(method !== "PUT", 502),
    ],
  ])("leaves the event, and says so, when %s", async (_, hook) => {
    on.net.hook = (at, method) => (at.startsWith(folder) ? hook(at, method) : undefined);
    await expect(on.remove()).rejects.toMatchObject({ status: expect.any(Number) });
    expect(on.failed).toHaveBeenCalledOnce();
    expect(await on.text(url)).toBe(BODY);
    expect(on.net.calls).not.toContain(`DELETE ${url}`);
    // Nothing is left over from the failure: the next deletion is kept.
    on.net.hook = undefined;
    expect((await on.remove()).kept).toBe(true);
  });
  it("waits when the connection goes as the pod is asked who can see the folder", async () => {
    on.net.hook = (at, method) =>
      at.startsWith(folder) && method !== "PUT" ? "offline" : undefined;
    expect((await on.remove()).kept).toBeUndefined();
    expect(await on.text(url)).toBe(BODY);
    expect(on.failed).not.toHaveBeenCalled();
    on.net.hook = undefined;
    await on.box.flush();
    expect(await on.text(url)).toBe(404);
    await only();
  });
  it("leaves the event when the folder is private after all", async () => {
    // The first answer about who can see it was cut off on its way.
    let asked = 0;
    on.net.hook = (at, method) => {
      if (!at.startsWith(folder) || method === "PUT") return undefined;
      asked += 1;
      return answer(asked === 1, 403);
    };
    await on.remove().catch(() => undefined);
    expect(await on.text(url)).toBe(BODY);
  });
  it("leaves the event when something else goes wrong", async () => {
    on.net.hook = (at, method) => {
      if (at.startsWith(folder) && method === "PUT") throw new Error("Unexpected");
      return undefined;
    };
    await expect(on.remove()).rejects.toThrow("Unexpected");
    expect(await on.text(url)).toBe(BODY);
  });
  it("keeps the copy when the pod may still be deleting the event", async () => {
    on.net.hook = (at, method) => answer(method === "DELETE" && at === url, 504);
    await expect(on.remove()).rejects.toMatchObject({ status: 504 });
    // It went after all, once the page had looked.
    await on.pod.fetch(url, { method: "DELETE" });
    expect(await only()).toMatchObject({ original: url });
  });
  it("takes the copy out again when the event could not be deleted", async () => {
    on.net.hook = (at, method) =>
      method === "DELETE" && at === url ? new Response(null, { status: 412 }) : undefined;
    await expect(on.remove()).rejects.toMatchObject({ status: 412 });
    expect(await on.text(url)).toBe(BODY);
    expect(on.inTrash()).toEqual([]);
  });
  it("keeps the copy when the event went but the pod said otherwise", async () => {
    let gone: Promise<Response> | undefined;
    on.net.hook = (at, method) => {
      if (method !== "DELETE" || at !== url) return undefined;
      gone = on.pod.fetch(url, { method: "DELETE" });
      return new Response(null, { status: 500 });
    };
    await expect(on.remove()).rejects.toMatchObject({ status: 500 });
    await gone;
    expect(await only()).toMatchObject({ original: url });
  });
  it.each([
    412, 503,
  ])("keeps the copy when nobody can tell whether the event went (%i)", async (status) => {
    let refused = false;
    on.net.hook = (at, method) => {
      if (at !== url) return undefined;
      if (method === "DELETE") {
        refused = true;
        return new Response(null, { status });
      }
      return answer(refused, 503);
    };
    await expect(on.remove()).rejects.toMatchObject({ status });
    expect(on.inTrash()).toHaveLength(1);
    expect(await on.text(url)).toBe(BODY);
  });
});

describe("deleting without a connection", () => {
  it("waits, and keeps the event once it is sent", async () => {
    on.net.hook = () => "offline";
    const { undo, kept } = await on.remove();
    expect([Boolean(undo), kept]).toEqual([true, undefined]);
    expect(await on.text(url)).toBe(BODY);
    on.net.hook = undefined;
    // Sent by the next page: the address of the copy was kept with the deletion.
    await on.open().flush();
    expect(await on.text(url)).toBe(404);
    expect(await only()).toMatchObject({ original: url });
    expect(on.notKept).not.toHaveBeenCalled();
  });
  it("waits as well when only the browser knows that it is offline", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    on.net.hook = () => new Response(null, { status: 503 });
    expect((await on.remove()).kept).toBeUndefined();
    expect(on.net.calls.filter((call) => call.startsWith("DELETE"))).toEqual([]);
  });
  it("leaves nothing anywhere when it is undone before it is sent", async () => {
    on.net.hook = () => "offline";
    const { undo } = await on.remove();
    on.net.hook = undefined;
    await undo?.();
    await on.box.flush();
    expect(await on.text(url)).toBe(BODY);
    expect(on.inTrash()).toEqual([]);
  });
  it("says so later when the event couldn't be kept after all", async () => {
    on.net.hook = () => "offline";
    await on.remove();
    on.net.hook = (at, method) =>
      method === "PUT" && at === folder ? new Response(null, { status: 403 }) : undefined;
    await on.box.flush();
    expect(await on.text(url)).toBe(404);
    expect(on.notKept.mock.calls).toEqual([["Plan"]]);
  });
  it("says so without a name when the event can no longer be read", async () => {
    on.net.hook = () => "offline";
    await on.remove();
    on.net.hook = (at, method) =>
      method === "GET" && at === url ? new Response(null, { status: 403 }) : undefined;
    await on.box.flush();
    expect(on.notKept.mock.calls).toEqual([[undefined]]);
  });
  it("goes on from a copy that was made when the connection went", async () => {
    on.net.hook = (_, method) => (method === "DELETE" ? "offline" : undefined);
    expect((await on.remove()).kept).toBeUndefined();
    expect(on.inTrash()).toHaveLength(1);
    expect(await on.text(url)).toBe(BODY);
    on.net.hook = undefined;
    await on.box.flush();
    expect(await on.text(url)).toBe(404);
    await only();
  });
  it.each([
    ["before it is sent", false],
    ["after it was sent", true],
  ])("is undone %s, with nothing left in Trash, when the connection went half way", async (_, sent) => {
    on.net.hook = (_, method) => (method === "DELETE" ? "offline" : undefined);
    const { undo } = await on.remove();
    expect(on.inTrash()).toHaveLength(1);
    on.net.hook = undefined;
    if (sent) await on.box.flush();
    expect(on.pod.has(url)).toBe(!sent);
    await undo?.();
    await on.box.flush();
    expect(await on.text(url)).toBe(BODY);
    expect(on.inTrash()).toEqual([]);
  });
  it("does not lose the copy when the answer to the deletion was lost", async () => {
    on.net.hook = (_, method) => (method === "DELETE" ? "offline" : undefined);
    await on.remove();
    await on.pod.fetch(url, { method: "DELETE" });
    on.net.hook = undefined;
    await on.box.flush();
    await only();
  });
  it("is put back by Undo when the deletion was carried out and only its answer was lost", async () => {
    on.net.hook = (_, method) => (method === "DELETE" ? "offline" : undefined);
    const { undo } = await on.remove();
    await on.pod.fetch(url, { method: "DELETE" });
    on.net.hook = undefined;
    await undo?.();
    expect(await on.text(url)).toBe(BODY);
    expect(on.inTrash()).toEqual([]);
  });
  it("reads back only an address as the place of a copy", () => {
    const write = { kind: "delete", url, etag: '"1"', keep: 3 } as unknown as EventWrite;
    const key = `suite:calendar:outbox:${DEMO_WEBID}`;
    on.kept.set(key, JSON.stringify({ v: 1, webId: DEMO_WEBID, writes: [write] }));
    expect(on.open().withdrawal(url)).toBeUndefined();
    const good = { ...write, keep: `${folder}a.ttl` };
    on.kept.set(key, JSON.stringify({ v: 1, webId: DEMO_WEBID, writes: [good] }));
    expect(on.open().withdrawal(url)).toBeTypeOf("function");
  });
});

describe("who can see Trash", () => {
  const Ben = "https://ben.example/profile#me";
  /** The person's own account on a pod that keeps access rules, with this folder open to Ben. */
  async function sharing(shared: string) {
    const account = { ...on.account, mode: "solid" } as PodSession;
    const rules = new VerifiedWacSharingAdapter(account);
    const share = async (webId: string | null) => {
      await rules.load(shared, new AbortController().signal);
      await rules.setPerson(shared, Ben, webId ? "viewer" : null);
    };
    await share(Ben);
    return { account, share, readers: (at: string) => readAudience(account, at) };
  }
  const others = { state: "wider", readers: "others" };
  it("is only the owner, and a restored event is seen as its calendar is now", async () => {
    const { account, share, readers } = await sharing(work.container);
    expect(await readers(url)).toEqual(others);
    const address = `${folder}one.ttl`;
    await keepCopy(account, url, address);
    expect(await readers(address)).toEqual({ state: "private" });
    expect(await readers(folder)).toEqual({ state: "private" });
    await on.pod.fetch(url, { method: "DELETE" });
    await share(null);
    await restoreEvent(account, await only(account), work);
    expect(await on.text(url)).toContain("Plan");
    expect(await readers(url)).toEqual({ state: "private" });
  });
  it("is only the owner when every calendar is shared", async () => {
    const { account, readers } = await sharing(`${DEMO_ROOT}calendar/`);
    const address = `${folder}one.ttl`;
    // An account that doesn't say what kind it is, is held to what a real pod says.
    const { mode: _, ...unnamed } = account;
    await keepCopy(unnamed, url, address);
    expect(await readers(address)).toEqual({ state: "private" });
  });
  it("gets nothing while others can see the folder, which stays as someone set it", async () => {
    await on.put(`${folder}old.ttl`, BODY);
    const { account, readers } = await sharing(folder);
    const address = `${folder}one.ttl`;
    await expect(keepCopy(account, url, address)).rejects.toThrow("private");
    expect(await on.text(address)).toBe(404);
    expect(await readers(folder)).toEqual(others);
    expect(await trashAudience(account)).toBe("others");
  });
  it("is only said to be the owner when the pod says so", async () => {
    await keepCopy(on.account, url, `${folder}one.ttl`);
    const { mode: _, ...unnamed } = on.account;
    expect(await trashAudience(unnamed)).toBe("owner");
    on.net.hook = (_, method) => answer(method !== "GET", 403);
    expect(await trashAudience(unnamed)).toBe("unknown");
    on.net.hook = () => "offline";
    expect(await trashAudience(unnamed)).toBe("failed");
  });
});

describe("what is in Trash", () => {
  /** Puts a copy in Trash that was deleted some days ago. */
  async function old(name: string, days: number) {
    vi.useFakeTimers({ now: Date.now() - days * DAY, toFake: ["Date"] });
    const at = `${work.container}${name}.ttl`;
    await on.put(at, BODY.replace("Plan", name));
    await keepCopy(on.account, at, `${folder}${name}.ttl`);
    await on.pod.fetch(at, { method: "DELETE" });
    vi.useRealTimers();
  }
  const names = (found: Awaited<ReturnType<typeof loadTrash>>) =>
    found.items.map(({ event }) => event.name);
  it("is nothing before anything was deleted, and a failure when it can't be listed", async () => {
    expect(await loadTrash(on.account)).toEqual({ items: [], incomplete: false });
    on.net.hook = () => new Response(null, { status: 503 });
    await expect(loadTrash(on.account)).rejects.toMatchObject({ status: 503 });
  });
  it("is listed the latest first, and goes after 30 days", async () => {
    expect(TRASH_DAYS).toBe(TRASH_RETENTION_DAYS);
    await old("ancient", 31);
    await old("recent", 1);
    await old("older", 29);
    expect(names(await loadTrash(on.account))).toEqual(["recent", "older"]);
    expect(on.inTrash()).toHaveLength(2);
  });
  it.each([
    ["ahead", 40],
    ["behind", -40],
  ])("keeps what has just been deleted when a device's clock is far %s", async (_, days) => {
    // Only the page's clock is wrong: the pod's is the one before and after.
    const now = Date.now();
    const wrong = () => vi.setSystemTime(now + days * DAY);
    const right = () => vi.setSystemTime(now);
    vi.useFakeTimers({ now, toFake: ["Date"] });
    const { fetch } = on.account;
    const account: CalendarAccount = {
      ...on.account,
      fetch: async (...asked) => {
        const page = Date.now();
        right();
        try {
          return await fetch(...asked);
        } finally {
          vi.setSystemTime(page);
        }
      },
    };
    if (days < 0) wrong();
    await keepCopy(account, url, `${folder}one.ttl`);
    if (days < 0) right();
    else wrong();
    await only(account);
    vi.useRealTimers();
    expect(on.inTrash()).toEqual([`${folder}one.ttl`]);
  });
  it("keeps what is old when the pod doesn't say what time it is", async () => {
    await old("ancient", 31);
    on.net.hook = (at, method) => answer(method === "PUT" && at.endsWith("/clock.ttl"), 403);
    expect(names(await loadTrash(on.account))).toEqual(["ancient"]);
    on.net.hook = (at) =>
      at === folder
        ? new Response(
            `<${folder}> <http://www.w3.org/ns/ldp#contains> <${folder}ancient.ttl>, <${folder}clock.ttl> .`,
            { headers: { "Content-Type": "text/turtle" } },
          )
        : undefined;
    expect(names(await loadTrash(on.account))).toEqual(["ancient"]);
    expect(on.inTrash()).toEqual([`${folder}ancient.ttl`]);
  });
  it("shows events of calendars anywhere in the pod, and gives them back", async () => {
    const diary = { url: `${DEMO_ROOT}diary.ttl`, container: `${DEMO_ROOT}diary/` };
    const at = `${diary.container}plan.ttl`;
    await on.io.saveEvent(at, { ...plan, inCalendar: `${diary.url}#it` }, { create: true });
    await keepCopy(on.account, at, `${folder}one.ttl`);
    await on.pod.fetch(at, { method: "DELETE" });
    const item = await only();
    expect(item).toMatchObject({ container: diary.container });
    expect(item.calendars).toContain(diary.url);
    await restoreEvent(on.account, item, diary);
    expect(await on.text(at)).toContain("Plan");
    expect(on.inTrash()).toEqual([]);
  });
  it("orders what went at the same moment the same way each time", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    for (const name of ["b", "a"]) await keepCopy(on.account, url, `${folder}${name}.ttl`);
    vi.useRealTimers();
    const { items } = await loadTrash(on.account);
    expect(items.map((item) => item.url)).toEqual([`${folder}a.ttl`, `${folder}b.ttl`]);
  });
  it("deletes nothing old that it could not read, and shows what it could not delete", async () => {
    await old("ancient", 31);
    on.net.hook = (at, method) =>
      method === "GET" && at !== folder ? new Response(null, { status: 503 }) : undefined;
    expect(await loadTrash(on.account)).toEqual({ items: [], incomplete: true });
    expect(on.inTrash()).toHaveLength(1);
    on.net.hook = (_, method) =>
      method === "DELETE" ? new Response(null, { status: 503 }) : undefined;
    expect(names(await loadTrash(on.account))).toEqual(["ancient"]);
    on.net.hook = undefined;
    expect(names(await loadTrash(on.account))).toEqual([]);
    expect(on.inTrash()).toEqual([]);
  });
  it("is looked through once a day as something is deleted", async () => {
    await old("ancient", 31);
    // A failure is tried again with the next deletion.
    on.net.hook = (at, method) =>
      method === "GET" && at === folder && on.net.calls.includes(`DELETE ${url}`)
        ? new Response(null, { status: 503 })
        : undefined;
    await on.remove();
    const listed = () => on.net.calls.filter((call) => call === `GET ${folder}`).length;
    await vi.waitFor(() => expect(listed()).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(on.inTrash()).toHaveLength(2);
    on.net.hook = undefined;
    await on.put(url, BODY);
    await on.remove();
    await vi.waitFor(() => expect(on.inTrash()).toHaveLength(2));
    const before = listed();
    await on.put(url, BODY);
    await on.remove();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(on.inTrash()).toHaveLength(3);
    expect(listed()).toBe(before);
  });
  it("leaves out, and leaves alone, what is no deleted event of these calendars", async () => {
    await old("fine", 1);
    const record = (from: string, when = '"2026-01-01T00:00:00Z"') =>
      `<> a <http://www.w3.org/ns/prov#Entity>; <http://www.w3.org/ns/prov#wasDerivedFrom> <${from}>; <http://www.w3.org/ns/prov#invalidatedAtTime> ${when}^^<http://www.w3.org/2001/XMLSchema#dateTime> .`;
    const bodies = [
      BODY,
      record(url),
      record(url, '"soon"'),
      record("https://elsewhere.example/calendar/work/plan.ttl"),
      record(`${DEMO_ROOT}calendar/loose.ttl`),
      record(`${folder}again.ttl`),
      record(`${work.container}deeper/plan.ttl`),
      "not turtle",
    ];
    for (const [index, body] of bodies.entries()) await on.put(`${folder}odd-${index}.ttl`, body);
    const found = await loadTrash(on.account);
    expect(names(found)).toEqual(["fine"]);
    expect(found.incomplete).toBe(true);
    expect(on.inTrash()).toHaveLength(bodies.length + 1);
  });
  it("says nothing of one that went as it was read", async () => {
    await old("fine", 1);
    on.net.hook = (at, method) =>
      method === "GET" && at !== folder ? new Response(null, { status: 404 }) : undefined;
    expect(await loadTrash(on.account)).toEqual({ items: [], incomplete: false });
  });
  it("is deleted for good, saying how many are left", async () => {
    await old("one", 1);
    await old("two", 2);
    const { items } = await loadTrash(on.account);
    on.net.hook = (at, method) =>
      method === "DELETE" && at.endsWith("two.ttl")
        ? new Response(null, { status: 500 })
        : undefined;
    expect(await deleteForever(on.account, items)).toBe(1);
    on.net.hook = undefined;
    // Another device may have emptied it already.
    expect(await deleteForever(on.account, items)).toBe(0);
    expect(on.inTrash()).toEqual([]);
    await dropCopy(on.account, `${folder}one.ttl`);
  });
});

describe("restoring an event", () => {
  it("puts it back as it was, with what the calendar can't show", async () => {
    const before = await on.io.stored(url);
    await on.remove();
    await restoreEvent(on.account, await only(), work);
    const { isomorphic } = await import("rdf-isomorphic");
    const after = await on.io.stored(url);
    expect(isomorphic([...(after ?? [])], [...(before ?? [])])).toBe(true);
    expect(on.inTrash()).toEqual([]);
  });
  it("puts it in another calendar when its own is gone", async () => {
    await on.remove();
    const personal = calendarAt("personal");
    const before = await on.io.listResources(personal.container);
    await restoreEvent(on.account, await only(), personal);
    const [added, ...more] = (await on.io.listResources(personal.container)).filter(
      (at) => !before.includes(at),
    );
    expect(more).toEqual([]);
    expect((await on.io.loadEvent(added as string))?.data).toMatchObject({
      name: "Plan",
      inCalendar: `${personal.url}#it`,
    });
    expect(await on.text(added as string)).toContain("123");
    expect(on.inTrash()).toEqual([]);
    expect(await on.text(url)).toBe(404);
  });
  it("makes no second event when it is tried again after the answer was lost", async () => {
    await on.remove();
    const personal = calendarAt("personal");
    const before = await on.io.listResources(personal.container);
    const item = await only();
    const { fetch } = on.account;
    let lost = false;
    const account: CalendarAccount = {
      ...on.account,
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        if (init?.method !== "PUT" || lost) return response;
        lost = true;
        throw networkUnavailable();
      },
    };
    await expect(restoreEvent(account, item, personal)).rejects.toSatisfy(isNetworkUnavailable);
    expect(on.inTrash()).toHaveLength(1);
    await restoreEvent(account, item, personal);
    const added = (await on.io.listResources(personal.container)).filter(
      (at) => !before.includes(at),
    );
    expect(added).toHaveLength(1);
    expect(on.inTrash()).toEqual([]);
  });
  it("overwrites nothing that has its address now", async () => {
    await on.remove();
    const other = BODY.replace("Plan", "Newer");
    await on.put(url, other);
    const before = await on.io.listResources(work.container);
    await restoreEvent(on.account, await only(), work);
    expect(await on.text(url)).toBe(other);
    const added = (await on.io.listResources(work.container)).filter((at) => !before.includes(at));
    expect(added).toHaveLength(1);
    expect((await on.io.loadEvent(added[0] as string))?.data.name).toBe("Plan");
  });
  it("keeps a newer entry for the same invitation, and the older one beside it", async () => {
    const entry = `${work.container}from-${"a".repeat(40)}.ttl`;
    await on.put(entry, BODY);
    await on.remove(plan.start, "all", entry);
    const newer = BODY.replace("Plan", "Newer");
    await on.put(entry, newer);
    const before = await on.io.listResources(work.container);
    await restoreEvent(on.account, await only(), work);
    expect(await on.text(entry)).toBe(newer);
    const added = (await on.io.listResources(work.container)).filter((at) => !before.includes(at));
    expect(added).toHaveLength(1);
    expect((await on.io.loadEvent(added[0] as string))?.data.name).toBe("Plan");
  });
  it("stays in Trash when it can't be put back", async () => {
    await on.remove();
    const item = await only();
    on.net.hook = (_, method) =>
      method === "PUT" ? new Response(null, { status: 412 }) : undefined;
    await expect(restoreEvent(on.account, item, work)).rejects.toMatchObject({ status: 412 });
    on.net.hook = (_, method) =>
      method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    await expect(restoreEvent(on.account, item, work)).rejects.toMatchObject({ status: 403 });
    expect(on.inTrash()).toHaveLength(1);
  });
  it("is back even when its copy can't be taken out of Trash", async () => {
    await on.remove();
    on.net.hook = (_, method) =>
      method === "DELETE" ? new Response(null, { status: 500 }) : undefined;
    await restoreEvent(on.account, await only(), work);
    expect(await on.text(url)).toContain("Plan");
  });
});

it("says where a deleted event can be found", () => {
  expect(notKeptLater("Plan")).toMatch(/^'Plan', which you deleted, isn't in Trash/);
  expect(notKeptLater(undefined)).toMatch(/^An event you deleted isn't in Trash/);
  const undo = async () => {};
  expect(deletionNote({ undo, kept: true })).toBeUndefined();
  expect(deletionNote({ undo, kept: undefined })).toBeUndefined();
  expect(deletionNote({ undo, kept: false })).toContain("isn't in Trash");
  expect(deletionNote({ undo: undefined, kept: true })).toContain("restore it from Trash");
  expect(deletionNote({ undo: undefined, kept: false })).toContain("can't be brought back");
});
