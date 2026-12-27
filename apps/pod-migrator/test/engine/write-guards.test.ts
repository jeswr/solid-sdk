// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  type Progress,
  planMigration,
} from "../../src/engine/index.js";
import { RUN_RECORD, reasons } from "../../src/engine/places.js";
import type { MoveRow } from "../../src/engine/record.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";

afterEach(() => vi.unstubAllGlobals());

it("bounds independent preflight reads and waits for the complete batch before creating anything", async () => {
  const { source, target } = await pods("acp", "wac");
  const sides = { source: source.side(), target: target.side() };
  const files = Array.from({ length: 9 }, (_, i) => String(i));
  for (const path of files) source.store(source.root + path, "my file");
  let writes = false;
  const peaks: number[] = [];
  const complete: string[] = [];
  for (const [index, side] of [sides.source, sides.target].entries()) {
    const http = side.http;
    let reads = 0;
    peaks.push(0);
    side.http = {
      ...http,
      head: async (url, init) => {
        if (!running || writes || url === side.root) return http.head(url, init);
        peaks[index] = Math.max(peaks[index] as number, ++reads);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          const response = await http.head(url, init);
          complete.push(url);
          return response;
        } finally {
          reads--;
        }
      },
      put: async (...args) => {
        if (!writes) {
          writes = true;
          for (const path of files) {
            expect(complete).toContain(source.root + path);
            expect(complete.filter((url) => url === target.root + path)).toHaveLength(2);
          }
        }
        return http.put(...args);
      },
    };
  }
  let running = false;
  const plan = await planMigration(sides);
  running = true;
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result).toMatchObject({ failed: [], verified: true });
  expect(result.copied).toHaveLength(files.length);
  for (const peak of peaks) {
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  }
});

it("uses the preflight discovery for the ACL inventory and still checks the path before writing", async () => {
  const { target, to, review } = await shared();
  const run = await review();
  target.requests.length = 0;
  expect((await run()).verified).toBe(true);
  const beforeCreate = target.requests.slice(
    0,
    target.requests.findIndex((r) => r.method === "PUT"),
  );
  expect(beforeCreate.filter((r) => r.url === to && r.method === "HEAD")).toHaveLength(2);
  expect(beforeCreate.some((r) => r.url === target.acl(to) && r.method === "GET")).toBe(true);
});

it("can read the known rules alongside the link check, and verifies one file at a time", async () => {
  const { target, to, source, sides, review } = await shared();
  source.store(`${source.root}second`, "second");
  const http = sides.target.http;
  let waitingForHead = false;
  let alongside = 0;
  let concurrentFiles = 0,
    peak = 0;
  sides.target.http = {
    ...http,
    head: async (url, init) => {
      if (url !== to || !target.access.has(target.acl(to))) return http.head(url, init);
      waitingForHead = true;
      await new Promise((resolve) => setTimeout(resolve, 3));
      waitingForHead = false;
      return http.head(url, init);
    },
    get: async (url, init) => {
      if (url === target.acl(to) && waitingForHead) alongside++;
      if (url !== to && url !== `${target.root}second`) return http.get(url, init);
      peak = Math.max(peak, ++concurrentFiles);
      try {
        await new Promise((resolve) => setTimeout(resolve, 3));
        return await http.get(url, init);
      } finally {
        concurrentFiles--;
      }
    },
  };
  const result = await (await review())();
  expect(result.verified).toBe(true);
  expect(peak).toBe(1);
  expect(alongside).toBeGreaterThanOrEqual(3);
});

it("ignores a valid response from the old ACL address if the file now advertises a different one", async () => {
  const { target, to, review } = await shared();
  const run = await review();
  target.afterWrite = (url) => {
    if (url === target.acl(to)) target.aclOverrides.set(to, `${target.root}other.acl`);
  };
  const result = await run();
  expect(result.verified).toBe(false);
  expect(target.data.get(to)?.bytes.length).toBe(0);
  expect(target.requests.filter((r) => r.method === "PUT" && r.url === to)).toHaveLength(1);
});

it("uses a verified owner lock as the final WAC policy for private PodSpaces files", async () => {
  const { source, target } = await pods("acp", "wac");
  target.writeEtags = false;
  source.store(`${source.root}private/`, "", "text/turtle");
  for (const path of ["note", "picture"]) source.store(`${source.root}private/${path}`, path);
  const sides = { source: source.side(), target: target.side(), leaving: true };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result).toMatchObject({ verified: true, failed: [] });
  for (const path of ["", "note", "picture"]) {
    const url = `${target.root}private/${path}`;
    const access = target.requests.filter((r) => r.url === target.acl(url));
    expect(access.filter((r) => r.method === "PUT")).toHaveLength(1);
    expect(access.at(-1)?.method).toBe("GET");
    expect(await target.permissions(url)).toEqual(new Set());
    expect(await target.permissions(url, { agent: source.owner })).toEqual(new Set());
  }
});

it("pauses when a matched source cannot be rechecked after review", async () => {
  const { source, target, from, to, review } = await shared();
  target.store(to, "copy me");
  const run = await review();
  source.denied.set(`HEAD ${from}`, 401);
  const result = await run();
  expect(result).toMatchObject({ verified: false, paused: "signin" });
  expect(result.skipped.every(({ url }) => url !== from)).toBe(true);
  expect(target.requests.every(({ method }) => method !== "PUT")).toBe(true);
});

it("leaves an unresolved WAC group as a group when no membership was expanded", async () => {
  const { source, target } = await pods("wac", "wac");
  const file = `${source.root}a`;
  source.store(file, "a");
  const group = "https://example.org/team#friends";
  source.setAcl(file, await acl(source, file, policy(grant([[{ kind: "group", group }]]))));
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result).toMatchObject({ verified: true, copied: [`${target.root}a`] });
  expect(
    new TextDecoder().decode(target.access.get(target.acl(`${target.root}a`))?.bytes),
  ).toContain(group);
});

it("retries sharing once after a short wait and a successful recheck", async () => {
  const { target, to, sides, review } = await shared();
  let grants = 0;
  sides.target.http = createPodHttp({
    root: target.root,
    fetch: async (input, init) => {
      if (
        input === target.acl(to) &&
        init?.method === "PUT" &&
        new Headers(init.headers).has("if-match") &&
        ++grants === 1
      )
        return new Response(null, { status: 429 });
      return target.fetch(input, init);
    },
  });
  const result = await (await review())();
  expect(grants).toBe(2);
  expect(result.verified).toBe(true);
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
});

it("never lists an omitted, damaged file or its uncreated folder as private", async () => {
  const { source, target, review } = await shared();
  const folder = `${source.root}bad/`,
    file = `${folder}bad.ttl`;
  source.store(folder, "", "text/turtle");
  source.store(file, "damaged", "text/turtle");
  for (const path of [folder, file]) source.denied.set(`GET ${source.acl(path)}`, 403);
  const result = await (await review())();
  expect(result).toMatchObject({ verified: true, copied: [`${target.root}file`] });
  expect(result.stillPrivate).toBeUndefined();
  expect(target.data.has(`${target.root}bad/`)).toBe(false);
});

it("lists only folders that really arrived, including empty ones", async () => {
  const { source, target, review } = await shared("empty/");
  source.store(`${source.root}bad/`, "", "text/turtle");
  source.store(`${source.root}bad/read.ttl`, "invalid", "text/turtle");
  source.store(`${source.root}ordinary`, "copy me");
  const result = await (await review())();
  expect(result.verified).toBe(true);
  expect(target.data.has(`${target.root}bad/`)).toBe(false);
  expect(result.folders).toEqual([`${target.root}empty/`]);
});

it("does not call a file private on a quota pause when the person has changed its sharing", async () => {
  const { target, to, review } = await shared();
  const run = await review();
  const open = await acl(target, to, policy(grant()));
  const result = await run(({ phase }) => {
    if (phase === "copy")
      target.responses.set(`PUT ${target.acl(to)}`, () => {
        target.setAcl(to, open);
        return new Response(null, { status: 507 });
      });
  });
  expect(result.paused).toBe("quota");
  expect(result.verified).toBe(false);
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
  expect(result.sharingLeft ?? []).not.toContain(to);
  expect(result.stillPrivate ?? []).not.toContain(to);
});

async function shared(path = "file") {
  const { source, target } = await pods("acp", "wac");
  const from = source.root + path,
    to = target.root + path;
  const folder = path.endsWith("/");
  source.store(from, folder ? "" : "copy me", folder ? "text/turtle" : "text/plain");
  source.setAcl(
    from,
    await acl(source, from, policy(grant(undefined, { appliesTo: folder ? "both" : "resource" }))),
  );
  const sides = { source: source.side(), target: target.side() };
  async function review(answers = {}) {
    const plan = await planMigration(sides);
    const run = finalizePlan(plan, resolve(plan, answers));
    return (onProgress?: (p: Progress) => void) => executeMigration(run, { ...sides, onProgress });
  }
  return { source, target, from, to, sides, review };
}

it.each([
  "copy",
  "last copy",
  "sharing",
  "retry",
  "grant",
  "private",
  "weak",
  "already there",
])("checks the current old file before sharing and verifying after an edit at %s", async (when) => {
  const { source, target, from, to, sides } = await shared("a");
  const other = `${target.root}z`;
  source.store(`${source.root}z`, "healthy");
  if (when === "private") source.setAcl(from, await acl(source, from));
  if (when === "already there") target.store(to, "copy me");
  const write = (value: string) => {
    source.store(from, value);
    const file = source.data.get(from);
    if (file && when === "weak") file.etag = 'W/"unchanged"';
  };
  write("copy me");
  let edited = false;
  function edit() {
    write("final");
    edited = true;
  }
  if (when === "retry")
    sides.target.http = createPodHttp({
      root: target.root,
      fetch: async (url, init) => {
        if (
          !edited &&
          url === target.acl(to) &&
          init?.method === "PUT" &&
          new Headers(init.headers).has("if-match")
        ) {
          edit();
          return new Response(null, { status: 429 });
        }
        return target.fetch(url, init);
      },
    });
  const rows = new Map<string, MoveRow>();
  const plan = await planMigration({
    ...sides,
    journal: {
      previous: rows,
      async put(row) {
        rows.set(row.sourceUrl, row);
        if (when === "sharing" && row.sourceUrl === from && row.stage === "sharing") edit();
      },
    },
  });
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...sides,
    onProgress({ phase, current, done, total }) {
      if (phase === "copy" && current === to && when === "copy") edit();
      if (
        phase === "copy" &&
        done === total &&
        !["copy", "sharing", "grant", "retry"].includes(when)
      )
        edit();
      if (phase === "grant" && current === to && when === "grant") edit();
    },
  });
  expect(edited).toBe(true);
  expect(result.copied).toEqual([other]);
  expect(result.skipped.filter((s) => s.url === from)).toEqual([
    { url: from, reason: reasons.changed },
  ]);
  expect(result.verified).toBe(false);
  expect(rows.get(from)?.stage).not.toBe("verified");
  expect(rows.get(`${source.root}z`)?.stage).toBe("verified");
  if (when !== "grant") {
    expect(await target.permissions(to)).toEqual(new Set());
    expect(result.stillPrivate).toContain(to);
  }
});

it.each([
  "delete",
  "rewrite",
])("rejects a %s of the lock after copying and before sharing", async (change) => {
  const { target, to, review } = await shared();
  const run = await review();
  const replacement = await acl(target, to);
  const result = await run(({ phase }) => {
    if (phase !== "copy") return;
    if (change === "delete") target.access.delete(target.acl(to));
    else target.setAcl(to, replacement);
  });
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.error).toContain(
    change === "delete" ? "disappeared after write" : "changed after write",
  );
  expect(await target.permissions(to)).toEqual(new Set());
  expect(
    target.requests.filter((r) => r.method === "PUT" && r.url === target.acl(to)),
  ).toHaveLength(1);
});

it.each([
  "open",
  "unknown version",
  "owner",
])("preserves even an exact, versioned owner lock that appeared during create (%s)", async (kind) => {
  const { target, to, review } = await shared();
  const run = await review();
  const rules = await acl(target, to, kind === "open" ? policy(grant()) : policy());
  target.afterWrite = (url) => {
    if (url !== to || target.data.get(to)?.bytes.length) return;
    target.setAcl(to, rules);
    if (kind === "unknown version")
      target.responses.set(
        `GET ${target.acl(to)}`,
        () => new Response(rules, { headers: { "content-type": "text/turtle" } }),
      );
  };
  const result = await run();
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.error).toContain(
    kind === "unknown version" ? "require an ETag" : "changed after write",
  );
  expect(target.data.get(to)?.bytes.length).toBe(0);
  expect(
    target.requests.filter(({ method, url }) => method === "PUT" && url === target.acl(to)),
  ).toHaveLength(0);
  if (kind === "owner") {
    const lock = target.access.get(target.acl(to));
    const resume = await review({ "target-exists": "overwrite" });
    expect(await resume()).toMatchObject({ verified: true, copied: [to], stillPrivate: [to] });
    expect(target.access.get(target.acl(to))).toBe(lock);
    const approve = await review({ "not-shared": "per-resource" });
    expect(await approve()).toMatchObject({ verified: true, copied: [] });
    expect(
      target.requests
        .find(({ method, url }) => method === "PUT" && url === target.acl(to))
        ?.headers.get("if-match"),
    ).toBe(lock?.etag);
    expect(await target.permissions(to)).toEqual(new Set(["read"]));
  }
});

it("keeps a placeholder whose sharing changed when the pod filled up", async () => {
  const { target, to, review } = await shared();
  const run = await review();
  const replacement = await acl(target, to, policy(grant()));
  target.afterWrite = (url) => {
    if (url === target.acl(to))
      target.responses.set(`PUT ${to}`, () => {
        target.setAcl(to, replacement);
        return new Response(null, { status: 507 });
      });
  };
  expect(await run()).toMatchObject({ verified: false, paused: "quota" });
  expect(target.data.has(to)).toBe(true);
  expect(target.requests.every(({ method }) => method !== "DELETE")).toBe(true);
});

it("does not overwrite after a change of rules with the same meaning", async () => {
  const { target, to, review } = await shared();
  target.store(to, "mine");
  const rules = await acl(target, to);
  target.setAcl(to, rules);
  const run = await review({ "target-exists": "overwrite" });
  target.setAcl(to, rules);
  const result = await run();
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.error).toContain("access document changed after review");
  expect(target.requests.every(({ method }) => method !== "PUT")).toBe(true);
});

it.each([
  "source",
  "target",
])("refuses a changed %s folder before any child can be copied", async (side) => {
  const { source, target, from, to, review } = await shared("folder/");
  source.store(`${from}child`, "secret");
  const run = await review();
  if (side === "source") source.data.delete(from);
  else target.store(to, "", "text/turtle");
  const result = await run();
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.url).toBe(to);
  expect(target.requests.every(({ method }) => method !== "PUT")).toBe(true);
});

it("pauses for sign-in at the last preflight check", async () => {
  const { target, to, review } = await shared();
  const run = await review();
  const result = await run(({ phase, done, total }) => {
    if (phase === "check-target" && done === 1 && total === 2) target.denied.set(`HEAD ${to}`, 401);
  });
  expect(result).toMatchObject({ verified: false, paused: "signin" });
  expect(target.requests.every(({ method }) => method !== "PUT")).toBe(true);
});

it("uses the actual rules when a folder has no tag and the last access read omits its tag", async () => {
  const { target, to, review, sides } = await shared("folder/");
  let verifying = false;
  target.writeEtags = false;
  sides.target.http = createPodHttp({
    root: target.root,
    fetch: async (input, init) => {
      const response = await target.fetch(input, init);
      if (input === to || (verifying && input === target.acl(to))) response.headers.delete("etag");
      return response;
    },
  });
  const run = await review();
  const result = await run(({ phase }) => {
    if (phase === "grant") verifying = true;
  });
  expect(verifying).toBe(true);
  expect(result).toMatchObject({ verified: true, failed: [] });
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
});

for (const system of ["wac", "acp"] as const)
  it.each([
    "unchanged",
    "during child checks",
    "during ancestor checks",
    "member rules only",
    "tighter rule just after 429",
    "on retry",
    "unchanged on retry",
  ])(`reads the old folder rule last before a ${system} grant (%s)`, async (when) => {
    const { source, target } = await pods("acp", system);
    const from = `${source.root}folder/`,
      to = `${target.root}folder/`;
    source.store(from, "", "text/turtle");
    source.setAcl(from, await acl(source, from, policy(grant(undefined, { appliesTo: "both" }))));
    // Children stay public on their own. Only the folder's listing or default changes.
    for (const name of ["a", "b"]) {
      source.store(from + name, name);
      source.setAcl(from + name, await acl(source, from + name, policy(grant())));
    }
    const tighter = await acl(
      source,
      from,
      when === "member rules only" ? policy(grant()) : policy(),
    );
    const unchanged = when.startsWith("unchanged");
    const retry = when.endsWith("retry") || when === "tighter rule just after 429";
    const after429: string[] = [];
    const editDuring =
      when === "tighter rule just after 429"
        ? target.acl(to) // First check of whether the refused grant arrived.
        : when === "during ancestor checks"
          ? source.acl(source.root)
          : target.acl(`${to}b`);
    let checking = false;
    let edited = false;
    let previous = "";
    const beforeGrant: string[] = [];
    const wrap = (pod: typeof target) => ({
      ...pod.side(),
      http: createPodHttp({
        root: pod.root,
        fetch: async (url, init) => {
          if (
            url === target.acl(to) &&
            init?.method === "PUT" &&
            new Headers(init.headers).has("if-match")
          ) {
            beforeGrant.push(previous);
            if (retry && beforeGrant.length === 1) return new Response(null, { status: 429 });
          }
          const response = await pod.fetch(url, init);
          previous = `${init?.method} ${url}`;
          if (retry && beforeGrant.length === 1) after429.push(previous);
          if (
            checking &&
            !unchanged &&
            !edited &&
            beforeGrant.length === Number(retry) &&
            init?.method === "GET" &&
            url === editDuring
          ) {
            edited = true;
            source.setAcl(from, tighter);
          }
          return response;
        },
      }),
    });
    const sides = { source: wrap(source), target: wrap(target), leaving: true };
    const plan = await planMigration(sides);
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
      ...sides,
      onProgress({ phase, done }) {
        if (phase === "grant" && done === 2) checking = true;
      },
    });
    expect(checking).toBe(true);
    expect(edited).toBe(!unchanged);
    expect(beforeGrant).toEqual(
      Array(Number(unchanged) + Number(retry)).fill(`GET ${source.acl(from)}`),
    );
    if (retry) {
      expect(after429[0]).toBe(`GET ${target.acl(to)}`);
      expect(after429).toContain(`GET ${to}`);
      for (const name of ["a", "b"]) expect(after429).toContain(`GET ${target.acl(to + name)}`);
      expect(after429.at(-1)).toBe(`GET ${source.acl(from)}`);
    }
    expect(await target.permissions(to)).toEqual(new Set(unchanged ? ["read"] : []));
    expect(result.verified).toBe(unchanged);
    if (!unchanged) expect(result.failed[0]?.url).toBe(to);
  });

for (const system of ["wac", "acp"] as const)
  it.each([
    "unchanged",
    "new content",
    "same bytes on resume",
    "new type",
    "missing version",
    "during old download",
    "tighter old rule",
    "tighter old rule on retry",
    "on retry",
    "unchanged on retry",
  ])(`checks the file version last before a ${system} grant without another download (%s)`, async (when) => {
    const { source, target } = await pods("acp", system);
    target.writeEtags = false;
    const from = `${source.root}file`;
    const to = `${target.root}file`;
    source.store(from, "original");
    source.setAcl(from, await acl(source, from, policy(grant())));
    const tighter = await acl(source, from);
    const unchanged = when.startsWith("unchanged");
    const retry = when.endsWith("retry");
    const weak = retry || when === "during old download" || when === "tighter old rule";
    const rows = new Map<string, MoveRow>();
    let sharing = false;
    const journal = {
      previous: rows,
      async put(row: MoveRow) {
        rows.set(row.sourceUrl, structuredClone(row));
        sharing = row.stage === "sharing";
      },
    };
    if (when === "same bytes on resume") {
      const sides = { source: source.side(), target: target.side(), leaving: true, journal };
      const plan = await planMigration(sides);
      const stop = new AbortController();
      const first = await executeMigration(finalizePlan(plan, resolve(plan)), {
        ...sides,
        signal: stop.signal,
        onProgress({ phase }) {
          if (phase === "copy") stop.abort();
        },
      });
      expect(first).toMatchObject({ copied: [to], cancelled: true });
    }
    let edited = false;
    let previous = "";
    const grants: string[] = [];
    let oldDownloads = 0;
    let newDownloads = 0;
    const wrap = (pod: typeof source) => ({
      ...pod.side(),
      http: createPodHttp({
        root: pod.root,
        fetch: async (url, init) => {
          if (sharing && url === target.acl(to) && init?.method === "PUT") {
            grants.push(previous);
            if (retry && grants.length === 1) return new Response(null, { status: 429 });
          }
          const response = await pod.fetch(url, init);
          if (weak && url === from) response.headers.delete("etag");
          if (!sharing) return response;
          previous = `${init?.method} ${url}`;
          if (previous === `GET ${from}`) oldDownloads++;
          if (previous === `GET ${to}`) newDownloads++;
          if (when === "missing version" && newDownloads && previous === `HEAD ${to}`) {
            response.headers.delete("etag");
            edited = true;
          } else if (
            !unchanged &&
            !edited &&
            when !== "missing version" &&
            grants.length === Number(retry) &&
            previous === `GET ${weak ? from : to}`
          ) {
            edited = true;
            if (when.startsWith("tighter old rule")) source.setAcl(from, tighter);
            else if (when === "new type") {
              const file = target.data.get(to);
              if (file) file.type = "image/png";
            } else target.store(to, when === "same bytes on resume" ? "original" : "owner edit");
          }
          return response;
        },
      }),
    });
    const sides = { source: wrap(source), target: wrap(target), leaving: true, journal };
    const plan = await planMigration(sides);
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
    expect(edited).toBe(!unchanged);
    expect(grants).toEqual(Array(Number(unchanged) + Number(retry)).fill(`HEAD ${to}`));
    expect(newDownloads).toBe(1 + Number(retry));
    expect(oldDownloads).toBe(weak ? 1 + Number(retry) : 0);
    expect(await target.permissions(to)).toEqual(new Set(unchanged ? ["read"] : []));
    expect(result.verified).toBe(unchanged);
    if (!unchanged) {
      expect(result.copied).toEqual([]);
      expect(result.skipped).toContainEqual({
        url: from,
        reason: when.startsWith("tighter old rule") ? reasons.ruleChanged : reasons.targetChanged,
      });
      expect(rows.get(from)?.stage).not.toBe("verified");
    }
  });

it("keeps an ACP folder locked if a child becomes unreadable during the final proof", async () => {
  const { source, target } = await pods("acp", "acp");
  const from = `${source.root}folder/`;
  const to = `${target.root}folder/`;
  source.store(from, "", "text/turtle");
  source.setAcl(from, await acl(source, from, policy(grant(undefined, { appliesTo: "both" }))));
  source.store(`${from}a`, "a");
  const sides = { source: source.side(), target: target.side(), leaving: true };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...sides,
    onProgress({ phase, current }) {
      if (phase === "grant" && current === `${to}a`) source.denied.set(`HEAD ${from}a`, 403);
    },
  });
  expect(result.verified).toBe(false);
  expect(result.failed).toEqual([{ url: to, error: reasons.refused }]);
  expect(await target.permissions(to)).toEqual(new Set());
  expect(
    target.requests.filter((r) => r.method === "PUT" && r.url === target.acl(to)),
  ).toHaveLength(1);
});

it("rechecks the contents of a folder during a delayed sharing request", async () => {
  const { target, to, review, sides } = await shared("folder/");
  let attempts = 0;
  sides.target.http = createPodHttp({
    root: target.root,
    fetch: async (input, init) => {
      if (
        input === target.acl(to) &&
        init?.method === "PUT" &&
        new Headers(init.headers).has("if-match")
      ) {
        attempts++;
        target.store(`${to}mine`, "private");
        return new Response(null, { status: 429 });
      }
      return target.fetch(input, init);
    },
  });
  const result = await (await review())();
  expect(result.failed[0]?.error).toContain("Folder changed before sharing");
  expect(attempts).toBe(1);
  expect(await target.permissions(`${to}mine`)).toEqual(new Set());
});

it("gives a file its own reason even for a non-Error rejection from a caller's transport", async () => {
  const { from, source, target, sides, review } = await shared();
  source.store(`${source.root}other`, "other");
  const http = sides.source.http;
  sides.source.http = {
    ...http,
    get: async (url, options) => {
      if (url === from) return Promise.reject("unreadable");
      return http.get(url, options);
    },
  };
  const result = await (await review())();
  expect(result.skipped).toContainEqual({ url: from, reason: reasons.invalid });
  expect(result.copied).toEqual([`${target.root}other`]);
  expect(result.verified).toBe(true);
});

it("clears a small legacy record instead of filling tab storage with a large plan", async () => {
  const { source, sides } = await shared();
  for (let i = 0; i < 100; i++) source.store(`${source.root}${i}`, "x");
  const setItem = vi.fn();
  vi.stubGlobal("sessionStorage", { setItem });
  const plan = await planMigration(sides);
  const run = finalizePlan(plan, resolve(plan), [source.root]);
  const result = await executeMigration(run, sides);
  expect(result.skipped.length).toBeGreaterThan(100);
  expect(setItem).toHaveBeenCalledOnce();
  expect(setItem).toHaveBeenCalledWith(RUN_RECORD, "{}");
});
