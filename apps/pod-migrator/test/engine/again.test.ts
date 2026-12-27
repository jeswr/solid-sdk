// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Running a move again: nothing is copied twice, a stopped run is finished, and what the person
// changed in the meantime stays as it is.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type EffectivePolicy,
  executeMigration,
  finalizePlan,
  type MigrationPlan,
  planMigration,
  type Resolutions,
} from "../../src/engine/index.js";
import { leftUnshared, nameBefore, nameBeside } from "../../src/engine/places.js";
import type { FakePod, Stored } from "./fake-pod.js";
import { acl, grant, pods, policy, resolve, stranger } from "./helpers.js";

const text = (pod: FakePod, path: string) =>
  new TextDecoder().decode(pod.data.get(pod.root + path)?.bytes);
const sidesOf = ({ source, target }: { source: FakePod; target: FakePod }) => ({
  source: source.side(),
  target: target.side(),
});
type Sides = ReturnType<typeof sidesOf>;
async function run(
  sides: Sides,
  extra: Partial<Parameters<typeof planMigration>[0]> = {},
  answers: (plan: MigrationPlan) => Resolutions = resolve,
) {
  const plan = await planMigration({ ...sides, ...extra });
  const result = await executeMigration(finalizePlan(plan, answers(plan)), sides);
  expect(result).toMatchObject({ failed: [], verified: true });
  return { plan, result };
}
afterEach(() => vi.unstubAllGlobals());

describe("linked data that is moved again with its links updated", () => {
  const files = {
    "a.ttl": '<#it> <urn:p> <b.ttl#x>, <OLDb.ttl#x>, <OLDa.ttl>, "note"; <urn:q> <OLDc.ttl>.',
    "b.ttl": "<#x> <urn:p> <OLDa.ttl#it>, <OLDb.ttl>, <OLDc.ttl>.",
    "c.ttl": "<#c> <urn:p> <OLDb.ttl>, <https://elsewhere.example/>.",
    "d.jsonld": '{"@id":"#d","urn:p":[{"@id":"OLDb.ttl"},{"@id":"OLDd.jsonld"}]}',
    "page.html": '<a href="OLDb.ttl">b</a>',
  };
  async function linked(theirs: Record<string, string>) {
    const both = await pods("wac", "wac");
    const { source, target } = both;
    for (const [path, body] of Object.entries(files))
      source.store(
        source.root + path,
        body.replaceAll("OLD", source.root),
        path.endsWith(".ttl")
          ? "text/turtle"
          : path.endsWith(".html")
            ? "text/html"
            : "application/ld+json",
      );
    for (const [path, body] of Object.entries(theirs))
      target.store(target.root + path, body, "text/turtle");
    return { ...both, sides: sidesOf(both) };
  }

  it.each([
    ["one other file", ["b.ttl"]],
    ["files that lead to each other", ["a.ttl", "b.ttl", "c.ttl"]],
    ["every file", Object.keys(files)],
  ])("is not copied again beside %s", async (_name, names) => {
    const theirs = Object.fromEntries(names.map((name) => [name, "<#theirs> <urn:p> 1 ."]));
    const { target, sides } = await linked(theirs);
    const first = await run(sides, { rewriteIris: true });
    expect(first.result.copied).toHaveLength(5);
    const at = (name: string) =>
      target.root + (names.includes(name) ? name.replace(".", "-from-old-pod.") : name);
    expect(text(target, at("a.ttl").slice(target.root.length))).toContain(`<${at("b.ttl")}#x>`);
    const before = [...target.data];
    for (const _again of [2, 3]) {
      const { plan, result } = await run(sides, { rewriteIris: true });
      expect(result.copied).toEqual([]);
      expect(plan.resources.filter((item) => item.already)).toHaveLength(5);
    }
    expect([...target.data]).toEqual(before);
  });

  it("is not copied again when a file it leads to was changed in the new pod", async () => {
    const { target, sides } = await linked({});
    await run(sides, { rewriteIris: true });
    target.store(`${target.root}b.ttl`, "<#x> <urn:p> 2 .", "text/turtle");
    const a = target.data.get(`${target.root}a.ttl`);
    for (const copied of [[`${target.root}b-from-old-pod.ttl`], []]) {
      const plan = await planMigration({ ...sides, rewriteIris: true });
      const result = await executeMigration(
        finalizePlan(plan, resolve(plan, { "update-links": "skip" })),
        sides,
      );
      expect(result).toMatchObject({ failed: [], verified: false, copied });
      expect(target.data.get(`${target.root}a.ttl`)).toEqual(a);
      expect(result.skipped.filter((item) => /links/.test(item.reason))).toHaveLength(3);
    }
  });

  it("is not copied again when the person left out the other file", async () => {
    const { source, sides } = await linked({ "b.ttl": "<#theirs> <urn:p> 1 ." });
    const keepTheirs = (plan: MigrationPlan) => ({
      ...resolve(plan),
      [`target-exists:${source.root}b.ttl:`]: "skip" as const,
    });
    expect((await run(sides, { rewriteIris: true }, keepTheirs)).result.copied).toHaveLength(4);
    expect((await run(sides, { rewriteIris: true }, keepTheirs)).result.copied).toEqual([]);
  });

  it("is still copied when the file there says something else, or is no linked data", async () => {
    const { target, sides } = await linked({
      "a.ttl": "<#it> <urn:p> <b-from-old-pod.ttl#x>, <x-from-old-pod.ttl>.",
      "c.ttl": "<#c> <urn:p> <c-from-old-pod.ttl>.",
      "page.html": "<p>theirs</p>",
      "d.jsonld": "not linked data",
    });
    const { result } = await run(sides, { rewriteIris: true });
    expect(result.copied).toContain(`${target.root}a-from-old-pod.ttl`);
    expect(result.copied).toContain(`${target.root}page-from-old-pod.html`);
    expect(result.copied).toContain(`${target.root}d-from-old-pod.jsonld`);
    expect((await run(sides, { rewriteIris: true })).result.copied).toEqual([]);
  });

  it("knows the names it gives", () => {
    const at = "https://pod.example/a/";
    for (const name of ["list.ttl", "README", "backup.tar.gz", ".settings"])
      for (const attempt of [1, 2, 11])
        expect(nameBefore(nameBeside(at + name, attempt))).toBe(at + name);
    expect(nameBefore(`${at}list.ttl`)).toBeUndefined();
  });
});

describe.each(["wac", "acp"] as const)("sharing in a new pod with %s rules", (system) => {
  const friend = policy(grant([[{ kind: "agent", webId: stranger }]]));
  const readers = async (pod: FakePod, path: string) =>
    [...(await pod.permissions(pod.root + path, { agent: stranger }))].sort();
  async function moved(paths = ["1.txt", "2.txt"]) {
    const both = await pods("wac", system);
    for (const path of paths) {
      const url = both.source.root + path;
      both.source.store(url, path);
      both.source.setAcl(url, await acl(both.source, url, friend));
    }
    return { ...both, sides: sidesOf(both) };
  }
  const makePrivate = async (pod: FakePod, path: string) =>
    pod.setAcl(pod.root + path, await acl(pod, pod.root + path));
  const question = (plan: MigrationPlan) =>
    plan.report.filter((item) => item.kind === "not-shared");
  /** Ends when every file is in, so before anything is shared. */
  async function stopped(sides: Sides) {
    const stop = new AbortController();
    const plan = await planMigration(sides);
    return executeMigration(finalizePlan(plan, resolve(plan)), {
      ...sides,
      signal: stop.signal,
      onProgress: ({ phase, done, total }) => {
        if (phase === "copy" && done === total) stop.abort();
      },
    });
  }

  it("that the person took away is not given back, but asked about once for all", async () => {
    const { source, target, sides } = await moved();
    const first = await run(sides);
    expect(first.result.unshared).toBeUndefined();
    expect(await readers(target, "1.txt")).toEqual(["read"]);
    for (const path of ["1.txt", "2.txt"]) await makePrivate(target, path);
    const { plan, result } = await run(sides, { unshared: first.result.unshared });
    expect(question(plan)).toMatchObject([
      {
        severity: "needs-decision",
        recommended: "owner-only",
        resourceUrl: source.root,
        affected: [`${source.root}1.txt`, `${source.root}2.txt`],
      },
    ]);
    expect(await readers(target, "1.txt")).toEqual([]);
    expect(result.stillPrivate).toEqual([`${target.root}1.txt`, `${target.root}2.txt`]);
  });

  it("is given back when the person says so, as on another device", async () => {
    const { target, sides } = await moved();
    await stopped(sides);
    const again = (plan: MigrationPlan) => resolve(plan, { "not-shared": "per-resource" });
    const { result } = await run(sides, {}, again);
    expect(result).toMatchObject({ copied: [] });
    expect(result.stillPrivate).toBeUndefined();
    for (const path of ["1.txt", "2.txt"]) expect(await readers(target, path)).toEqual(["read"]);
  });

  it("is finished without a question for what the record names, also after another stop", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    expect(leftUnshared()).toEqual([]);
    const { target, sides } = await moved();
    const waiting = [`${target.root}1.txt`, `${target.root}2.txt`];
    expect((await stopped(sides)).unshared).toEqual(waiting);
    expect(leftUnshared()).toEqual(waiting);
    // The next run ends before it does anything.
    const plan = await planMigration({ ...sides, unshared: leftUnshared() });
    expect(question(plan)).toEqual([]);
    const cancelled = await executeMigration(finalizePlan(plan, resolve(plan)), {
      ...sides,
      signal: AbortSignal.abort(),
    });
    expect(cancelled).toMatchObject({ cancelled: true, unshared: waiting });
    await makePrivate(target, "2.txt");
    const { result } = await run(sides, { unshared: leftUnshared() });
    expect(result.unshared).toBeUndefined();
    expect(leftUnshared()).toEqual([]);
    expect(await readers(target, "1.txt")).toEqual(["read"]);
  });

  it.each([
    ["the record does", true],
    ["the person does", false],
  ])("never replaces private rules in other words, whatever %s say", async (_who, known) => {
    const { target, sides } = await moved(["1.txt"]);
    const { unshared } = await stopped(sides);
    const url = `${target.root}1.txt`;
    const own = target.access.get(target.acl(url)) as Stored;
    // The same rules under a name of the person's own.
    target.setAcl(
      url,
      new TextDecoder().decode(own.bytes).replaceAll(/(authorization|policy)-0/g, "mine"),
    );
    const before = target.access.get(target.acl(url));
    const { plan, result } = await run(sides, known ? { unshared } : {}, (plan) =>
      resolve(plan, { "not-shared": "per-resource" }),
    );
    expect(question(plan)).toEqual([]);
    expect(result.stillPrivate).toEqual([url]);
    expect(target.access.get(target.acl(url))).toBe(before);
  });

  it("is asked about when the copy has no rules of its own, whatever the record says", async () => {
    const { target, sides } = await moved(["1.txt"]);
    const { unshared } = await stopped(sides);
    target.access.delete(target.acl(`${target.root}1.txt`));
    const { plan } = await run(sides, { unshared }, (plan) =>
      resolve(plan, { "not-shared": "per-resource" }),
    );
    expect(question(plan)).toHaveLength(1);
    expect(await readers(target, "1.txt")).toEqual(["read"]);
  });

  it("needs no answer for files that are left out", async () => {
    const { source, target, sides } = await moved();
    await stopped(sides);
    const plan = await planMigration(sides);
    const { [question(plan)[0]?.id as string]: _open, ...answers } = resolve(plan);
    expect(() => finalizePlan(plan, answers, [`${source.root}1.txt`])).toThrow("Resolve");
    const all = [`${source.root}1.txt`, `${source.root}2.txt`];
    const result = await executeMigration(finalizePlan(plan, answers, all), sides);
    expect(result.stillPrivate).toBeUndefined();
    expect(await readers(target, "1.txt")).toEqual([]);
  });

  it("is no question for files that nobody else could open", async () => {
    const { source, target, sides } = await moved(["1.txt"]);
    source.store(`${source.root}mine.txt`, "mine");
    await run(sides, { leaving: true });
    await makePrivate(target, "mine.txt");
    expect(question(await planMigration({ ...sides, leaving: true }))).toEqual([]);
  });

  it("asks about a group only when it could be let in", async () => {
    const { source, target, sides } = await moved(["1.txt"]);
    const group = `${source.root}friends#all`;
    source.store(
      `${source.root}friends`,
      `<#all> <http://www.w3.org/2006/vcard/ns#hasMember> <${stranger}>.`,
      "text/turtle",
    );
    const open = async (path: string, extra: EffectivePolicy) =>
      source.setAcl(source.root + path, await acl(source, source.root + path, extra));
    await open("friends", policy(grant()));
    await open("1.txt", policy(grant([[{ kind: "group", group }]])));
    await run(sides, { leaving: true });
    await makePrivate(target, "1.txt");
    const { plan } = await run(sides, { leaving: true }, (plan) =>
      resolve(plan, { "not-shared": "per-resource", "group-unsupported": "expand" }),
    );
    expect(question(plan)[0]?.affected).toContain(`${source.root}1.txt`);
    // WAC lets the group in itself, which this fake server reads from its own pod only.
    if (system === "acp") expect(await readers(target, "1.txt")).toEqual(["read"]);
  });

  /** An empty file with the rules that a run writes before the file's content. */
  async function emptied(rules: "own" | "other" | "none") {
    const made = await moved(["1.txt"]);
    const { target, sides } = made;
    const url = `${target.root}1.txt`;
    // Stop on the actual lock. Replacing a completed file with an empty
    // one is an owner edit, covered separately by the ownership tests.
    const stop = new AbortController();
    target.afterWrite = (written) => {
      if (written === target.acl(url)) stop.abort();
    };
    const plan = await planMigration(sides);
    const first = await executeMigration(finalizePlan(plan, resolve(plan)), {
      ...sides,
      signal: stop.signal,
    });
    expect(first.cancelled).toBe(true);
    expect(target.data.get(url)?.bytes.length).toBe(0);
    target.afterWrite = undefined;
    const own = new TextDecoder().decode((target.access.get(target.acl(url)) as Stored).bytes);
    if (rules === "none") target.access.delete(target.acl(url));
    if (rules === "other") target.setAcl(url, own.replaceAll(/(authorization|policy)-0/g, "mine"));
    return made;
  }

  it("is set on a file that an interrupted run left empty", async () => {
    const { target, sides } = await emptied("own");
    const { plan, result } = await run(sides);
    expect(plan.report.find((item) => item.kind === "target-exists")?.recommended).toBe(
      "overwrite",
    );
    expect(result.copied).toEqual([`${target.root}1.txt`]);
    expect(result.stillPrivate).toBeUndefined();
    expect(text(target, "1.txt")).toBe("1.txt");
    expect(await readers(target, "1.txt")).toEqual(["read"]);
  });

  it("is remembered for such a file when that run ends early too", async () => {
    const { target, sides } = await emptied("own");
    expect((await stopped(sides)).unshared).toEqual([`${target.root}1.txt`]);
  });

  it.each([
    "other",
    "none",
  ] as const)("stays as it is on an empty file with %s rules of its own, which the report lists", async (rules) => {
    const { target, sides } = await emptied(rules);
    const before = target.access.get(target.acl(`${target.root}1.txt`));
    const { result } = await run(sides, {}, (plan) => {
      expect(plan.report.find((item) => item.kind === "target-exists")?.recommended).toBe(
        "per-resource",
      );
      return resolve(plan, { "target-exists": "overwrite" });
    });
    expect(text(target, "1.txt")).toBe("1.txt");
    expect(result.stillPrivate).toEqual([`${target.root}1.txt`]);
    expect(result.unshared).toBeUndefined();
    expect(target.access.get(target.acl(`${target.root}1.txt`))).toBe(before);
  });
});
