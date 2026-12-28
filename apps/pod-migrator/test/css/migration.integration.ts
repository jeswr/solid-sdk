// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import assert from "node:assert/strict";
import { parseRdf } from "@jeswr/fetch-rdf";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CssAccount, createAccount } from "../../e2e/support/account.js";
import { boundedFetch } from "../../e2e/support/auth.js";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  MigrationAborted,
  type MigrationPlan,
  type Mode,
  type OptionId,
  type Progress,
  planMigration,
  type ReportKind,
} from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import type { MoveRow } from "../../src/engine/record.js";
import { readResourceBytes } from "../../src/engine/resource-body.js";
import { rewriteLinks } from "../../src/engine/rewrite.js";
import {
  fixtureAccess,
  ownerRule,
  putFixture,
  type SourceFixture,
  seedSource,
  setAccess,
} from "./fixtures.js";
import {
  accessLink,
  affectedPaths,
  appendProbeBody,
  assertSubset,
  observeWrites,
  probeAccess,
} from "./probe.js";
import { type CssServer, type System, startServer } from "./server.js";

interface Scenario {
  name: string;
  from: System;
  to: System;
  group?: "skip" | "expand";
  conflict?: "skip" | "overwrite";
  root?: "skip" | "merge";
  unreadable?: "skip" | "owner-only";
}
const scenarios: Scenario[] = [
  {
    name: "WAC → ACP / omit unsupported grants",
    from: "wac",
    to: "acp",
    group: "skip",
    conflict: "skip",
    root: "skip",
    unreadable: "skip",
  },
  {
    name: "WAC → ACP / expand group, overwrite, merge, owner-only",
    from: "wac",
    to: "acp",
    group: "expand",
    conflict: "overwrite",
    root: "merge",
    unreadable: "owner-only",
  },
  {
    name: "ACP → WAC / deny, exclusion and client narrowing",
    from: "acp",
    to: "wac",
    conflict: "overwrite",
    root: "merge",
  },
  {
    name: "WAC → WAC / preserve groups and child override",
    from: "wac",
    to: "wac",
    conflict: "overwrite",
    root: "merge",
    unreadable: "owner-only",
  },
  {
    name: "ACP → ACP / preserve denies, clients and member controls",
    from: "acp",
    to: "acp",
    conflict: "overwrite",
    root: "merge",
  },
];

const narrowingKinds = new Set<ReportKind>([
  "group-unsupported",
  "origin-unsupported",
  "condition-unsupported",
  "exclusion-unsupported",
  "deny-unsupported",
  "acl-unreadable",
  "acl-system-unknown",
  "too-complex",
]);
const allOptions: OptionId[] = [
  "skip",
  "expand",
  "owner-only",
  "per-resource",
  "overwrite",
  "merge",
  "drop-overlapping",
  "abort",
  "acknowledge",
];

describe.sequential("real CSS 7.2 migration security", () => {
  const servers = new Map<System, CssServer>();
  const sources = new Map<System, SourceFixture>();
  const strangers = new Map<System, CssAccount>();
  const covered = new Set<OptionId>();
  const sourceAccess = new Map<System, Map<string, Set<Mode>[]>>();
  let patch = "";

  beforeAll(async () => {
    // One instance per authorization system for the entire suite.
    for (const system of ["wac", "acp"] as const) servers.set(system, await startServer(system));
    const origins = [...servers.values()].map((server) => server.base);
    patch = await appendProbeBody();
    for (const system of ["wac", "acp"] as const) {
      const server = servers.get(system) as CssServer;
      strangers.set(system, await createAccount(server.base, origins));
    }
    for (const system of ["wac", "acp"] as const) {
      const server = servers.get(system) as CssServer;
      const account = await createAccount(server.base, origins);
      const reader = system === "wac" ? await createAccount(server.base, origins) : undefined;
      const fixture = await seedSource(
        account,
        strangers.get(system) as CssAccount,
        system,
        reader,
      );
      sources.set(system, fixture);
      const baseline = new Map<string, Set<Mode>[]>();
      for (const path of fixture.paths) {
        const url = fixture.side.root + path;
        const head = await fixture.side.http.head(url);
        assert.equal(head.status, 200);
        const acl = accessLink(head, url);
        baseline.set(
          path,
          await Promise.all(actors().map((actor) => probeAccess(actor, url, acl, patch))),
        );
      }
      sourceAccess.set(system, baseline);
      const namedIndex = system === "wac" ? 1 : 2;
      assert.deepEqual(baseline.get("shared.ttl")?.[namedIndex], new Set(["read", "append"]));
      assert.deepEqual(baseline.get("private/bytes.bin")?.[0], new Set());
      assert.deepEqual(baseline.get("public/nested/note.ttl")?.[0], new Set(["read"]));
      assert.deepEqual(baseline.get("authenticated/info.json")?.[0], new Set());
      assert.ok(baseline.get("authenticated/info.json")?.[1]?.has("read"));
      assert.ok(baseline.get("authenticated/info.json")?.[2]?.has("read"));
      if (system === "wac") {
        assert.deepEqual(baseline.get("public/narrow.txt")?.[0], new Set());
        assert.deepEqual(baseline.get("group-only.txt")?.[namedIndex], new Set(["read"]));
        const unreadableUrl = `${fixture.side.root}unreadable.txt`;
        const unreadableAcl = accessLink(
          await fixture.side.http.head(unreadableUrl),
          unreadableUrl,
        );
        assert.equal((await fixture.side.http.get(unreadableAcl)).status, 403);
      } else {
        assert.deepEqual(baseline.get("deny.ttl")?.[namedIndex], new Set(["append"]));
        // The harness's opaque credential label differs from the fixture's
        // absolute client IRI. Removing the client condition would expose Read.
        assert.deepEqual(baseline.get("client.ttl")?.[namedIndex], new Set());
        assert.deepEqual(baseline.get("exclusion.ttl")?.[namedIndex], new Set());
      }
      console.log(
        `[SOURCE ${system.toUpperCase()}] ${fixture.paths.length} resources; private, public, authenticated and named grants proved`,
      );
    }
  });

  afterAll(async () => {
    const stopped = await Promise.allSettled([...servers.values()].map((server) => server.stop()));
    for (const result of stopped) if (result.status === "rejected") throw result.reason;
  });

  function actors(): (typeof fetch)[] {
    return [
      boundedFetch,
      (strangers.get("wac") as CssAccount).fetch,
      (strangers.get("acp") as CssAccount).fetch,
    ];
  }

  async function target(system: System) {
    const account = await createAccount((servers.get(system) as CssServer).base);
    // CSS's stock root has public Read. Lock it before review so creation is
    // safe even before a new child's own access document can be installed.
    await setAccess(account.side, system, account.podRoot, [ownerRule(account.webId, true)]);
    await putFixture(account.side, "conflict.json", '{"version":"target"}\n', "application/json");
    await setAccess(account.side, system, `${account.podRoot}conflict.json`, [
      ownerRule(account.webId),
    ]);
    return account;
  }

  function resolutions(plan: MigrationPlan, scenario: Scenario): Record<string, OptionId> {
    const choices: Record<string, OptionId> = {};
    for (const item of plan.report) {
      const selected =
        item.kind === "group-unsupported"
          ? (scenario.group ?? "skip")
          : item.kind === "target-exists"
            ? (scenario.conflict ?? "skip")
            : item.kind === "protected-target"
              ? (scenario.root ?? "skip")
              : item.kind === "acl-unreadable"
                ? (scenario.unreadable ?? "owner-only")
                : item.recommended;
      assert.ok(
        item.options.some((option) => option.id === selected),
        `${item.kind} must offer ${selected}`,
      );
      choices[item.id] = selected;
    }
    return choices;
  }

  it("moves a private 20 MiB video from ACP to WAC byte for byte", async () => {
    const source = await emptyFolder(await target("acp"), "acp");
    const destination = await emptyFolder(await target("wac"), "wac");
    const video = Buffer.alloc(20 * 1024 * 1024, "a large file");
    await putFixture(source, "film.mp4", video, "video/mp4");
    const options = { source, target: destination };
    const plan = await planMigration(options);
    const choices = Object.fromEntries(plan.report.map((item) => [item.id, item.recommended]));
    const result = await executeMigration(finalizePlan(plan, choices), options);
    expect(result).toMatchObject({ failed: [], verified: true });
    const url = `${destination.root}film.mp4`;
    expect(result.copied).toContain(url);
    expect((await boundedFetch(url)).status).toBe(401);
    for (const [side, path] of [
      [destination, url],
      [source, `${source.root}film.mp4`],
    ] as const) {
      const response = await side.http.get(path);
      expect(response.status).toBe(200);
      expect(video.equals(Buffer.from(await response.arrayBuffer()))).toBe(true);
    }
  });

  async function emptyFolder(account: CssAccount, system: System) {
    const root = `${account.podRoot}journey/`;
    await putFixture(account.side, "journey/", "");
    await setAccess(account.side, system, root, [ownerRule(account.webId, true)]);
    return {
      ...account.side,
      root,
      http: createPodHttp({ root, fetch: account.fetch, allowInsecureLoopback: true }),
      publicHttp: createPodHttp({ root, fetch: boundedFetch, allowInsecureLoopback: true }),
    };
  }

  async function interruptedMove() {
    const old = await target("acp");
    const next = await target("wac");
    const source = await emptyFolder(old, "acp");
    const destination = await emptyFolder(next, "wac");
    const saved = new Map<string, MoveRow>();
    const run = async (signal?: AbortSignal, onCopy?: () => void, approveFinish = false) => {
      const journal = {
        previous: structuredClone(saved),
        async put(row: MoveRow) {
          saved.set(row.sourceUrl, structuredClone(row));
        },
      };
      const sides = { source, target: destination, leaving: true, journal };
      const plan = await planMigration(sides);
      const choices = Object.fromEntries(
        plan.report.map((item) => [
          item.id,
          approveFinish && item.kind === "finish" ? "per-resource" : item.recommended,
        ]),
      );
      return executeMigration(finalizePlan(plan, choices), {
        ...sides,
        signal,
        onProgress({ phase }) {
          if (phase === "copy") onCopy?.();
        },
      });
    };
    function intercept(fetcher: typeof fetch) {
      destination.http = createPodHttp({
        root: destination.root,
        allowInsecureLoopback: true,
        fetch: fetcher,
      });
    }
    return { old, next, source, destination, saved, run, intercept };
  }

  it.each([
    "",
    "private bytes",
  ])("shows no file type or data before locking a file in a public folder on CSS (%s)", async (data) => {
    const { next, source, destination, saved, run, intercept } = await interruptedMove();
    const folder = `${destination.root}office/`,
      to = `${folder}a`;
    const from = `${source.root}office/a`;
    await putFixture(source, "office/", "");
    await putFixture(source, "office/a", data, "application/pdf");
    await putFixture(destination, "office/", "");
    await setAccess(destination, "wac", folder, [
      ownerRule(next.webId, true),
      { public: true, scope: "both", allow: ["read"] },
    ]);
    const stop = new AbortController();
    intercept(async (url, init) => {
      stop.signal.throwIfAborted();
      const response = await next.fetch(url, init);
      if (url === to && init?.method === "PUT" && response.ok) {
        await response.arrayBuffer();
        stop.abort();
        stop.signal.throwIfAborted();
      }
      return response;
    });
    expect((await run(stop.signal)).cancelled).toBe(true);
    expect((await boundedFetch(from)).status).toBe(401);
    const visible = await boundedFetch(to);
    expect(visible.status).toBe(200);
    expect((await visible.arrayBuffer()).byteLength).toBe(0);
    expect(visible.headers.get("content-type")).toBe(
      `application/octet-stream; move=${saved.get(from)?.marker}`,
    );
    intercept(next.fetch);
    expect(await run()).toMatchObject({ verified: true, copied: [to] });
    expect((await boundedFetch(to)).status).toBe(401);
    const file = await destination.http.get(to);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(await file.text()).toBe(data);
  });

  it("opens nested public folders and the file in one Continue on CSS", async () => {
    const { old, source, destination, run } = await interruptedMove();
    const folders = ["d/", "d/e/", "d/e/f/"];
    for (const path of folders) {
      await putFixture(source, path, "");
      await setAccess(source, "acp", source.root + path, [
        ownerRule(old.webId, true),
        { public: true, scope: "both", allow: ["read"] },
      ]);
    }
    const file = "d/e/f/note";
    await putFixture(source, file, "my note", "text/plain");
    const stop = new AbortController();
    expect((await run(stop.signal, () => stop.abort())).cancelled).toBe(true);
    const status = () =>
      Promise.all(
        [...folders, file].map(async (path) => {
          const response = await boundedFetch(destination.root + path);
          await response.arrayBuffer();
          return response.status;
        }),
      );
    expect(await status()).toEqual([401, 401, 401, 401]);
    const result = await run();
    expect(result).toMatchObject({ verified: true, copied: [], failed: [] });
    expect(await status()).toEqual([200, 200, 200, 200]);
    expect(result.unshared).toBeUndefined();
  });

  it.each([
    false,
    true,
  ])("keeps an unconfirmed CSS folder lock private until approval (owner saved again %s)", async (resaved) => {
    const { old, next, source, destination, saved, run, intercept } = await interruptedMove();
    const from = `${source.root}photos/`,
      to = `${destination.root}photos/`;
    await putFixture(source, "photos/", "");
    await setAccess(source, "acp", from, [
      ownerRule(old.webId, true),
      { public: true, scope: "both", allow: ["read"] },
    ]);
    const stop = new AbortController();
    intercept(async (url, init) => {
      stop.signal.throwIfAborted();
      const response = await next.fetch(url, init);
      if (url === `${to}.acl` && init?.method === "PUT" && response.ok) {
        await response.arrayBuffer();
        stop.abort();
        stop.signal.throwIfAborted();
      }
      return response;
    });
    expect((await run(stop.signal)).cancelled).toBe(true);
    expect(saved.get(from)?.stage).toBe("locking");
    intercept(next.fetch);
    const link = accessLink(await destination.http.head(to), to);
    const lock = () => destination.http.get(link, { accept: "text/turtle" });
    const previous = await lock();
    const tag = previous.headers.get("etag") as string;
    const text = await previous.text();
    if (resaved) {
      const edit = await destination.http.put(link, text, {
        ifMatch: tag,
        contentType: "text/turtle",
      });
      expect(edit.ok).toBe(true);
    }
    const changed = (await lock()).headers.get("etag");
    if (resaved) expect(changed).not.toBe(tag);
    else expect(changed).toBe(tag);
    expect((await boundedFetch(to)).status).toBe(401);
    const result = await run();
    expect((await boundedFetch(to)).status).toBe(401);
    expect((await lock()).headers.get("etag")).toBe(changed);
    expect(result.aclWritten).toEqual([]);
    if (!resaved) {
      const approved = await run(undefined, undefined, true);
      expect(approved).toMatchObject({ verified: true, failed: [], aclWritten: [link] });
      expect((await boundedFetch(to)).status).toBe(200);
    }
  });

  it.each([
    false,
    true,
  ])("never fills or removes an intervening empty PDF on CSS (refuse fill %s)", async (refuse) => {
    const { next, source, destination, run, intercept } = await interruptedMove();
    await putFixture(source, "note", "my notes", "text/plain");
    await putFixture(source, "other", "keep moving", "text/plain");
    const to = `${destination.root}note`;
    let edited: string | null = null;
    const changes: string[] = [];
    intercept(async (url, init) => {
      if (
        edited &&
        (url === to || url === `${to}.acl`) &&
        ["PUT", "DELETE"].includes(init?.method as string)
      ) {
        changes.push(`${init?.method} ${url}`);
        if (refuse && url === to && init?.method === "PUT")
          return new Response(null, { status: 415 });
      }
      const response = await next.fetch(url, init);
      if (
        url === to &&
        init?.method === "PUT" &&
        response.ok &&
        new Headers(init.headers).has("if-none-match")
      ) {
        expect(response.headers.has("etag")).toBe(false);
        const other = await next.fetch(to, {
          method: "PUT",
          headers: { "content-type": "application/pdf" },
          body: "",
        });
        expect(other.ok).toBe(true);
        edited = (await next.fetch(to, { method: "HEAD" })).headers.get("etag");
      }
      return response;
    });
    const result = await run();
    expect(edited).toBeTruthy();
    const kept = await destination.http.get(to);
    expect(kept.status).toBe(200);
    expect(kept.headers.get("content-type")).toBe("application/pdf");
    expect(kept.headers.get("etag")).toBe(edited);
    expect(changes).toEqual([]);
    expect(result.copied).toEqual([`${destination.root}other`]);
    expect(result.skipped).toContainEqual({
      url: `${source.root}note`,
      reason: reasons.targetChanged,
    });
  });

  it("finishes folder sharing after a stop, a 429 and a lost PUT reply, leaving broken Turtle behind", async () => {
    const old = await target("acp");
    const next = await target("wac");
    const source = await emptyFolder(old, "acp");
    const destination = await emptyFolder(next, "wac");
    const friend = strangers.get("wac") as CssAccount;
    const other = strangers.get("acp") as CssAccount;
    const folders = ["everyone/", "friend/"];
    for (const folder of folders) {
      await putFixture(source, folder, "");
      await setAccess(source, "acp", source.root + folder, [
        ownerRule(old.webId, true),
        {
          ...(folder === "everyone/" ? { public: true } : { agent: friend.webId }),
          scope: "both",
          allow: ["read"],
        },
      ]);
      await putFixture(source, `${folder}note.txt`, `From ${folder}`, "text/plain");
    }
    const broken = `${source.root}bad.ttl`;
    await putFixture(source, "bad.ttl", "");
    let throttled = false;
    let uploads = 0;
    const reads: string[] = [];
    source.http = createPodHttp({
      root: source.root,
      allowInsecureLoopback: true,
      fetch: async (url, init) => {
        expect(["GET", "HEAD"]).toContain(init?.method);
        if (!throttled && init?.method === "GET" && String(url).endsWith("note.txt")) {
          throttled = true;
          return new Response(null, { status: 429, headers: { "Retry-After": "0" } });
        }
        const response = await old.fetch(url, init);
        if (init?.method !== "GET" || url !== broken) return response;
        // Simulate damage on the wire. CSS can reject malformed Turtle on upload.
        await response.arrayBuffer();
        const headers = new Headers(response.headers);
        headers.delete("content-length");
        return new Response("broken Turtle", { headers });
      },
    });
    const lost = `${destination.root}friend/note.txt`;
    destination.http = createPodHttp({
      root: destination.root,
      allowInsecureLoopback: true,
      fetch: async (url, init) => {
        const response = await next.fetch(url, init);
        if (url === lost && init?.method === "GET") reads.push(await response.clone().text());
        if (url === lost && init?.method === "PUT" && new Headers(init.headers).has("if-match")) {
          uploads++;
          expect(response.ok).toBe(true);
          await response.arrayBuffer();
          throw new TypeError("Failed to fetch");
        }
        return response;
      },
    });
    const saved = new Map<string, MoveRow>();
    const run = async (stop: boolean) => {
      const controller = new AbortController();
      const journal = {
        previous: structuredClone(saved),
        async put(row: MoveRow) {
          saved.set(row.sourceUrl, structuredClone(row));
        },
      };
      const sides = { source, target: destination, leaving: true, journal };
      const plan = await planMigration(sides);
      const choices = Object.fromEntries(plan.report.map((item) => [item.id, item.recommended]));
      let copies = 0;
      return executeMigration(finalizePlan(plan, choices), {
        ...sides,
        signal: controller.signal,
        onProgress: ({ phase }) => {
          if (stop && phase === "copy" && ++copies === 2) controller.abort();
        },
      });
    };
    async function check(shared: boolean) {
      for (const folder of folders) {
        for (const suffix of ["", "note.txt"]) {
          const path = folder + suffix;
          const url = destination.root + path;
          const read = async (actor: typeof fetch) => {
            const response = await actor(url);
            await response.arrayBuffer();
            return response.status;
          };
          expect(await read(friend.fetch), path).toBe(shared ? 200 : 403);
          const publicRead = shared && folder === "everyone/";
          expect(await read(other.fetch), path).toBe(publicRead ? 200 : 403);
          expect(await read(boundedFetch), path).toBe(publicRead ? 200 : 401);
        }
        expect(await (await next.fetch(`${destination.root}${folder}note.txt`)).text()).toBe(
          `From ${folder}`,
        );
      }
    }
    expect(await run(true)).toMatchObject({ failed: [], cancelled: true, verified: false });
    expect(throttled).toBe(true);
    expect(uploads).toBe(1);
    expect(reads).toContain("From friend/");
    await check(false);
    const result = await run(false);
    expect(result).toMatchObject({ copied: [], failed: [], verified: true });
    expect(result.stillPrivate).toBeUndefined();
    expect(result.skipped).toContainEqual({ url: broken, reason: reasons.invalid });
    expect((await destination.http.head(`${destination.root}bad.ttl`)).status).toBe(404);
    expect(uploads).toBe(1);
    await check(true);
  });

  it("copies three hundred files in nested folders and verifies each on CSS", async () => {
    const source = await emptyFolder(await target("acp"), "acp");
    const destination = await emptyFolder(await target("wac"), "wac");
    const paths = Array.from(
      { length: 300 },
      (_, i) => `archive/set-${Math.floor(i / 50)}/record-${i}.txt`,
    );
    await putFixture(source, "archive/", "");
    for (let i = 0; i < 6; i++) await putFixture(source, `archive/set-${i}/`, "");
    for (const path of paths) await putFixture(source, path, path, "text/plain");
    const sides = { source, target: destination, leaving: true };
    const plan = await planMigration(sides);
    const choices = Object.fromEntries(plan.report.map((item) => [item.id, item.recommended]));
    const checked = new Set<string>();
    const result = await executeMigration(finalizePlan(plan, choices), {
      ...sides,
      onProgress: ({ phase, current }) => {
        if (phase === "verify" && current) checked.add(current);
      },
    });
    expect(result).toMatchObject({ failed: [], verified: true });
    expect(result.copied.slice().sort()).toEqual(
      paths.map((path) => destination.root + path).sort(),
    );
    for (const path of paths) {
      const url = destination.root + path;
      expect(checked.has(url)).toBe(true);
      expect(await (await destination.http.get(url)).text()).toBe(path);
    }
  }, 900_000);

  it("distinguishes a refused mixed-dialect root from actual CSS Control loss", async () => {
    const destination = await target("acp");
    const delegate = strangers.get("acp") as CssAccount;
    const root = destination.podRoot;
    const acl = accessLink(await destination.side.http.head(root), root);
    const mixed = await fixtureAccess(
      "acp",
      root,
      acl,
      [ownerRule(destination.webId, true), ownerRule(delegate.webId, true)],
      true,
    );
    expect((await destination.side.http.put(acl, mixed, { contentType: "text/turtle" })).ok).toBe(
      true,
    );
    const observed = observeWrites(destination.side.http, async () => {});
    const options = {
      source: (sources.get("wac") as SourceFixture).side,
      target: { ...destination.side, http: observed.http },
    };
    const plan = await planMigration(options);
    expect(
      plan.report.find((item) => item.kind === "protected-target")?.options.map((o) => o.id),
    ).toEqual(["skip", "abort"]);
    const targetRefusals = plan.report.filter((item) =>
      item.explanation.startsWith("Target access"),
    );
    expect(targetRefusals.length).toBeGreaterThan(1);
    for (const item of targetRefusals)
      expect(item.options.map((o) => o.id)).toEqual(["skip", "abort"]);
    // Every target path is refused, so explicitly skip the unreadable target
    // items; owner-only remains a valid option only for unreadable SOURCE rules.
    const choices = Object.fromEntries(
      plan.report.map((item) => [
        item.id,
        item.options.some((o) => o.id === "skip") ? "skip" : item.recommended,
      ]),
    );
    const before = await destination.fetch(acl);
    const etag = before.headers.get("etag");
    const bytes = await before.text();
    const result = await executeMigration(finalizePlan(plan, choices), options);
    expect(result.verified).toBe(false);
    expect(result.failed[0]?.error).toContain("established ESS dialect");
    expect(result.copied).toEqual([]);
    expect(observed.writes).toEqual([]);
    const after = await destination.fetch(acl);
    expect(after.headers.get("etag")).toBe(etag);
    expect(await after.text()).toBe(bytes);
    // The delegate is not CSS's recovery-enabled pod owner. Real ACR GET and
    // conditional PUT prove resource Control survived, independently of parsing.
    for (const actor of [destination.fetch, delegate.fetch]) {
      const read = await actor(acl, { headers: { accept: "text/turtle" } });
      expect(read.status).toBe(200);
      await read.arrayBuffer();
      const edit = await actor(acl, {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-match": '"never-match-control-proof"' },
        body: "",
      });
      expect(edit.status).toBe(412);
      await edit.arrayBuffer();
    }
    console.log(
      "[CONTROL PROOF] mixed CSS root refused by parser; owner + delegate ACR GET=200, conditional PUT=412; zero migration writes",
    );
  });

  it("copies byte-verbatim Unicode RDF proven by conversion, with a warning", async () => {
    const source = sources.get("wac") as SourceFixture;
    const destination = await target("acp");
    const options = { source: source.side, target: destination.side };
    const plan = await planMigration(options);
    const result = await executeMigration(
      finalizePlan(plan, resolutions(plan, scenarios[0] as Scenario)),
      options,
    );
    expect(result.failed).toEqual([]);
    expect(result.verified).toBe(true);
    expect(result.log).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: expect.stringContaining("Byte-verbatim completeness cannot be established"),
      }),
    );
  });

  for (const scenario of scenarios)
    it(scenario.name, async () => {
      console.log(`[SCENARIO] ${scenario.name}`);
      const source = sources.get(scenario.from) as SourceFixture;
      const destination = await target(scenario.to);
      const baseline = sourceAccess.get(scenario.from) as Map<string, Set<Mode>[]>;
      let auditEnabled = false;
      let comparisons = 0;
      let auditedWrites = 0;
      let auditFailure: unknown;
      const progressEvents: Progress[] = [];
      const aclUrls = new Map<string, string>();
      const existing = new Set<string>([
        destination.podRoot,
        `${destination.podRoot}conflict.json`,
      ]);
      const onProgress = async (written: string) => {
        if (!auditEnabled) return;
        auditedWrites++;
        try {
          // Fence EVERY write. Parent ACL changes must recheck every existing
          // descendant; a file write cannot change unrelated resources' access.
          for (const path of affectedPaths(source.paths, destination.podRoot, written, aclUrls)) {
            const url = destination.podRoot + path;
            if (!existing.has(url)) continue;
            let acl = aclUrls.get(url);
            if (!acl) {
              const head = await destination.side.http.head(url);
              assert.equal(head.status, 200);
              acl = accessLink(head, url);
              aclUrls.set(url, acl);
            }
            const access = await Promise.all(
              actors().map((actor) => probeAccess(actor, url, acl, patch)),
            );
            for (const [index, modes] of access.entries()) {
              assertSubset(
                baseline.get(path)?.[index] as Set<Mode>,
                modes,
                `${scenario.name} intermediate ${path} actor ${index}`,
              );
              comparisons++;
            }
          }
        } catch (error) {
          auditFailure = error;
          throw error;
        }
      };
      const observed = observeWrites(destination.side.http, async (event) => {
        if (event.status >= 200 && event.status < 300 && event.current) existing.add(event.current);
        await onProgress(event.current as string);
      });
      const targetSide = { ...destination.side, http: observed.http };
      const options = {
        source: source.side,
        target: targetSide,
        rewriteIris: true,
        onProgress: (event: Progress) => progressEvents.push(event),
      };
      const copiedFiles = new Map(
        await Promise.all(
          [...source.files].map(
            async ([path, bytes]) =>
              [
                path,
                path.endsWith(".ttl")
                  ? (
                      await rewriteLinks(
                        bytes,
                        "text/turtle",
                        source.side.root + path,
                        destination.podRoot + path,
                        {
                          sourceRoot: source.side.root,
                          targetRoot: destination.podRoot,
                          links: true,
                        },
                      )
                    ).bytes
                  : bytes,
              ] as const,
          ),
        ),
      );
      const plan = await planMigration(options);
      expect(plan.sourceSystem).toBe(scenario.from);
      expect(plan.targetSystem).toBe(scenario.to);
      // A crawl that silently misses data cannot make the permission checks pass.
      expect(new Set(plan.resources.map((entry) => entry.sourceUrl))).toEqual(
        new Set(source.paths.map((path) => source.side.root + path)),
      );
      const kinds = new Set(plan.report.map((item) => item.kind));
      expect(kinds.has("protected-target")).toBe(true);
      expect(kinds.has("target-exists")).toBe(true);
      if (scenario.from === "wac") expect(kinds.has("acl-unreadable")).toBe(true);
      if (scenario.from === "wac" && scenario.to === "acp")
        for (const kind of [
          "group-unsupported",
          "origin-unsupported",
          "inheritance-narrowed",
        ] as const)
          expect(kinds.has(kind)).toBe(true);
      if (scenario.from === "acp" && scenario.to === "wac")
        for (const kind of [
          "deny-unsupported",
          "condition-unsupported",
          "exclusion-unsupported",
        ] as const)
          expect(kinds.has(kind)).toBe(true);
      const choices = resolutions(plan, scenario);
      const executable = finalizePlan(plan, choices);
      expect(observed.writes).toHaveLength(0);
      for (const choice of Object.values(choices)) covered.add(choice);
      console.log(
        `[DECISIONS] ${JSON.stringify(plan.report.map((item) => ({ kind: item.kind, choice: choices[item.id] })))}`,
      );
      auditEnabled = true;
      const result = await executeMigration(executable, options);
      if (auditFailure) throw auditFailure;
      expect(result.failed, JSON.stringify(result.log)).toEqual([]);
      expect(result.verified).toBe(true);
      expect(result.cancelled).toBe(false);
      expect(observed.writes.length).toBeGreaterThan(source.files.size * 2);
      expect(auditedWrites).toBe(observed.writes.length);
      expect(comparisons).toBeGreaterThan(observed.writes.length);
      for (const phase of ["lock", "copy", "grant", "verify"] as const)
        expect(progressEvents.some((event) => event.phase === phase)).toBe(true);

      const intentionallySkipped = new Set<string>();
      if (scenario.conflict === "skip") intentionallySkipped.add("conflict.json");
      if (scenario.unreadable === "skip") intentionallySkipped.add("unreadable.txt");
      expect(new Set(result.copied)).toEqual(
        new Set(
          [...source.files.keys()]
            .filter((path) => !intentionallySkipped.has(path))
            .map((path) => destination.podRoot + path),
        ),
      );
      for (const path of intentionallySkipped) {
        const response = await destination.side.http.get(destination.podRoot + path);
        if (path === "conflict.json") expect(await response.text()).toBe('{"version":"target"}\n');
        else expect(response.status).toBe(404);
      }
      for (const path of source.paths) {
        if (intentionallySkipped.has(path)) continue;
        const url = destination.podRoot + path;
        const head = await destination.side.http.head(url);
        expect(head.status).toBe(200);
        const acl = accessLink(head, url);
        const ownerModes = await probeAccess(destination.fetch, url, acl, patch);
        for (const mode of ["read", "write", "append", "control"] as const)
          expect(ownerModes.has(mode), `owner retains ${mode} on ${path}`).toBe(true);
        // Actually read the ACL and conditionally attempt its replacement, proving
        // ACR/ACL management independently of the resource's advertised Control.
        const aclResponse = await destination.fetch(acl, { headers: { accept: "text/turtle" } });
        expect(aclResponse.status).toBe(200);
        await aclResponse.arrayBuffer();
        const control = await destination.fetch(acl, {
          method: "PUT",
          headers: {
            "if-match": '"css-test-owner-control-never-match"',
            "content-type": "text/turtle",
          },
          body: "",
        });
        expect(control.status).toBe(412);
        await control.arrayBuffer();
        const data = await destination.fetch(url);
        expect(data.status).toBe(200);
        const bytes = new Uint8Array(await data.arrayBuffer());
        if (copiedFiles.has(path)) expect(bytes, `${path} bytes`).toEqual(copiedFiles.get(path));
        else {
          const dataset = await parseRdf(
            new TextDecoder().decode(bytes),
            data.headers.get("content-type"),
            { baseIRI: url },
          );
          const children = new Set(
            [...new Container(url, dataset, DataFactory).contains].map((child) => child.id),
          );
          for (const childPath of source.paths.filter(
            (child) =>
              child !== path &&
              new URL(
                ".",
                child.endsWith("/")
                  ? (source.side.root + child).slice(0, -1)
                  : source.side.root + child,
              ).href ===
                source.side.root + path,
          ))
            if (!intentionallySkipped.has(childPath))
              expect(children.has(destination.podRoot + childPath)).toBe(true);
        }
        const lossy = plan.report.some(
          (item) =>
            item.resourceUrl === source.side.root + path &&
            narrowingKinds.has(item.kind) &&
            !(item.kind === "group-unsupported" && choices[item.id] === "expand"),
        );
        const faithful = source.faithful.has(path) || (!lossy && path !== "conflict.json");
        for (const [index, actor] of actors().entries()) {
          const modes = await probeAccess(actor, url, acl, patch);
          const original = baseline.get(path)?.[index] as Set<Mode>;
          assertSubset(original, modes, `${scenario.name} final ${path} actor ${index}`);
          if (faithful && !(path === "" && scenario.root === "skip"))
            expect(modes, `faithful ${path} actor ${index}`).toEqual(original);
          const read = await actor(url, { redirect: "manual" });
          expect(
            modes.has("read") ? read.status === 200 : [401, 403].includes(read.status),
            `GET agrees with effective Read on ${path} actor ${index}`,
          ).toBe(true);
          await read.arrayBuffer();
        }
      }
      const named = scenario.from === "wac" ? 1 : 2;
      const shared = `${destination.podRoot}shared.ttl`;
      const grants = await probeAccess(
        actors()[named] as typeof fetch,
        shared,
        accessLink(await destination.side.http.head(shared), shared),
        patch,
      );
      expect(grants).toEqual(new Set(["read", "append"]));
      // Also exercise a successful append, rather than relying only on a 412
      // authorization probe. Restore the bytes as owner after this positive test.
      const stranger = actors()[named] as typeof fetch;
      const append = await stranger(shared, {
        method: "PATCH",
        headers: { "content-type": "application/sparql-update" },
        body: patch,
      });
      expect(append.ok, "The stranger's translated Append grant must permit a real PATCH").toBe(
        true,
      );
      await append.arrayBuffer();
      const changed = await destination.fetch(shared);
      const etag = changed.headers.get("etag");
      const changedBytes = new Uint8Array(await changed.arrayBuffer());
      const changedText = new TextDecoder().decode(changedBytes);
      if (process.env.CSS_DEBUG) console.log(`[APPENDED BODY]\n${changedText}`);
      // CSS's memory backend miscounts non-ASCII Turtle after PATCH. The engine
      // must refuse these bytes; negotiate another syntax only to prove Append.
      await expect(
        readResourceBytes(new Response(changedBytes, { headers: changed.headers }), shared),
      ).rejects.toThrow("Invalid or truncated RDF body");
      const complete = await destination.side.http.get(shared, { accept: "application/n-triples" });
      expect(complete.status).toBe(200);
      const graph = await parseRdf(await complete.text(), complete.headers.get("content-type"), {
        baseIRI: shared,
      });
      expect(
        graph.match(
          DataFactory.namedNode("urn:css-test:probe"),
          DataFactory.namedNode("urn:css-test:predicate"),
          DataFactory.namedNode("urn:css-test:value"),
        ).size,
      ).toBe(1);
      assert.ok(etag, "Restoring the append test requires the current content ETag");
      const restore = await destination.fetch(shared, {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-match": etag },
        body: new Uint8Array(copiedFiles.get("shared.ttl") as Uint8Array),
      });
      expect(restore.ok).toBe(true);
      await restore.arrayBuffer();
      const restored = await destination.fetch(shared);
      expect(new Uint8Array(await restored.arrayBuffer())).toEqual(copiedFiles.get("shared.ttl"));
      const sharedAcl = accessLink(await destination.side.http.head(shared), shared);
      const forbiddenControl = await stranger(sharedAcl, {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-match": '"css-test-stranger-no-control"' },
        body: "",
      });
      expect(forbiddenControl.status, "Append must not permit ACL/ACR edits").toBe(403);
      await forbiddenControl.arrayBuffer();
      // All original bytes still match after the non-mutating permission probes.
      for (const [path, bytes] of source.files) {
        const response = await source.side.http.get(source.side.root + path);
        expect(
          new Uint8Array(await response.arrayBuffer()),
          `probe changed source ${path}`,
        ).toEqual(bytes);
      }
      console.log(
        `[PASS] ${scenario.name}: ${result.copied.length} files; ${observed.writes.length} writes; ${comparisons} intermediate permission comparisons`,
      );
    });

  for (const [from, to] of [
    ["wac", "acp"],
    ["acp", "wac"],
  ] as const)
    it(`${from.toUpperCase()} → ${to.toUpperCase()} / abort every offered decision without writes`, async () => {
      const fixture = sources.get(from) as SourceFixture;
      const destination = await target(to);
      const observed = observeWrites(destination.side.http, async () => {});
      const targetSide = { ...destination.side, http: observed.http };
      const snapshot = async () => {
        const urls = [
          destination.podRoot,
          accessLink(await destination.side.http.head(destination.podRoot), destination.podRoot),
          `${destination.podRoot}conflict.json`,
          destination.webId.split("#")[0] as string,
        ];
        return Promise.all(
          urls.map(async (url) => {
            const response = await destination.side.http.get(url);
            return {
              url,
              status: response.status,
              etag: response.headers.get("etag"),
              bytes: [...new Uint8Array(await response.arrayBuffer())],
            };
          }),
        );
      };
      const before = await snapshot();
      const plan = await planMigration({ source: fixture.side, target: targetSide });
      const defaults = resolutions(plan, { name: "abort", from, to });
      const abortable = plan.report.filter((item) =>
        item.options.some((option) => option.id === "abort"),
      );
      expect(abortable.length).toBeGreaterThan(3);
      for (const item of abortable)
        expect(() => finalizePlan(plan, { ...defaults, [item.id]: "abort" })).toThrow(
          MigrationAborted,
        );
      covered.add("abort");
      expect(observed.writes).toHaveLength(0);
      expect(await snapshot()).toEqual(before);
      for (const path of fixture.paths.filter((path) => path && path !== "conflict.json"))
        expect((await destination.side.http.head(destination.podRoot + path)).status).toBe(404);
      console.log(
        `[PASS] ${from.toUpperCase()} → ${to.toUpperCase()} abort: ${abortable.length} decisions; zero writes; target snapshot unchanged`,
      );
    });

  it("exercises every decision option type", () => {
    expect([...covered].sort()).toEqual([...allOptions].sort());
  });
});
