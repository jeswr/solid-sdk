// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import {
  executeMigration,
  finalizePlan,
  type Progress,
  planMigration,
} from "../../src/engine/index.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";

it("reads and releases one file per copy and keeps a SHA-256 digest for the final read", async () => {
  const { source, target } = await pods("acp", "wac");
  const names = ["a", "b", "c", "d"];
  for (const name of names) source.store(source.root + name, name);
  const options = { source: source.side(), target: target.side(), leaving: true };
  const plan = await planMigration(options);
  const events: string[] = [];
  const progress: Progress[] = [];
  const digest = vi.spyOn(crypto.subtle, "digest");
  for (const name of names)
    source.responses.set(`GET ${source.root}${name}`, () => {
      events.push(`read ${name}`);
      return new Response(name, {
        headers: {
          "content-type": "text/plain",
          etag: source.data.get(source.root + name)?.etag as string,
        },
      });
    });
  target.afterWrite = (url) => {
    if (target.data.get(url)?.bytes.length) events.push(`write ${url.slice(target.root.length)}`);
  };
  try {
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
      ...options,
      onProgress: (p) => progress.push(p),
    });
    expect(result.verified).toBe(true);
    expect(events).toEqual(names.flatMap((name) => [`read ${name}`, `write ${name}`]));
    expect(progress.filter((p) => p.phase === "read")).toEqual(
      names.map((name, index) => ({
        phase: "read",
        done: index,
        total: names.length,
        current: source.root + name,
      })),
    );
    const hashes = digest.mock.calls
      .filter(([algorithm]) => algorithm === "SHA-256")
      .map(([, body]) => new TextDecoder().decode(body));
    expect(hashes.slice(0, names.length)).toEqual(names);
    expect(hashes.slice(-names.length)).toEqual(names);
  } finally {
    digest.mockRestore();
  }
});

it.each([
  "copy",
  "grant",
])("fails verification for same-sized changed bytes after %s", async (moment) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}file`;
  const to = `${target.root}file`;
  source.store(from, "good");
  source.setAcl(from, await acl(source, from, policy(grant())));
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...options,
    onProgress: ({ phase }) => {
      if (phase === moment) target.store(to, "evil");
    },
  });
  expect(result.verified).toBe(false);
  expect(result.failed).toEqual([{ url: to, error: "Content verification failed" }]);
  if (moment === "copy") expect(await target.permissions(to)).toEqual(new Set());
});

it("honours Stop before opening the next file and preserves genuinely empty folders", async () => {
  const { source, target } = await pods();
  source.store(`${source.root}empty/`, "", "text/turtle");
  for (const file of ["a", "b"]) source.store(source.root + file, file);
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  const cancel = new AbortController();
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...options,
    signal: cancel.signal,
    onProgress: (p) => {
      if (p.phase === "copy") cancel.abort();
    },
  });
  expect(result.cancelled).toBe(true);
  expect(result.copied).toHaveLength(1);
  expect(target.data.has(`${target.root}empty/`)).toBe(true);
  expect(
    source.requests.filter(
      ({ url, method }) => method === "GET" && [`${source.root}a`, `${source.root}b`].includes(url),
    ),
  ).toHaveLength(1);
});

it("updates only per-item receipts and never serializes an accumulating run into tab storage", async () => {
  const { source, target } = await pods();
  for (let i = 0; i < 18; i++) source.store(source.root + i, "tiny");
  const writes: string[] = [];
  vi.stubGlobal("sessionStorage", { setItem: (key: string) => writes.push(key) });
  try {
    const put = vi.fn(async () => {});
    const sides = {
      source: source.side(),
      target: target.side(),
      journal: { previous: new Map(), put },
    };
    const plan = await planMigration(sides);
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
    expect(result.verified).toBe(true);
    expect(put.mock.calls.length).toBeGreaterThanOrEqual(18);
    expect(writes).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
