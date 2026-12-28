// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Ticking off a repeating task: the finished copy, the next date, and what can go wrong. */
import { parseTask } from "@jeswr/solid-task-model";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Parser, Store } from "n3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { limitChange } from "../src/everyday/reader.js";
import { nextDue, type TaskRule } from "../src/everyday/task-repeat.js";
import type { PodPort } from "../src/pod-port.js";
import { connect, type EverydayPod, everydayPod, seed, url } from "./everyday-pod.js";

const ID = "tasks/projects/home/bins.ttl";
const FOLDER = "tasks/projects/home/";
const NOW = new Date("2027-01-05T08:00:00Z");
const WEEKLY = 's:frequency "WEEKLY"';
let pod: EverydayPod;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  pod = await everydayPod();
  await seed.list(pod, "home", "Home");
});
afterEach(() => vi.useRealTimers());

async function bins(rule: string, extra = "", due = "2027-01-05T00:00:00Z", day = "2027-01-05") {
  await seed.task(pod, "home", "bins", {
    title: "Bins",
    description: "Green one",
    dueDate: new Date(due),
    priority: "high",
  });
  await pod.put(
    ID,
    `@prefix s: <${NS.SCHEDULING}>. @prefix schema: <${NS.SCHEMA}>. @prefix xsd: <${NS.XSD}>.
    ${await pod.text(ID)}
    <${url(ID)}#it> ${day ? `s:dueTime "${day}"^^xsd:date;` : ""} ${extra} s:recurrence [ a s:RecurrenceRule; ${rule} ];
      <https://other.example/ns#ref> "keep me".`,
  );
}
const read = async (path: string) => {
  const dataset = new Store(new Parser({ baseIRI: url(path) }).parse(await pod.text(path)));
  return { data: parseTask(url(path), dataset), dataset };
};
const tasks = () => pod.paths().filter((path) => path.startsWith(FOLDER));
const complete = async (port: PodPort = pod.port) =>
  (await connect(port, { timeZone: "Europe/London" })).call("tasks_update", {
    id: ID,
    done: true,
  });
const refused = async (port: PodPort) =>
  (await connect(port, { timeZone: "Europe/London" })).refuse("tasks_update", {
    id: ID,
    done: true,
  });

describe("completing a repeating task", () => {
  it.each([
    ["stalled step", 6_000, 5_000],
    ["whole operation", 4_000, 30_000],
  ] as const)("stops at the default limit for a %s and never sends a late mutation", async (_where, step, limit) => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
    const remove = vi.fn<PodPort["delete"]>(async () => {});
    const run = limitChange(
      {
        ...pod.port,
        delete: remove,
        async head() {
          await new Promise((resolve) => setTimeout(resolve, step));
          return { exists: true };
        },
      },
      "tasks_list",
      async (port, target: string) => {
        for (let i = 0; i < 8; i++) await port.head?.(target);
        await port.delete(target);
      },
    );
    const pending = expect(run(url(ID))).rejects.toThrow(/too long/);
    await vi.advanceTimersByTimeAsync(limit + 1);
    await pending;
    await vi.advanceTimersByTimeAsync(step);
    expect(remove).not.toHaveBeenCalled();
  });

  it("allows both halves of a slow completion to finish while the pod keeps answering", async () => {
    await bins(WEEKLY);
    vi.useRealTimers();
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
    let start!: () => void;
    const writing = new Promise<void>((resolve) => {
      start = resolve;
    });
    let writes = 0;
    const result = complete({
      ...pod.port,
      async write(...args) {
        writes++;
        start();
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return pod.port.write(...args);
      },
    });
    const outcome = result.catch((error: unknown) => error);
    await writing;
    await vi.advanceTimersByTimeAsync(6_100);
    expect(await outcome).toMatchObject({ updated: { done: false, due: "2027-01-12" } });
    expect(writes).toBe(2);
    expect(tasks()).toHaveLength(2);
    expect((await read(tasks().find((path) => path !== ID) as string)).data?.state).toBe("closed");
  });

  it("keeps the finished one and moves the task to its next date", async () => {
    await bins(
      WEEKLY,
      's:hasReminder [ a s:Reminder; s:triggerTime "2027-01-04T19:00:00Z"^^xsd:dateTime ];',
    );
    const { updated, hint } = await complete();
    expect(updated).toMatchObject({ id: ID, done: false, due: "2027-01-12", repeats: true });
    expect(hint).toBe("Done for Tue 5 Jan 2027. It repeats, so it is now due Tue 12 Jan 2027.");
    expect(tasks()).toHaveLength(2);
    const copy = tasks().find((path) => path !== ID) as string;
    const finished = await read(copy);
    expect(finished.data).toMatchObject({
      title: "Bins",
      description: "Green one",
      state: "closed",
      endedAt: NOW,
      clonedFrom: `${url(ID)}#it`,
      dueDate: new Date("2027-01-05T00:00:00Z"),
    });
    const text = await pod.text(copy);
    expect(text).toContain("keep me");
    expect(text).not.toMatch(/recurrence|hasReminder|WEEKLY|triggerTime/);
    // Both name the copy, which is how the Tasks app knows the two saves belong together.
    const mark = DataFactory.namedNode(`${NS.SCHEDULING}completionOperation`);
    const named = DataFactory.namedNode(url(copy));
    expect(finished.dataset.countQuads(null, mark, named, null)).toBe(1);
    const original = await read(ID);
    expect(original.dataset.countQuads(null, mark, named, null)).toBe(1);
    expect(await pod.text(ID)).toContain("2027-01-11T19:00:00.000Z");
    expect(await pod.text(ID)).toContain("keep me");
  });

  it("says so when the next date has passed as well", async () => {
    await bins('s:frequency "DAILY"', "", "2027-01-02T00:00:00Z", "2027-01-02");
    expect((await complete()).hint).toMatch(/now due Sun 3 Jan 2027\. That has passed as well/);
  });

  it("closes it after the last time, counting the finished ones", async () => {
    await bins('s:frequency "WEEKLY"; s:count 2');
    expect((await complete()).updated.done).toBe(false);
    const last = await complete();
    expect(last.updated.done).toBe(true);
    expect(last.hint).toMatch(/last time/);
    expect(tasks()).toHaveLength(2);
  });

  it("closes it when the rule ends first, or when asked to stop", async () => {
    await bins('s:frequency "WEEKLY"; s:until "2027-01-11"^^xsd:date');
    expect((await complete()).updated.done).toBe(true);
    await bins('s:frequency "WEEKLY"');
    const { call } = await connect(pod.port);
    const stopped = await call("tasks_update", { id: ID, done: true, stopRepeating: true });
    expect(stopped.updated.done).toBe(true);
    expect(tasks()).toEqual([ID]);
  });

  it("does not make a second finished copy when the first try stopped half way", async () => {
    await bins('s:frequency "WEEKLY"');
    const failing: PodPort = {
      ...pod.port,
      async write(target, body, type, cond) {
        if (cond.ifMatch) throw new Error("connection lost");
        return pod.port.write(target, body, type, cond);
      },
      async delete() {
        throw new Error("connection lost");
      },
    };
    expect(await refused(failing)).toMatch(/half made.*tasks_list/);
    expect(tasks()).toHaveLength(2);
    const copy = tasks().find((path) => path !== ID) as string;
    const unreadableCopy: PodPort = {
      ...pod.port,
      async read(target, options) {
        if (target === url(copy)) throw Object.assign(new Error("unreadable"), { status: 503 });
        return pod.port.read(target, options);
      },
    };
    expect(await refused(unreadableCopy)).toMatch(/could not all be read.*nothing was changed/i);
    expect(tasks()).toHaveLength(2);
    expect((await complete()).updated.due).toBe("2027-01-12");
    expect(tasks()).toHaveLength(2);
  });

  it("checks the original version before creating a finished copy", async () => {
    await bins('s:frequency "WEEKLY"');
    const write = vi.fn(pod.port.write);
    const remove = vi.fn<PodPort["delete"]>(async () => {
      throw new Error("refused");
    });
    const port: PodPort = {
      ...pod.port,
      write,
      delete: remove,
      async read(target, options) {
        const read = await pod.port.read(target, options);
        return target === url(ID) ? { ...read, etag: 'W/"old"' } : read;
      },
    };
    expect(await refused(port)).toMatch(/ETag/);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(tasks()).toEqual([ID]);
  });

  it("takes the copy back when someone else changed the task meanwhile", async () => {
    await bins('s:frequency "WEEKLY"');
    const racing: PodPort = {
      ...pod.port,
      async write(target, body, type, cond) {
        if (cond.ifMatch)
          await pod.put(ID, `${await pod.text(ID)}\n<#x> <https://a.example/b> 1 .`);
        return pod.port.write(target, body, type, cond);
      },
    };
    expect(await refused(racing)).toMatch(/Someone else changed this.*nothing was saved/);
    expect(tasks()).toEqual([ID]);
    expect((await read(ID)).data?.dueDate).toEqual(new Date("2027-01-05T00:00:00Z"));
  });

  it("notices that the change was saved although the answer was lost", async () => {
    await bins('s:frequency "WEEKLY"');
    const lossy: PodPort = {
      ...pod.port,
      async write(target, body, type, cond) {
        const result = await pod.port.write(target, body, type, cond);
        if (cond.ifMatch) throw new Error("connection lost");
        return result;
      },
    };
    expect((await complete(lossy)).updated.due).toBe("2027-01-12");
    expect(tasks()).toHaveLength(2);
  });

  it("does it in a shared list without asking, as no new words are shared", async () => {
    await bins('s:frequency "WEEKLY"');
    await pod.share("tasks/projects/home/", "https://pod.example/bob/profile/card#me");
    expect((await complete()).updated.due).toBe("2027-01-12");
  });

  it("leaves a task with sharing of its own to the app, as the finished one would not have it", async () => {
    await bins('s:frequency "WEEKLY"');
    await pod.share(ID, "https://pod.example/bob/profile/card#me");
    const before = await pod.text(ID);
    expect(await refused(pod.port)).toMatch(/sharing settings of its own/);
    expect(tasks().filter((path) => !path.endsWith(".acl"))).toEqual([ID]);
    expect(await pod.text(ID)).toBe(before);
  });

  it("refuses where nobody can say who sees the copy", async () => {
    await bins('s:frequency "WEEKLY"');
    const port: PodPort = {
      ...pod.port,
      head: async (target) => ({ ...(await pod.port.head?.(target)), acr: [`${target}.acr`] }),
    };
    expect(await refused(port)).toMatch(/could not confirm who can see/);
    expect(tasks()).toEqual([ID]);
  });

  it("refuses a rule it does not know, and other changes in the same call", async () => {
    await bins('s:frequency "YEARLY"; schema:byDay schema:Monday');
    expect(await refused(pod.port)).toMatch(/tick it off in the Tasks app/);
    const { refuse } = await connect(pod.port);
    expect(await refuse("tasks_update", { id: ID, done: true, title: "x" })).toMatch(/own/);
    expect(tasks()).toEqual([ID]);
  });
});

describe("nextDue", () => {
  const rule = (value: TaskRule["rule"], position?: number): TaskRule => ({
    rule: value,
    position,
  });
  it.each([
    ["2027-01-31", rule({ frequency: "MONTHLY" }), "2027-03-31"],
    ["2028-02-29", rule({ frequency: "YEARLY" }), "2032-02-29"],
    ["2027-01-12", rule({ frequency: "MONTHLY", byDay: ["TU"] }, 2), "2027-02-09"],
    ["2027-01-25", rule({ frequency: "MONTHLY", byDay: ["MO"] }, -1), "2027-02-22"],
    ["2027-03-29", rule({ frequency: "MONTHLY", byDay: ["MO"] }, 5), "2027-05-31"],
    ["2027-01-08", rule({ frequency: "WEEKLY", interval: 2, byDay: ["MO", "FR"] }), "2027-01-18"],
  ] as const)("%s", (due, value, next) => {
    expect(nextDue(value, due, "Europe/London")).toBe(next);
  });
  it("keeps the clock time across a clock change", () => {
    expect(
      nextDue(rule({ frequency: "WEEKLY" }), new Date("2027-03-24T09:00:00Z"), "Europe/London"),
    ).toEqual(new Date("2027-03-31T08:00:00Z"));
  });
});
