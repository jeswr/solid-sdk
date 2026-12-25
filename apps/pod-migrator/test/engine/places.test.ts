// AUTHORED-BY Claude Opus 5.6
// Whoever follows every suggestion ends up with every file, and no file is open to more people.
import { describe, expect, it } from "vitest";
import { executeMigration } from "../../src/engine/executor.js";
import { nameBeside, notCopied, withPlaces } from "../../src/engine/places.js";
import { finalizePlan, planMigration } from "../../src/engine/planner.js";
import type { Mode } from "../../src/engine/types.js";
import type { FakePod } from "./fake-pod.js";
import { acl, grant, pods, policy, resolve, stranger } from "./helpers.js";

const text = (pod: FakePod, path: string) => {
  const stored = pod.data.get(pod.root + path);
  return stored && new TextDecoder().decode(stored.bytes);
};
const open = (modes: Mode[], appliesTo: "both" | "resource" | "members" = "both") =>
  policy(grant(undefined, { modes: new Set(modes), appliesTo }));
async function shared(system: "wac" | "acp" = "wac", rules = open(["read", "append"])) {
  const { source, target } = await pods("wac", system);
  source.store(`${source.root}public/`, "", "text/turtle");
  source.store(`${source.root}public/diary`, "mine");
  source.store(`${source.root}public/deep/`, "", "text/turtle");
  source.store(`${source.root}public/deep/more`, "also mine");
  target.store(`${target.root}public/`, "", "text/turtle");
  target.setAcl(`${target.root}public/`, await acl(target, `${target.root}public/`, rules));
  return { source, target, sides: { source: source.side(), target: target.side() } };
}
/** Plans, takes every suggestion, and runs. */
async function follow(sides: Awaited<ReturnType<typeof shared>>["sides"], extra = {}) {
  const plan = await planMigration({ ...sides, ...extra });
  const answers = resolve(plan);
  expect(
    [...notCopied(plan, answers, [], sides.target.root)].filter((url) => !url.endsWith("/")),
  ).toEqual([]);
  const result = await executeMigration(finalizePlan(plan, answers), sides);
  expect(result.failed).toEqual([]);
  expect(result.verified).toBe(true);
  return { plan, result };
}

describe("a folder of the new pod that others can change", () => {
  it.each([
    ["wac", open(["read", "append"])],
    ["wac", open(["append"], "resource")],
    ["wac", open(["append"], "members")],
    ["wac", open(["write"])],
    ["acp", open(["append"], "resource")],
    // In ACP, what a folder passes on is added to each file's own rules.
    ["acp", open(["read"])],
  ] as const)("is left alone, and the old folder goes next to it (%s, %#)", async (system, rules) => {
    const { target, sides } = await shared(system, rules);
    const before = target.access.get(target.acl(`${target.root}public/`));
    const { plan, result } = await follow(sides);
    expect(plan.report.find((item) => item.kind === "target-exists")).toMatchObject({
      severity: "info",
      resourceUrl: `${sides.source.root}public/`,
      explanation: expect.stringContaining(`${target.root}public-from-old-pod/`),
    });
    expect(text(target, "public-from-old-pod/diary")).toBe("mine");
    expect(text(target, "public-from-old-pod/deep/more")).toBe("also mine");
    for (const url of result.copied)
      for (const agent of [undefined, stranger])
        expect((await target.permissions(url, { agent })).size, url).toBe(0);
    expect(target.access.get(target.acl(`${target.root}public/`))).toBe(before);
    expect([...target.data.keys()].filter((url) => url.includes("/public/"))).toEqual([
      `${target.root}public/`,
    ]);
  });

  it("goes back to the same place in the next run, and copies only what is missing", async () => {
    const { source, sides } = await shared();
    await follow(sides);
    source.store(`${source.root}public/new`, "later");
    const { plan, result } = await follow(sides);
    expect(result.copied).toEqual([`${sides.target.root}public-from-old-pod/new`]);
    expect(plan.resources.filter((item) => item.already)).toHaveLength(2);
  });

  it("is a question when its rules can't be read", async () => {
    const { source, target, sides } = await shared();
    target.denied.set(`GET ${target.acl(`${target.root}public/`)}`, 403);
    const plan = await planMigration(sides);
    const item = plan.report.find((entry) => entry.kind === "target-exists");
    expect(item).toMatchObject({ severity: "needs-decision", recommended: "skip" });
    expect(notCopied(plan, resolve(plan), [], target.root)).toContain(`${source.root}public/diary`);
  });

  it("takes a name that neither pod uses", async () => {
    const { source, target, sides } = await shared();
    source.store(`${source.root}public-from-old-pod`, "a file of mine");
    target.store(`${target.root}public-from-old-pod-2/`, "", "text/turtle");
    target.setAcl(
      `${target.root}public-from-old-pod-2/`,
      await acl(target, `${target.root}public-from-old-pod-2/`, open(["write"])),
    );
    target.store(`${target.root}public-from-old-pod-3`, "a file that is there");
    await follow(sides);
    expect(text(target, "public-from-old-pod-4/diary")).toBe("mine");
    expect(text(target, "public-from-old-pod")).toBe("a file of mine");
  });

  it("leaves links leading to the folder's new name", async () => {
    const { source, target, sides } = await shared();
    source.store(
      `${source.root}list.ttl`,
      `<#a> <http://schema.org/url> <${source.root}public/diary>.`,
      "text/turtle",
    );
    await follow(sides, { rewriteIris: true });
    expect(text(target, "list.ttl")).toContain(`${target.root}public-from-old-pod/diary`);
  });
});

describe("a file the new pod has under the same name", () => {
  async function clash(theirs: string | undefined, ours = "mine") {
    const { source, target } = await pods("wac", "wac");
    source.store(`${source.root}list.txt`, ours);
    source.setAcl(
      `${source.root}list.txt`,
      await acl(source, `${source.root}list.txt`, policy(grant())),
    );
    if (theirs !== undefined) target.store(`${target.root}list.txt`, theirs);
    return { source, target, sides: { source: source.side(), target: target.side() } };
  }

  it("stays, and the old one is copied next to it with its own sharing", async () => {
    const { target, sides } = await clash("theirs");
    const { plan, result } = await follow(sides);
    expect(result.copied).toEqual([`${target.root}list-from-old-pod.txt`]);
    expect(text(target, "list.txt")).toBe("theirs");
    expect(text(target, "list-from-old-pod.txt")).toBe("mine");
    expect(await target.permissions(`${target.root}list-from-old-pod.txt`)).toEqual(
      new Set(["read"]),
    );
    expect((await target.permissions(`${target.root}list.txt`)).size).toBe(0);
    const again = await follow(sides);
    expect(again.result.copied).toEqual([]);
    expect(again.plan.resources).toContainEqual(
      expect.objectContaining({ targetUrl: `${target.root}list-from-old-pod.txt`, already: true }),
    );
    expect(plan.resources).toContainEqual(
      expect.objectContaining({ targetUrl: `${target.root}list.txt` }),
    );
  });

  it("is not copied again when it is the same file", async () => {
    const { target, sides } = await clash("mine");
    const { plan, result } = await follow(sides);
    expect(result.copied).toEqual([]);
    expect(plan.report.find((item) => item.kind === "target-exists")).toMatchObject({
      severity: "info",
      explanation: expect.stringContaining("The same file"),
    });
    expect([...target.data.keys()]).toHaveLength(2);
  });

  it("is recognised in linked data with letters beyond English", async () => {
    const { source, target, sides } = await clash(undefined);
    for (const pod of [source, target]) {
      pod.store(`${pod.root}empty/`, "", "text/turtle");
      pod.store(`${pod.root}who.ttl`, '<#a> <http://schema.org/name> "Zoë".', "text/turtle");
      const url = `${pod.root}who.ttl`;
      const ld = `[{"@id":"${url}#a","http://schema.org/name":[{"@value":"Zoë"}]}]`;
      const real = pod.fetch;
      Object.assign(pod, {
        fetch: (async (input, init) =>
          new URL(String(input)).href === url &&
          new Headers(init?.headers).get("accept") === "application/ld+json"
            ? new Response(ld, { headers: { "content-type": "application/ld+json" } })
            : real(input, init)) satisfies typeof fetch,
      });
    }
    const { result } = await follow({ source: source.side(), target: target.side() });
    expect(result.copied).toEqual([`${sides.target.root}list.txt`]);
  });

  it("skips a name next to it that holds something else", async () => {
    const { target, sides } = await clash("theirs");
    target.store(`${target.root}list-from-old-pod.txt`, "theirs too");
    await follow(sides);
    expect(text(target, "list-from-old-pod-2.txt")).toBe("mine");
  });

  it("can still be replaced, or kept alone", async () => {
    const { source, target, sides } = await clash("theirs");
    const plan = await planMigration(sides);
    const keep = resolve(plan, { "target-exists": "skip" });
    expect(notCopied(plan, keep, [], target.root)).toContain(`${source.root}list.txt`);
    await executeMigration(finalizePlan(plan, keep), sides);
    expect(text(target, "list.txt")).toBe("theirs");
    const next = await planMigration(sides);
    const replace = finalizePlan(next, resolve(next, { "target-exists": "overwrite" }));
    expect((await executeMigration(replace, sides)).verified).toBe(true);
    expect(text(target, "list.txt")).toBe("mine");
  });

  it("is never the new account's own profile", async () => {
    const { source, target, sides } = await clash(undefined);
    for (const [pod, body] of [
      [source, "old card"],
      [target, "new card"],
    ] as const) {
      pod.store(`${pod.root}profile/`, "", "text/turtle");
      pod.store(`${pod.root}profile/card`, body);
    }
    await follow(sides);
    expect(text(target, "profile/card")).toBe("new card");
    expect(text(target, "profile/card-from-old-pod")).toBe("old card");
  });

  it("stops when the person cancels while files are compared", async () => {
    const { source, sides } = await clash("theirs");
    const stop = new AbortController();
    source.responses.set(`GET ${source.root}list.txt`, () => {
      stop.abort();
      throw new Error("aborted");
    });
    await expect(planMigration({ ...sides, signal: stop.signal })).rejects.toThrow();
  });
});

it("names copies so that people recognise them", () => {
  const at = "https://pod.example/a/";
  for (const [name, attempt, expected] of [
    ["list.txt", 1, "list-from-old-pod.txt"],
    ["list.txt", 2, "list-from-old-pod-2.txt"],
    ["backup.tar.gz", 1, "backup.tar-from-old-pod.gz"],
    ["README", 1, "README-from-old-pod"],
    [".settings", 1, ".settings-from-old-pod"],
    ["v1.2/", 1, "v1.2-from-old-pod/"],
  ] as const)
    expect(nameBeside(at + name, attempt)).toBe(at + expected);
});

it("tells what stays behind from the answers alone", async () => {
  const { source, target, sides } = await shared("wac", open(["read"]));
  target.store(`${target.root}public/diary`, "theirs");
  const plan = await planMigration(sides);
  const folder = `${source.root}public/`;
  const answers = resolve(plan);
  expect(notCopied(plan, answers, [], target.root)).toEqual(new Set([source.root]));
  expect(notCopied(plan, answers, [`${folder}diary`], target.root)).toContain(`${folder}diary`);
  const without = { ...answers, [`target-exists:${folder}:`]: "skip" as const };
  expect([...notCopied(plan, without, [], target.root)].sort()).toEqual(
    [source.root, folder, `${folder}deep/`, `${folder}deep/more`, `${folder}diary`].sort(),
  );
  expect(withPlaces(plan, answers).resources.map((item) => item.targetUrl)).toContain(
    `${target.root}public/diary-from-old-pod`,
  );
});
