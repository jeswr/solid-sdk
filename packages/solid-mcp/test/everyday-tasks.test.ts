// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { parseTask, parseTracker } from "@jeswr/solid-task-model";
import { NS } from "@jeswr/suite-vocab";
import { Parser, Store } from "n3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configurePodSearchLimits, type PodPort } from "../src/pod-port.js";
import {
  connect,
  type EverydayPod,
  everydayPod,
  OWNER,
  register,
  seed,
  url,
} from "./everyday-pod.js";

const LONDON = { timeZone: "Europe/London" };
let pod: EverydayPod;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T18:00:00Z") });
  pod = await everydayPod();
  await seed.list(pod, "inbox", "Inbox");
  await seed.list(pod, "shopping", "Shopping");
  return () => vi.useRealTimers();
});
const graph = async (path: string) =>
  new Store(new Parser({ baseIRI: url(path) }).parse(await pod.text(path)));
const stored = async (path: string) => parseTask(url(path), await graph(path));
const titles = (result: { tasks: { title: string }[] }) => result.tasks.map((task) => task.title);
const at = (value: string) => new Date(value);

describe("tasks_list", () => {
  it("lists open tasks by urgency, with overdue ones marked", async () => {
    await seed.task(pod, "inbox", "someday", { title: "Someday" });
    await seed.task(pod, "inbox", "late", { title: "Tax", dueDate: at("2026-12-20T09:00:00Z") });
    await seed.task(pod, "inbox", "today", {
      title: "Call Sam",
      dueDate: at("2026-12-23T20:00:00Z"),
      priority: "high",
      description: "About the trip",
    });
    await seed.task(pod, "inbox", "done", {
      title: "Old",
      state: "closed",
      endedAt: at("2026-12-01T09:00:00Z"),
    });
    await seed.task(pod, "shopping", "milk", { title: "Milk" });
    const { call } = await connect(pod.port);
    const result = await call("tasks_list", LONDON);
    expect(titles(result)).toEqual(["Tax", "Call Sam", "Milk", "Someday"]);
    expect(result.lists).toEqual(["Inbox", "Shopping"]);
    expect(result.tasks[0].overdue).toBe(true);
    expect(result.tasks[1]).toEqual({
      id: "tasks/projects/inbox/today.ttl",
      title: "Call Sam",
      list: "Inbox",
      done: false,
      due: "2026-12-23T20:00:00+00:00",
      dueText: "Wed 23 Dec 2026, 20:00",
      priority: "high",
      notes: "About the trip",
    });
    expect(titles(await call("tasks_list", { list: "my shopping list" }))).toEqual(["Milk"]);
    expect(titles(await call("tasks_list", { status: "done" }))).toEqual(["Old"]);
    expect(titles(await call("tasks_list", { dueBy: "today", ...LONDON }))).toEqual([
      "Tax",
      "Call Sam",
    ]);
    expect(
      titles(await call("tasks_list", { dueBy: "today", dueFrom: "today", ...LONDON })),
    ).toEqual(["Call Sam"]);
    expect(titles(await call("tasks_list", { query: "TRIP" }))).toEqual(["Call Sam"]);
  });

  it("keeps an all-day task on its day in every zone, and overdue only once the day is over", async () => {
    const { call } = await connect(pod.port);
    await call("tasks_add", { title: "Post parcel", due: "2026-12-23" });
    for (const timeZone of ["Pacific/Auckland", "Europe/London", "Pacific/Honolulu"]) {
      const { tasks, today } = await call("tasks_list", { timeZone });
      expect([timeZone, tasks[0].due, tasks[0].overdue ?? false]).toEqual([
        timeZone,
        "2026-12-23",
        today > "2026-12-23",
      ]);
    }
  });

  it("leaves out archived lists and lists that are half deleted", async () => {
    await seed.task(pod, "shopping", "milk", { title: "Milk" });
    await pod.put(
      "tasks/projects/shopping.ttl",
      `${await pod.text("tasks/projects/shopping.ttl")}\n<${url("tasks/projects/shopping.ttl#this")}> <${NS.PROV}invalidatedAtTime> "2026-01-01T00:00:00Z"^^<${NS.XSD}dateTime>.`,
    );
    await seed.list(pod, "gone", "Gone");
    await pod.put(
      "tasks/projects/gone.ttl",
      `${await pod.text("tasks/projects/gone.ttl")}\n<${url("tasks/projects/gone.ttl#this")}> <${NS.SCHEDULING}deletionState> "pending".`,
    );
    const { call, refuse } = await connect(pod.port);
    expect(await call("tasks_list")).toMatchObject({ lists: ["Inbox"], tasks: [] });
    expect(await refuse("tasks_add", { title: "Eggs", list: "Shopping" })).toMatch(
      /The lists are: "Inbox"/,
    );
    const id = "tasks/projects/shopping/milk.ttl";
    expect(await refuse("tasks_update", { id, done: true })).toMatch(
      /not a task in the person's lists/,
    );
    expect(await refuse("item_remove", { type: "task", id, title: "Milk" })).toMatch(
      /not a task in the person's lists/,
    );
    expect((await stored(id))?.state).toBe("open");
  });

  it("does not follow a list whose tasks are kept outside the pod or in a protected folder", async () => {
    const { buildTracker } = await import("@jeswr/solid-task-model");
    for (const [slug, stateStore] of [
      ["evil", "https://evil.example/tasks/"],
      ["memory", url("private/pkg/")],
    ] as const)
      await pod.put(
        `tasks/projects/${slug}.ttl`,
        buildTracker(url(`tasks/projects/${slug}.ttl`), { title: slug, stateStore }),
      );
    const list = vi.fn(pod.port.list);
    const { call } = await connect({ ...pod.port, list });
    expect((await call("tasks_list")).lists).toEqual(["Inbox", "Shopping"]);
    expect(list.mock.calls.map(([target]) => target).filter((t) => /evil|pkg/.test(t))).toEqual([]);
  });

  it("finds a list registered in the public index, as the Tasks app does", async () => {
    const { buildTracker, buildTask } = await import("@jeswr/solid-task-model");
    await pod.put(
      "team/plan.ttl",
      buildTracker(url("team/plan.ttl"), { title: "Plan", stateStore: url("team/plan/") }),
    );
    await pod.put(
      "team/plan/a.ttl",
      buildTask(url("team/plan/a.ttl"), { title: "Ship", state: "open" }),
    );
    await register(
      pod,
      [{ forClass: `${NS.WF}Tracker`, instance: url("team/plan.ttl#this") }],
      "settings/publicTypeIndex.ttl",
    );
    const { call } = await connect(pod.port);
    expect(titles(await call("tasks_list", { list: "Plan" }))).toEqual(["Ship"]);
  });
});

describe("tasks_add", () => {
  it("adds milk to the shopping list", async () => {
    const { call } = await connect(pod.port);
    const { added } = await call("tasks_add", { title: "Milk", list: "shopping" });
    expect(added).toMatchObject({ title: "Milk", list: "Shopping", done: false });
    expect(await stored(added.id)).toMatchObject({
      title: "Milk",
      state: "open",
      creator: OWNER,
      project: url("tasks/projects/shopping.ttl#this"),
    });
  });

  it("stores a day as the Tasks app does, and a time exactly", async () => {
    const { call } = await connect(pod.port);
    const zone = { timeZone: "America/New_York" };
    const day = await call("tasks_add", { title: "Day", due: "tomorrow", ...zone });
    expect(day.added).toMatchObject({ due: "2026-12-24", dueText: "Thu 24 Dec 2026" });
    expect((await stored(day.added.id))?.dueDate).toEqual(at("2026-12-24T05:00:00Z"));
    expect(await pod.text(day.added.id)).toContain(`"2026-12-24"^^<${NS.XSD}date>`);
    const timed = await call("tasks_add", {
      title: "Time",
      due: "2026-12-24",
      dueTime: "17:00",
      ...zone,
    });
    expect(timed.added.due).toBe("2026-12-24T17:00:00-05:00");
    expect((await stored(timed.added.id))?.dueDate).toEqual(at("2026-12-24T22:00:00Z"));
  });

  it("makes the Inbox when there is none", async () => {
    pod = await everydayPod();
    const { call } = await connect(pod.port);
    const { added, hint } = await call("tasks_add", { title: "First" });
    expect(hint).toContain("no Inbox");
    expect(added.list).toBe("Inbox");
    const inbox = "tasks/projects/inbox.ttl";
    expect(parseTracker(url(inbox), await graph(inbox))).toMatchObject({
      title: "Inbox",
      stateStore: url("tasks/projects/inbox/"),
      groupMembers: [OWNER],
    });
    expect((await call("tasks_add", { title: "Second" })).hint).toBeUndefined();
  });

  it("names the lists there are when one does not exist, and writes nothing", async () => {
    const { refuse } = await connect(pod.port);
    const before = pod.paths();
    const message = await refuse("tasks_add", { title: "Nails", list: "DIY" });
    expect(message).toContain('no task list called "DIY"');
    expect(message).toContain('"Inbox", "Shopping"');
    expect(pod.paths()).toEqual(before);
  });
});

describe("tasks_update", () => {
  it("reports a missing task when the pod has no task lists", async () => {
    const empty = await everydayPod();
    const write = vi.fn(empty.port.write);
    const { refuse } = await connect({ ...empty.port, write });
    expect(await refuse("tasks_update", { id: "tasks/none.ttl", done: true })).toMatch(
      /no such task/,
    );
    expect(write).not.toHaveBeenCalled();
  });

  const id = "tasks/projects/inbox/a.ttl";
  it("uses the active folder's list once and never follows an unrelated project pointer", async () => {
    await seed.task(pod, "inbox", "a", { title: "A", project: url("other/list.ttl#this") });
    const read = vi.fn(pod.port.read);
    const { call } = await connect({ ...pod.port, read });
    const { updated } = await call("tasks_update", { id, done: true });
    expect(read.mock.calls.some(([target]) => target === url("other/list.ttl"))).toBe(false);
    expect(read.mock.calls.filter(([target]) => target === url(id))).toHaveLength(1);
    expect(updated.list).toBe("Inbox");
  });

  it.each([
    [{ title: "Mine" }, { title: "Theirs" }],
    [{ notes: "Mine" }, { description: "Theirs" }],
    [{ notes: "" }, { description: "Theirs" }],
    [{ priority: "high" }, { priority: "low" }],
    [{ due: "none" }, { dueDate: at("2026-12-27T08:00:00Z") }],
  ] as const)("keeps a simultaneous edit to the same field %j", async (input, newer) => {
    await seed.task(pod, "inbox", "a", { title: "A", description: "Old" });
    let writes = 0;
    const { refuse } = await connect({
      ...pod.port,
      async write(...args) {
        if (++writes === 1)
          await seed.task(pod, "inbox", "a", { title: "A", description: "Old", ...newer });
        return pod.port.write(...args);
      },
    });
    expect(await refuse("tasks_update", { id, ...input })).toMatch(
      /changed.*nothing was saved.*tasks_list/i,
    );
    expect(writes).toBe(1);
    expect(await stored(id)).toMatchObject(newer);
  });

  it("counts all the different resources read for one change, including the final permission checks", async () => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    const seen = new Set<string>();
    const write = vi.fn(pod.port.write);
    const port: PodPort = {
      ...pod.port,
      write,
      async read(target, options) {
        seen.add(target);
        return pod.port.read(target, options);
      },
      async list(target) {
        seen.add(target);
        return pod.port.list(target);
      },
      async head(target) {
        seen.add(target);
        return (await pod.port.head?.(target)) ?? {};
      },
    };
    configurePodSearchLimits(port, { maxResources: 12 });
    const { refuse } = await connect(port);
    expect(await refuse("tasks_update", { id, title: "Mine" })).toMatch(
      /more items than one call can read \(12\)/,
    );
    expect(seen.size).toBeLessThanOrEqual(12);
    expect(write).not.toHaveBeenCalled();
    expect((await stored(id))?.title).toBe("A");
  });

  it("keeps the same deadline when the first write conflicts", async () => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    let attempts = 0;
    const port: PodPort = {
      ...pod.port,
      async write(...args) {
        if (++attempts === 1) {
          vi.setSystemTime(Date.now() + 100);
          throw Object.assign(new Error("changed"), { status: 412 });
        }
        return pod.port.write(...args);
      },
    };
    configurePodSearchLimits(port, { maxTimeMs: 80 });
    const { refuse } = await connect(port);
    expect(await refuse("tasks_update", { id, done: true })).toMatch(/too long/);
    expect(attempts).toBe(1);
    expect((await stored(id))?.state).toBe("open");
  });

  it.each([
    "metadata",
    "write",
  ] as const)("ends a stalled %s operation without restarting work", async (where) => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    let release!: () => void;
    let entered!: () => void;
    const stall = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let writes = 0;
    const port: PodPort = {
      ...pod.port,
      async head(target) {
        if (target === url(id) && where === "metadata") {
          entered();
          await stall;
        }
        return (await pod.port.head?.(target)) ?? {};
      },
      async write() {
        writes++;
        entered();
        await stall;
        throw Object.assign(new Error("conflict"), { status: 412 });
      },
    };
    configurePodSearchLimits(port, { maxTimeMs: 250 });
    const { refuse } = await connect(port);
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const response = refuse("tasks_update", { id, done: true });
    await started;
    await vi.advanceTimersByTimeAsync(251);
    expect(await response).toMatch(
      where === "write" ? /may already be saved.*tasks_list/i : /too long/,
    );
    release();
    await vi.advanceTimersByTimeAsync(5001);
    expect(writes).toBe(where === "write" ? 1 : 0);
    expect((await stored(id))?.state).toBe("open");
  });
  it("ticks off, reopens and renames, keeping everything else in the document", async () => {
    await seed.task(pod, "inbox", "a", {
      project: url("tasks/projects/inbox.ttl#this"),
      title: "Call Sam",
      description: "Keep me",
      priority: "low",
    });
    await pod.put(
      id,
      `${await pod.text(id)}\n<${url(id)}#it> <https://other.example/ns#colour> "teal".`,
    );
    const { call } = await connect(pod.port);
    const done = await call("tasks_update", { id, done: true });
    expect(done.updated).toMatchObject({
      done: true,
      list: "Inbox",
      completed: "2026-12-23T18:00:00+00:00",
    });
    expect(await stored(id)).toMatchObject({
      state: "closed",
      description: "Keep me",
      priority: "low",
    });
    expect(await pod.text(id)).toContain('"teal"');
    const open = await call("tasks_update", {
      id: url(id),
      done: false,
      title: "Ring Sam",
      notes: "",
      priority: "none",
    });
    expect(open.updated).toMatchObject({ done: false, title: "Ring Sam" });
    expect(await stored(id)).toMatchObject({ state: "open", title: "Ring Sam" });
    expect((await stored(id))?.description).toBeUndefined();
    expect((await stored(id))?.endedAt).toBeUndefined();
    expect((await stored(id))?.priority).toBeUndefined();
  });

  it("reschedules between a day, a time and no date", async () => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    const { call } = await connect(pod.port);
    expect((await call("tasks_update", { id, due: "2027-01-05", ...LONDON })).updated.due).toBe(
      "2027-01-05",
    );
    expect(
      (await call("tasks_update", { id, due: "2027-07-05", dueTime: "09:00", ...LONDON })).updated
        .due,
    ).toBe("2027-07-05T09:00:00+01:00");
    expect(await pod.text(id)).not.toContain("dueTime");
    expect((await call("tasks_update", { id, due: "none" })).updated.due).toBeUndefined();
    expect((await stored(id))?.dueDate).toBeUndefined();
  });

  it("changes the older title spelling too", async () => {
    await seed.task(pod, "inbox", "a", { title: "Old" });
    await pod.put(
      id,
      `${await pod.text(id)}\n<${url(id)}#it> <http://purl.org/dc/elements/1.1/title> "Old".`,
    );
    const { call } = await connect(pod.port);
    await call("tasks_update", { id, title: "New" });
    expect(await pod.text(id)).not.toContain('"Old"');
  });

  it("keeps the due date a repeating task needs, and asks for a zone to complete it", async () => {
    await seed.task(pod, "inbox", "a", { title: "Bins", dueDate: at("2026-12-23T00:00:00Z") });
    await pod.put(
      id,
      `${await pod.text(id)}\n<${url(id)}#it> <${NS.SCHEDULING}recurrence> [ <${NS.SCHEDULING}frequency> "WEEKLY" ].`,
    );
    const { call, refuse } = await connect(pod.port);
    const before = await pod.text(id);
    expect((await call("tasks_list")).tasks[0].repeats).toBe(true);
    expect(await refuse("tasks_update", { id, done: true })).toMatch(/Pass timeZone/);
    expect(await refuse("tasks_update", { id, due: "none" })).toMatch(/repeats or has a reminder/);
    expect(await pod.text(id)).toBe(before);
    expect((await call("tasks_update", { id, due: "2026-12-30" })).updated.due).toBe("2026-12-30");
  });

  /** Another client saves just before each of our first `times` writes. */
  function racing(times: number): { port: PodPort; writes: () => number } {
    let writes = 0;
    return {
      writes: () => writes,
      port: {
        ...pod.port,
        async write(target, body, type, cond) {
          if (cond.ifMatch) {
            writes += 1;
            if (writes <= times)
              await pod.put(
                id,
                `${await pod.text(id)}\n<${url(id)}#it> <https://other.example/ns#edit> "${writes}".`,
              );
          }
          return pod.port.write(target, body, type, cond);
        },
      },
    };
  }

  it("applies the change to the newer version after one conflict, losing neither", async () => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    const race = racing(1);
    const { call } = await connect(race.port);
    await call("tasks_update", { id, done: true });
    expect(race.writes()).toBe(2);
    expect(await stored(id)).toMatchObject({ state: "closed" });
    expect(await pod.text(id)).toContain("other.example/ns#edit");
  });

  it("gives up after a second conflict without overwriting", async () => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    const race = racing(5);
    const { refuse } = await connect(race.port);
    expect(await refuse("tasks_update", { id, done: true })).toMatch(/nothing was saved/);
    expect(race.writes()).toBe(2);
    expect(await stored(id)).toMatchObject({ state: "open" });
  });

  it("refuses to change a document whose version the pod does not give, or gives weakly", async () => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    for (const etag of [undefined, 'W/"1"', "*"]) {
      const write = vi.fn(pod.port.write);
      const { refuse } = await connect({
        ...pod.port,
        write,
        read: async (target, options) => ({ ...(await pod.port.read(target, options)), etag }),
      });
      expect(await refuse("tasks_update", { id, done: true })).toMatch(/ETag/);
      expect(write).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["https://evil.example/tasks/a.ttl", /not an item in this pod/],
    ["../bob/tasks/a.ttl", /not an item in this pod/],
    ["tasks/projects/inbox/", /not an item in this pod/],
    ["tasks/projects/inbox/none.ttl", /no such task/],
    ["tasks/projects/inbox.ttl", /not a task/],
    ["profile/card", /no such task/],
    ["private/pkg/mcp-policy.ttl", /no such task/],
    ["agent/memory/a.ttl", /no such task/],
    ["agent%2Fmemory/a.ttl", /not an item in this pod/],
    [".acl", /not a task/],
  ])("refuses the id %s", async (target, message) => {
    const write = vi.fn(pod.port.write);
    const { refuse } = await connect({ ...pod.port, write });
    expect(await refuse("tasks_update", { id: target, title: "Taken" })).toMatch(message);
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    [{}, /Say what to change/],
    [{ dueTime: "09:00" }, /needs due/],
    [{ due: "none", dueTime: "09:00" }, /needs due/],
    [{ due: "tomorrow" }, /Pass timeZone/],
  ])("explains what is wrong with %j", async (input, message) => {
    await seed.task(pod, "inbox", "a", { title: "A" });
    const { refuse } = await connect(pod.port);
    expect(await refuse("tasks_update", { id, ...input })).toMatch(message);
  });
});
