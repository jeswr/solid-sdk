// AUTHORED-BY GPT-6.3 Astra
import { ExportLimitError } from "@jeswr/pod-export";
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { finalizePlan, finalizePlanInSteps, planMigration } from "../../src/engine/index.js";
import { MAX_ITEMS } from "../../src/engine/inventory-limit.js";
import {
  checkRoomAfterMove,
  type ExecutionState,
  executions,
  getsSharing,
  proveExecutionPhases,
} from "../../src/engine/planner.js";
import {
  assertNotWider,
  effectivePolicy,
  ownerPolicy,
  scopePolicy,
  unionPolicies,
} from "../../src/engine/policy.js";
import { serialize } from "../../src/engine/rdf.js";
import type { AccessDocument, EffectivePolicy, Progress, Subject } from "../../src/engine/types.js";
import { grant, pods, policy, resolve, stranger } from "./helpers.js";
import { RdfNode } from "./rdf-node.js";

type Entry = ExecutionState["resources"][number];

it("identifies the affected path when the permission proof reaches its budget", async () => {
  const { source, target } = await pods("acp", "wac");
  source.store(`${source.root}complex`, "file");
  const plan = await planMigration({ source: source.side(), target: target.side() });
  const { state, resources } = executions.get(finalizePlan(plan, resolve(plan))) as ExecutionState;
  const entry = resources.find((e) => !e.skipped);
  if (!entry) throw new Error("Expected a file");
  entry.state.sourceEffective = { grants: new Array(65_536).fill(grant()), denials: [] };
  expect(() => Array.from(proveExecutionPhases(state, resources, state.targetDocuments))).toThrow(
    expect.objectContaining({ reason: "complex", resourceUrl: `${target.root}complex` }),
  );
});

it("explains the shared inventory ceiling on the old pod and reserves room to replan the new one", async () => {
  const { source, target } = await pods();
  const options = { source: source.side(), target: target.side() };
  source.store(`${source.root}only`, "ok");
  const plan = await planMigration(options);
  const selected = executions.get(finalizePlan(plan, resolve(plan))) as ExecutionState;
  const existing = new Set(Array.from({ length: MAX_ITEMS }, (_, i) => String(i)));
  expect(() => checkRoomAfterMove(existing, selected.resources)).toThrow("new pod");
  existing.delete("0");
  expect(() => checkRoomAfterMove(existing, selected.resources)).not.toThrow();
  existing.add(`${target.root}only`);
  expect(() => checkRoomAfterMove(existing, selected.resources)).not.toThrow();
  options.source.http = {
    ...options.source.http,
    head: async () => {
      throw new ExportLimitError("too many");
    },
  };
  await expect(planMigration(options)).rejects.toThrow("old pod");
});

// The original full replay, deliberately independent of the incremental traversal and caches.
// Even creation of an unrelated file rechecks every file that is already present.
function fullReplay({ state, resources }: ExecutionState) {
  const docs = new Map<string, Pick<AccessDocument, "policy"> | undefined>(state.targetDocuments);
  const active = resources.filter((e) => !e.skipped);
  const present = new Set(active.filter((e) => e.state.exists));
  const owner = state.target.ownerWebId;
  function check(created?: Entry) {
    for (const entry of present) {
      const url = entry.state.resource.targetUrl;
      const actual = effectivePolicy(state.targetSystem, url, state.target.root, docs);
      const shown = state.targetSystem === "wac" && entry === created && !docs.get(url);
      const compare = shown
        ? {
            ...actual,
            grants: actual.grants.map((rule) => {
              const modes = new Set(rule.modes);
              modes.delete("read");
              return { ...rule, modes };
            }),
          }
        : actual;
      assertNotWider(entry.state.sourceEffective, compare, {
        sourceOwner: state.source.ownerWebId,
        targetOwner: owner,
        groups: state.groups,
      });
      assertNotWider(actual, ownerPolicy(owner));
    }
  }
  check();
  const shorter = (a: Entry, b: Entry) =>
    a.state.resource.targetUrl.length - b.state.resource.targetUrl.length;
  for (const e of [
    ...active.filter((e) => e.state.resource.kind === "container").sort(shorter),
    ...active.filter((e) => e.state.resource.kind === "resource"),
  ]) {
    if (e.state.exists) continue;
    present.add(e);
    check(e);
    docs.set(e.state.resource.targetUrl, {
      policy: ownerPolicy(owner, e.state.resource.kind === "container"),
    });
    check();
  }
  for (const e of active.filter(getsSharing).sort((a, b) => shorter(b, a))) {
    const policy =
      e.decision === "merge"
        ? unionPolicies(
            (e.state.targetDocument as AccessDocument).policy,
            scopePolicy(e.policy, "resource"),
          )
        : e.policy;
    docs.set(e.state.resource.targetUrl, { policy });
    check();
  }
}

it("matches full replay across generated inheritance, replacements, denials, groups and member rules", async () => {
  const { source, target } = await pods("acp", "wac");
  const group = `${source.root}friends#all`;
  const subjects: Subject[] = [
    { kind: "public" },
    { kind: "authenticated" },
    { kind: "agent", webId: stranger },
    { kind: "group", group },
    { kind: "group", group: `${group}2` },
    { kind: "agent", webId: source.owner },
  ];
  let seed = 5201;
  function number(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((n * seed) / 2 ** 32);
  }
  const who = () => subjects[number(subjects.length)] as Subject;
  let accepted = 0;
  for (let i = 0; i < 600; i++) {
    const system = i % 2 ? "acp" : "wac";
    const docs = new Map<string, AccessDocument>();
    const entries: Entry[] = [];
    const path = ["", "box/", "box/in/", "box/in/a", "box/other", "box2/", "box2/b", "last"];
    const make = (folder: boolean) => {
      const p = ownerPolicy(target.owner, folder);
      if (number(2))
        p.grants.push(
          grant([[who()]], {
            appliesTo: folder && number(2) ? "members" : "resource",
            except: number(4) ? [] : [who()],
          }),
        );
      if (system === "acp" && number(3) === 0)
        p.denials.push(
          grant([[who()]], {
            appliesTo: folder ? "both" : "resource",
            except: [{ kind: "agent", webId: target.owner }],
          }),
        );
      return p;
    };
    for (const suffix of path) {
      const folder = !suffix || suffix.endsWith("/");
      const targetUrl = target.root + suffix;
      const exists = !suffix || number(3) === 0;
      const own = make(folder);
      const doc = { url: `${targetUrl}.acl`, policy: own, turtle: "", etag: '"a"' };
      if (!suffix || number(3) === 0) docs.set(targetUrl, doc);
      const planned = make(folder);
      const original: EffectivePolicy =
        i % 5 === 0 ? policy(grant()) : scopePolicy(number(2) ? make(folder) : planned, "resource");
      entries.push({
        state: {
          resource: {
            sourceUrl: source.root + suffix,
            targetUrl,
            kind: folder ? "container" : "resource",
          },
          exists,
          sourceEffective: original,
          targetDocument: doc,
          sourceMembers: policy(),
          targetEffective: policy(),
          widerFolder: false,
          targetPrivate: false,
          targetUnreadable: false,
          unreadable: false,
          leftover: false,
        },
        policy: planned,
        decision: !suffix ? "merge" : exists && !folder && number(2) ? "overwrite" : undefined,
        skipped: number(6) === 0,
        leftOut: false,
        kept: false,
        shareOnly: false,
        finishes: false,
        opens: false,
        shared: false,
        staysPrivate: false,
      });
    }
    const state: ExecutionState["state"] = {
      source: source.side(),
      target: target.side(),
      sourceSystem: "acp",
      targetSystem: system,
      groups: new Map([[group, [stranger]]]),
      targetDocuments: docs,
      resources: entries.map((x) => x.state),
      dialect: "css",
      rewriteIris: false,
      rewriteWebId: false,
      dropSourceOwner: false,
      materializeMembers: false,
      snapshot: "",
      unmovable: [],
      unavailable: new Map(),
      checked: new Set(),
    };
    const outcome = (check: () => void) => {
      try {
        check();
        return true;
      } catch (error) {
        expect(error).toBeInstanceOf(TypeError);
        expect(String(error)).toMatch(/access|complex/i);
        return false;
      }
    };
    const full = outcome(() => fullReplay({ state, resources: entries }));
    const incremental = outcome(() => Array.from(proveExecutionPhases(state, entries, docs)));
    expect(incremental, `case ${i}`).toBe(full);
    if (incremental) accepted++;
  }
  expect(accepted).toBeGreaterThan(60);
  expect(accepted).toBeLessThan(500);
}, 30000);

/** Fast, typed folder listings without the fake's per-request RDF access evaluation. */
async function largePod(count: number, system: "wac" | "acp" = "wac") {
  const { source, target } = await pods("acp", system);
  if (system === "acp") target.store(`${target.root}photos/`, "", "text/turtle");
  const listings = new Map<string, Store>();
  function add(folder: string, name: string) {
    const graph = new Store();
    const url = source.root + folder;
    new RdfNode(url, graph, DataFactory).add("http://www.w3.org/ns/ldp#contains", url + name);
    const listing = listings.get(url) ?? new Store();
    for (const quad of graph) listing.add(quad);
    listings.set(url, listing);
  }
  add("", "photos/");
  for (let i = 0; i < count; i++) {
    const folder = `${Math.floor(i / 100)}/`;
    if (i % 100 === 0) add("photos/", folder);
    add(`photos/${folder}`, `file-${i}`);
  }
  for (const [url, listing] of listings) {
    const body = await serialize(listing);
    source.responses.set(
      `GET ${url}`,
      () => new Response(body, { headers: { "content-type": "text/turtle" } }),
    );
  }
  const from = source.side();
  const to = target.side();
  return {
    source: {
      ...from,
      http: {
        ...from.http,
        head: async (url: string) =>
          new Response(null, { headers: { link: `<${source.acl(url)}>; rel="acl"` } }),
      },
    },
    target: to,
  };
}

it.each([
  "wac",
  "acp",
] as const)("plans and proves 3,000 files in nested folders in seconds while timers and cancellation run (%s)", async (system) => {
  expect(finalizePlanInSteps).toBeTypeOf("function");
  const sides = await largePod(3000, system);
  const start = performance.now();
  let planningTick = false;
  setTimeout(() => {
    planningTick = true;
  }, 0);
  // One tick near the end misses a long unbroken crawl or handoff to
  // the proof. Count the longest interval, including the work at both ends.
  async function responsive<T>(work: (onProgress: (p: Progress) => void) => Promise<T>) {
    let last = performance.now(),
      longest = 0,
      phase = "start",
      worst = phase;
    const tick = () => {
      const now = performance.now();
      if (now - last > longest) {
        longest = now - last;
        worst = phase;
      }
      last = now;
    };
    const timer = setInterval(tick, 5);
    try {
      const value = await work((p) => {
        phase = p.phase;
      });
      tick();
      expect(longest, `Longest timer gap during ${worst}`).toBeLessThan(85);
      return value;
    } finally {
      clearInterval(timer);
    }
  }
  const plan = await responsive((onProgress) => planMigration({ ...sides, onProgress }));
  expect(plan.stats.resources).toBe(3000);
  expect(planningTick).toBe(true);
  const progress: Progress[] = [];
  let proofTick = false;
  setTimeout(() => {
    proofTick = true;
  }, 0);
  const executable = await responsive((onProgress) =>
    finalizePlanInSteps(plan, resolve(plan), [], {
      onProgress: (p) => {
        onProgress(p);
        progress.push(p);
      },
    }),
  );
  expect(proofTick).toBe(true);
  expect(progress.some((p) => p.phase === "prove" && p.done > 0 && p.done < p.total)).toBe(true);
  expect(progress.at(-1)?.done).toBe(progress.at(-1)?.total);
  expect(executable.plan.resources).toHaveLength(3032);
  expect(performance.now() - start).toBeLessThan(15000);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 0);
  await expect(
    finalizePlanInSteps(plan, resolve(plan), [], { signal: stop.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
}, 30000);

it("plans a source above the export default with all of its folders", async () => {
  const sides = await largePod(10001);
  const plan = await planMigration(sides);
  expect(plan.stats).toMatchObject({ resources: 10001, containers: 103 });
  expect(plan.resources.at(-1)?.sourceUrl).toMatch(/file-10000$/);
}, 60000);

it("refuses to use a listed data file as an ACL even when that file advertises no ACL", async () => {
  const { source, target } = await pods("wac", "wac");
  const data = `${target.root}personal`;
  const item = `${target.root}file`;
  source.store(`${source.root}file`, "secret");
  target.store(data, "");
  target.responses.set(
    `HEAD ${data}`,
    () => new Response(null, { headers: { etag: '"existing"' } }),
  );
  target.aclOverrides.set(item, data);
  const plan = await planMigration({ source: source.side(), target: target.side() });
  expect(
    plan.report.some((i) => i.kind === "acl-unreadable" && i.resourceUrl === `${source.root}file`),
  ).toBe(true);
});
