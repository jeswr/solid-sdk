// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  type MigrationResult,
  planMigration,
} from "../../src/engine/index.js";
import { nameBefore, reasons } from "../../src/engine/places.js";
import type { MoveRow } from "../../src/engine/record.js";
import { contentHash } from "../../src/engine/resource-body.js";
import type { FakePod, Stored } from "./fake-pod.js";
import { acl, grant, pods, policy, resolve, stranger } from "./helpers.js";

const readers = [{}, { agent: stranger }, { agent: "https://people.example/another" }];
const rights = (pod: FakePod, url: string) =>
  Promise.all(readers.map((reader) => pod.permissions(url, reader)));

it("does not reopen an edited child through an ACP folder rule after its own grant", async () => {
  const { source, target } = await pods("acp", "acp");
  const from = `${source.root}photos/`,
    folder = `${target.root}photos/`,
    note = `${folder}note`;
  source.store(from, "", "text/turtle");
  source.setAcl(from, await acl(source, from, policy(grant(undefined, { appliesTo: "both" }))));
  source.store(`${from}note`, "public");
  const privateRule = await acl(target, note);
  const sides = { source: source.side(), target: target.side(), leaving: true };
  const plan = await planMigration(sides);
  let edit: Stored | undefined;
  const leaks: string[] = [];
  target.afterWrite = async (url) => {
    if (edit && (await target.permissions(note)).has("read")) leaks.push(url);
  };
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...sides,
    onProgress({ phase, current }) {
      if (phase === "grant" && current === note) {
        target.setAcl(note, privateRule);
        edit = target.access.get(target.acl(note));
      }
    },
  });
  expect(edit).toBeDefined();
  expect(target.access.get(target.acl(note))).toBe(edit);
  expect(leaks).toEqual([]);
  expect(await target.permissions(note)).toEqual(new Set());
  expect(await target.permissions(folder)).toEqual(new Set());
  expect(result.verified).toBe(false);
});

// Close after delivery, before the caller sees the response. Run an uncut
// control to discover the request count, including planning the resumed move.
// A second file appears after the first stop, so the interrupted resume does
// creation, locking, filling and sharing as well as checking earlier copies.
async function resume(system: "wac" | "acp", cut: number, edit: "content" | "rules") {
  const { source, target } = await pods("acp", system);
  target.writeEtags = false;
  const folder = "photos/",
    note = "photos/note",
    other = "letter";
  source.store(source.root + folder, "", "text/turtle");
  source.setAcl(
    source.root + folder,
    await acl(source, source.root + folder, policy(grant(undefined, { appliesTo: "both" }))),
  );
  source.store(source.root + note, "shared");
  const saved = new Map<string, MoveRow>();
  const journal = (signal?: AbortSignal) => ({
    previous: structuredClone(saved),
    async put(row: MoveRow) {
      signal?.throwIfAborted();
      saved.set(row.sourceUrl, structuredClone(row));
    },
  });
  const sides = () => ({
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: journal(),
  });
  const initial = sides();
  const plan = await planMigration(initial);
  const stop = new AbortController();
  const first = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...initial,
    signal: stop.signal,
    onProgress({ phase }) {
      if (phase === "copy") stop.abort();
    },
  });
  expect(first.cancelled).toBe(true);
  expect(first.copied).toEqual([target.root + note]);
  source.store(source.root + other, "one person");
  source.setAcl(
    source.root + other,
    await acl(source, source.root + other, policy(grant([[{ kind: "agent", webId: stranger }]]))),
  );

  const allowed = new Map<string, Awaited<ReturnType<typeof rights>>>();
  for (const path of [folder, note, other])
    allowed.set(target.root + path, await rights(source, source.root + path));
  const edits = new Map<
    string,
    {
      content: Stored | undefined;
      rule: Stored | undefined;
      access: Awaited<ReturnType<typeof rights>>;
    }
  >();
  const violations = new Set<string>();
  async function inspect() {
    for (const [url, original] of edits) {
      if (target.data.get(url) !== original.content) violations.add(`replaced content at ${url}`);
      if (target.access.get(target.acl(url)) !== original.rule)
        violations.add(`replaced rules at ${url}`);
    }
    for (const url of target.data.keys()) {
      if (url === target.root) continue;
      const before = allowed.get(nameBefore(url) ?? url);
      const owner = edits.get(url);
      for (const [i, modes] of (await rights(target, url)).entries()) {
        for (const mode of modes) {
          if (!before?.[i]?.has(mode)) violations.add(`excess ${mode} at ${url} for reader ${i}`);
          if (owner && !owner.access[i]?.has(mode))
            violations.add(`opened edited ${url} for reader ${i}`);
        }
      }
    }
  }
  target.afterWrite = inspect;
  const closed = new AbortController();
  const requests: string[] = [];
  function wrap(pod: FakePod) {
    return {
      ...pod.side(),
      http: createPodHttp({
        root: pod.root,
        fetch: async (url, init) => {
          closed.signal.throwIfAborted();
          const response = await pod.fetch(url, init);
          closed.signal.throwIfAborted();
          requests.push(`${init?.method} ${url}`);
          if (requests.length === cut) {
            closed.abort();
            closed.signal.throwIfAborted();
          }
          return response;
        },
      }),
    };
  }
  async function run(resuming: boolean) {
    const options = resuming
      ? {
          source: wrap(source),
          target: wrap(target),
          leaving: true,
          journal: journal(closed.signal),
          signal: closed.signal,
        }
      : sides();
    const review = await planMigration(options);
    const selected = finalizePlan(review, resolve(review));
    const result = await executeMigration(selected, options);
    return { result, resources: selected.plan.resources };
  }
  let finished: Awaited<ReturnType<typeof run>> | undefined;
  try {
    finished = await run(true);
  } catch (error) {
    if (!closed.signal.aborted) throw error;
  }
  if (cut) {
    expect(requests).toHaveLength(cut);
    expect(closed.signal.aborted).toBe(true);
    if (finished) expect(finished.result).toMatchObject({ cancelled: true, verified: false });
    for (const path of [note, other]) {
      const url = target.root + path;
      if (!target.data.has(url)) continue;
      if (edit === "content") {
        // Exercise an identical resave as well as a different version and
        // an independent empty PDF taking the place of a fresh creation.
        if (path === other) target.store(url, "", "application/pdf");
        else target.store(url, cut % 2 ? "shared" : "my edit");
      } else {
        const lock = target.access.get(target.acl(url));
        const closed = lock && !(await target.permissions(url, { agent: stranger })).size;
        target.setAcl(url, closed ? new TextDecoder().decode(lock.bytes) : await acl(target, url));
      }
      edits.set(url, {
        rule: target.access.get(target.acl(url)),
        content: target.data.get(url),
        access: await rights(target, url),
      });
    }
    expect(edits.has(target.root + note)).toBe(true);
    finished = await run(false);
  }
  if (!finished) throw new Error("The control did not finish");
  await inspect();
  expect([...violations]).toEqual([]);
  expect(source.requests.every((r) => ["HEAD", "GET"].includes(r.method))).toBe(true);
  const { result, resources } = finished;
  expect(result.cancelled).toBe(false);
  expect(result.failed).toEqual([]);
  if (!cut) {
    expect(result.verified).toBe(true);
    expect(result.unshared).toBeUndefined();
    for (const [url, permissions] of allowed)
      expect(await rights(target, url)).toEqual(permissions);
  }
  // Compare every file the report counts using the actual final addresses.
  for (const { kind, sourceUrl, targetUrl } of resources) {
    if (kind !== "resource" || !counted(result, sourceUrl, targetUrl)) continue;
    const copy = target.data.get(targetUrl),
      old = source.data.get(sourceUrl);
    if (!copy || !old) throw new Error(`Missing file at ${targetUrl}`);
    expect(copy.bytes).toEqual(old.bytes);
    expect(copy.type).toBe(old.type);
    const row = saved.get(sourceUrl);
    if (row?.stage === "verified" && row.etag === copy.etag)
      expect(row).toMatchObject({
        hash: await contentHash(old.bytes),
        contentType: old.type,
        sourceVersion: old.etag,
      });
  }
  return requests;
}

function counted(result: MigrationResult, from: string, to: string) {
  return (
    result.copied.includes(to) ||
    result.skipped.some((entry) => entry.url === from && entry.reason === reasons.already)
  );
}

it.each([
  "wac",
  "acp",
] as const)("preserves the owner’s edits across every request of a resumed %s move", async (system) => {
  const requests = await resume(system, 0, "rules");
  expect(requests.length).toBeGreaterThan(40);
  expect(requests.filter((r) => r.startsWith("PUT ")).length).toBeGreaterThanOrEqual(5);
  for (const [index, request] of requests.entries())
    for (const edit of ["content", "rules"] as const)
      try {
        await resume(system, index + 1, edit);
      } catch (cause) {
        throw new Error(`Owner edited ${edit} after request ${index + 1} (${request})`, { cause });
      }
}, 300_000);
