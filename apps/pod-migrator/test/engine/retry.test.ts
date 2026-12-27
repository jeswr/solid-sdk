// AUTHORED-BY GPT-6.3 Astra
import { DataFactory, Store } from "n3";
import { afterEach, expect, it, vi } from "vitest";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  planMigration,
} from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { serialize } from "../../src/engine/rdf.js";
import type { MoveRow } from "../../src/engine/record.js";
import { readResourceBytes } from "../../src/engine/resource-body.js";
import { pauseFor } from "../../src/engine/retry.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";
import { RdfNode } from "./rdf-node.js";

const root = "https://pod.example/user/";
const file = `${root}x`;
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function brokenDownload() {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new TypeError("network error"));
      },
    }),
    { headers: { "content-type": "text/plain" } },
  );
}

it.each([
  "expired",
  "superseded",
])("pauses for sign-in if the account handle is %s before a response", async (what) => {
  const { source, target } = await pods("acp", "wac");
  source.store(`${source.root}a`, "first");
  source.store(`${source.root}b`, "next");
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  source.responses.set(`GET ${source.root}a`, () => {
    if (what === "expired") throw new Error("Account session is unavailable");
    throw Object.assign(new Error("Authentication session was superseded"), {
      name: "SessionSupersededError",
    });
  });
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result).toMatchObject({ verified: false, paused: "signin", copied: [] });
  expect(result.skipped.filter((item) => !item.url.endsWith("/"))).toEqual([]);
  expect(source.requests.some((r) => r.method === "GET" && r.url === `${source.root}b`)).toBe(
    false,
  );
});

it.each([
  "download",
  "check",
  "changed",
])("recovers a single interrupted response stream during %s without repeating a PUT", async (step) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "first");
  const sides = { source: source.side(), target: target.side(), leaving: true };
  const plan = await planMigration(sides);
  const pod = step === "check" ? target : source;
  const url = step === "check" ? to : from;
  pod.responses.set(`GET ${url}`, () => {
    pod.responses.delete(`GET ${url}`);
    if (step === "changed") source.store(from, "different");
    return brokenDownload();
  });
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.paused).toBeUndefined();
  expect(pod.requests.filter((r) => r.method === "GET" && r.url === url)).toHaveLength(2);
  if (step === "changed") {
    expect(target.data.has(to)).toBe(false);
    expect(result.skipped).toContainEqual({
      url: from,
      reason: "The file changed in the old pod during the move",
    });
  } else {
    expect(result).toMatchObject({ verified: true, failed: [], copied: [to] });
    expect(target.requests.filter((r) => r.method === "PUT" && r.url === to)).toHaveLength(2);
    expect(new TextDecoder().decode(target.data.get(to)?.bytes)).toBe("first");
  }
});

it.each([
  "old access",
  "new access",
  "new file",
  "new stream",
  "old stream",
])("pauses during a comparison or access check on loss of %s", async (place) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}note`;
  const to = `${target.root}note`;
  source.store(from, "mine");
  target.store(to, "theirs");
  if (place === "old access") source.denied.set(`GET ${source.acl(source.root)}`, 401);
  if (place === "new access") target.denied.set(`GET ${target.acl(to)}`, 401);
  if (place === "new file") target.denied.set(`GET ${to}`, 401);
  if (place === "new stream") target.responses.set(`GET ${to}`, brokenDownload);
  if (place === "old stream") source.responses.set(`GET ${from}`, brokenDownload);
  await expect(
    planMigration({ source: source.side(), target: target.side() }),
  ).rejects.toMatchObject({
    reason: place.includes("stream") ? "network" : "signin",
  });
  expect(target.requests.every(({ method }) => method === "GET" || method === "HEAD")).toBe(true);
});

it.each([
  "signin",
  "network",
])("preserves a %s pause during the independent read of a non-ASCII document", async (reason) => {
  const store = new Store();
  new RdfNode(file, store, DataFactory).add("https://example.org/see", "https://example.org/café");
  const text = await serialize(store);
  expect(text).toContain("é");
  const get = vi.fn(async () => {
    if (reason === "network") throw new TypeError("Failed to fetch");
    return new Response(null, { status: 401 });
  });
  const response = new Response(text, { headers: { "content-type": "text/turtle" } });
  const error = await readResourceBytes(response, file, { http: { get } }).catch(
    (error: unknown) => error,
  );
  expect(pauseFor(error)?.reason).toBe(reason);
  expect(get).toHaveBeenCalledOnce();
});

it.each([
  "same",
  "different type",
  "lost stream",
])("checks a conditional string PUT against its actual response (%s)", async (answer) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(
      answer === "lost stream"
        ? brokenDownload()
        : new Response("ok", {
            headers: {
              "content-type": answer === "same" ? "text/plain" : "application/octet-stream",
              etag: '"new"',
            },
          }),
    );
  const request = createPodHttp({ root, fetch }).put(file, "ok", {
    contentType: "text/plain",
    ifMatch: '"old"',
  });
  if (answer === "lost stream")
    expect(pauseFor(await request.catch((e: unknown) => e))?.reason).toBe("network");
  else expect((await request).status).toBe(answer === "same" ? 205 : 412);
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "GET"]);
});

it("waits for Retry-After seconds and dates and bounds transient read retries", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "2" } }))
    .mockResolvedValueOnce(
      new Response(null, {
        status: 503,
        headers: { "retry-after": "Tue, 01 Dec 2026 00:00:05 GMT" },
      }),
    )
    .mockResolvedValue(new Response("ok"));
  const pending = createPodHttp({ root, fetch }).get(file);
  await vi.advanceTimersByTimeAsync(1999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(fetch).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(await (await pending).text()).toBe("ok");
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("varies the pause, stops at three tries, and stops sooner on a long Retry-After", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValue(0.99);
  const times: number[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => {
    times.push(Date.now());
    return new Response(null, { status: 429, headers: { "retry-after": "not a date" } });
  });
  const http = createPodHttp({ root, fetch });
  const result = expect(http.head(file)).rejects.toMatchObject({ reason: "busy" });
  await vi.runAllTimersAsync();
  await result;
  expect(times).toHaveLength(3);
  const [a, b, c] = times as [number, number, number];
  expect(b - a).toBeGreaterThan(0);
  expect(c - b).toBeGreaterThan(2 * (b - a));
  fetch.mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "3600" } }));
  await expect(http.get(file)).rejects.toMatchObject({ reason: "busy" });
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("cancels a pending retry immediately", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("Load failed"));
  const result = expect(
    createPodHttp({ root, fetch }).get(file, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(5);
  controller.abort();
  await result;
  await vi.runAllTimersAsync();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  "create",
  "fill",
  "lock",
  "share",
] as const)("checks the result when the reply to a %s PUT is lost", async (phase) => {
  const { source, target } = await pods("acp", "wac");
  target.writeEtags = false;
  const from = `${source.root}note`,
    to = `${target.root}note`;
  source.store(from, "secret");
  source.setAcl(from, await acl(source, from, policy(grant())));
  let dropped = false;
  const events: string[] = [];
  const http = createPodHttp({
    root: target.root,
    fetch: async (input, init) => {
      const result = await target.fetch(input, init);
      events.push(`${init?.method} ${input}`);
      if (init?.method === "PUT") {
        const when =
          input === to
            ? target.data.get(to)?.bytes.length
              ? "fill"
              : "create"
            : target.data.get(to)?.bytes.length
              ? "share"
              : "lock";
        if (!dropped && when === phase) {
          dropped = true;
          events.push("lost");
          throw new TypeError("Failed to fetch");
        }
      }
      return result;
    },
  });
  const opts = { source: source.side(), target: { ...target.side(), http } };
  const plan = await planMigration(opts);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(dropped).toBe(true);
  expect(events[events.indexOf("lost") + 1]).toBe(
    `GET ${phase === "lock" || phase === "share" ? target.acl(to) : to}`,
  );
  expect(events.filter((e) => e.startsWith("PUT"))).toHaveLength(4);
  expect(result).toMatchObject({ verified: true, failed: [], copied: [to] });
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
});

it.each([
  true,
  false,
])("only retries a conditional write after an unchanged read (creation %s)", async (create) => {
  const old = '"old"';
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "0" } }))
    .mockResolvedValueOnce(
      create
        ? new Response(null, { status: 404 })
        : new Response("original", { headers: { etag: old } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 201 }));
  const http = createPodHttp({ root, fetch });
  const response = await http.put(file, new TextEncoder().encode("new"), {
    contentType: "text/plain",
    ...(create ? { ifNoneMatch: "*" as const } : { ifMatch: old }),
  });
  expect(response.status).toBe(201);
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "GET", "PUT"]);
  expect(fetch.mock.calls[2]?.[1]?.headers).toEqual(fetch.mock.calls[0]?.[1]?.headers);
  expect(fetch.mock.calls[2]?.[1]?.body).toBeInstanceOf(Blob);
});

it.each([
  "lost",
  "429",
])("does not adopt someone else's empty file after a %s creation reply", async (reply) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "private contents");
  source.store(`${source.root}b`, "copy me");
  let created = false;
  const http = createPodHttp({
    root: target.root,
    fetch: async (input, init) => {
      if (input === to && init?.method === "PUT" && !created) {
        created = true;
        expect(new Headers(init.headers).get("if-none-match")).toBe("*");
        // The request never reached storage. Another writer won the same name
        // with the same zero bytes and the original file's media type.
        target.store(to, "", "text/plain");
        if (reply === "lost") throw new TypeError("Failed to fetch");
        return new Response(null, { status: 429 });
      }
      return target.fetch(input, init);
    },
  });
  const opts = { source: source.side(), target: { ...target.side(), http } };
  const plan = await planMigration(opts);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(created).toBe(true);
  expect(target.data.get(to)?.bytes).toHaveLength(0);
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(result.skipped).toContainEqual({ url: from, reason: reasons.targetChanged });
  expect(result.copied).toEqual([`${target.root}b`]);
  expect(target.data.get(`${target.root}b`)?.type).toBe("text/plain");
});

it.each([
  "lost",
  "429",
  "owner content",
  "other marker",
])("checks an ambiguous creation after the server drops the empty file’s mark (%s)", async (reply) => {
  const { source, target } = await pods("acp", "wac");
  target.writeEtags = false;
  const from = fileAt(source);
  const to = fileAt(target);
  source.store(from, "first");
  source.store(`${source.root}b`, "second");
  const http = createPodHttp({
    root: target.root,
    fetch: async (url, init) => {
      if (url !== to || init?.method !== "PUT") return target.fetch(url, init);
      const headers = new Headers(init.headers);
      expect(headers.get("if-none-match")).toBe("*");
      headers.set("content-type", "application/octet-stream");
      await target.fetch(url, { ...init, headers });
      if (reply === "owner content") target.store(to, "my edit", "application/octet-stream");
      if (reply === "other marker") target.store(to, "", "application/octet-stream; move=other");
      if (reply === "lost") throw new TypeError("Failed to fetch");
      return new Response(null, { status: 429 });
    },
  });
  const sides = { source: source.side(), target: { ...target.side(), http } };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(target.requests.filter((r) => r.url === to && r.method === "PUT")).toHaveLength(1);
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(target.requests.every((r) => r.method !== "DELETE")).toBe(true);
  if (reply === "owner content" || reply === "other marker") {
    expect(result.skipped).toContainEqual({ url: from, reason: reasons.targetChanged });
    expect(result.copied).toEqual([`${target.root}b`]);
    expect(result.cleanup).toBeUndefined();
    return;
  }
  expect(result).toMatchObject({
    copied: [],
    verified: false,
    stopped: "unconfirmed",
    failed: [{ url: to, error: reasons.unconfirmed }],
    cleanup: [to],
  });
  expect(target.data.get(to)?.bytes).toHaveLength(0);
  expect(target.data.has(`${target.root}b`)).toBe(false);
});

it("preserves a concurrent edit after a lost connection and never repeats an unconditional write", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response("someone else's edit", { headers: { etag: '"theirs"' } }))
    .mockResolvedValue(new Response(null, { status: 503 }));
  const http = createPodHttp({ root, fetch });
  expect(
    (await http.put(file, new Uint8Array([1]), { contentType: "text/plain", ifMatch: '"old"' }))
      .status,
  ).toBe(412);
  expect((await http.put(file, "any", { contentType: "text/plain" })).status).toBe(503);
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "GET", "PUT"]);
});

it.each([
  "network",
  "signin",
  "quota",
  "busy",
] as const)("pauses once for %s, preserving later files for Continue", async (reason) => {
  const { source, target } = await pods();
  for (const name of ["a", "b", "c"]) source.store(source.root + name, name);
  const opts = { source: source.side(), target: target.side() };
  const plan = await planMigration(opts);
  if (reason === "quota") {
    target.responses.set(`PUT ${target.root}a`, () => new Response(null, { status: 507 }));
  } else
    source.responses.set(`GET ${source.root}a`, () => {
      if (reason === "network") throw new TypeError("Failed to fetch");
      return new Response(null, { status: reason === "signin" ? 401 : 429 });
    });
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(result).toMatchObject({ verified: false, paused: reason, copied: [] });
  expect(result.failed.length).toBeLessThanOrEqual(1);
  expect(
    source.requests.some(({ url, method }) => method === "GET" && url === `${source.root}b`),
  ).toBe(false);
  expect(target.data.has(`${target.root}b`)).toBe(false);
});

it.each([
  408, 429, 502, 503, 504, 500,
])("handles repeated HTTP %i after a healthy file", async (status) => {
  const { source, target } = await pods("acp", "wac");
  for (const name of ["a", "b", "c"]) source.store(source.root + name, name);
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  const b = `${source.root}b`,
    c = `${source.root}c`;
  const response = () => new Response(null, { status, headers: { "retry-after": "0" } });
  source.responses.set(`GET ${b}`, response);
  if (status !== 500) source.responses.set(`GET ${c}`, response);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(source.requests.filter((r) => r.method === "GET" && r.url === b)).toHaveLength(3);
  if (status === 500) {
    expect(result).toMatchObject({
      verified: true,
      failed: [],
      copied: [`${target.root}a`, `${target.root}c`],
    });
    expect(result.skipped).toContainEqual({ url: b, reason: reasons.invalid });
  } else {
    expect(result).toMatchObject({ paused: "busy", verified: false, copied: [`${target.root}a`] });
    expect(result.skipped.filter((item) => !item.url.endsWith("/"))).toEqual([]);
    expect(source.requests.some((r) => r.method === "GET" && r.url === c)).toBe(false);
    source.responses.clear();
    const next = await planMigration(sides);
    expect(await executeMigration(finalizePlan(next, resolve(next)), sides)).toMatchObject({
      verified: true,
      copied: [`${target.root}b`, `${target.root}c`],
    });
  }
});

it.each([
  "inventory",
  "preflight",
  "fill",
])("leaves out an isolated 500 during %s", async (phase) => {
  const { source, target } = await pods();
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "unavailable");
  source.store(`${source.root}z`, "healthy");
  const sides = { source: source.side(), target: target.side() };
  if (phase === "inventory") source.denied.set(`HEAD ${from}`, 500);
  const plan = await planMigration(sides);
  if (phase === "preflight") source.denied.set(`HEAD ${from}`, 500);
  if (phase === "fill")
    target.afterWrite = (url) => {
      if (url === target.acl(to)) target.denied.set(`PUT ${to}`, 500);
    };
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result).toMatchObject({ verified: true, failed: [], copied: [`${target.root}z`] });
  expect(result.skipped).toContainEqual({
    url: from,
    reason: phase === "fill" ? reasons.rejected : reasons.invalid,
  });
  expect(target.data.has(to)).toBe(false);
});

it.each([
  "normal",
  "gone before cleanup",
  "gone before delete",
  "429",
  "lost before",
  "lost after",
  "new file",
  "new lock",
  "refused",
  "busy",
  "offline",
  "signed out",
  "unknown",
])("reconciles a conditional cleanup without deleting owner edits (%s)", async (how) => {
  const { source, target } = await pods("acp", "wac");
  const from = fileAt(source),
    to = fileAt(target);
  source.store(from, "refused content");
  source.store(`${source.root}z`, "healthy");
  const previous = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous,
      async put(row: MoveRow) {
        previous.set(row.sourceUrl, row);
      },
    },
  };
  const trace: string[] = [];
  let attempts = 0;
  let saved: string | undefined;
  sides.target.http = createPodHttp({
    root: target.root,
    fetch: async (url, init) => {
      if (attempts && url === target.acl(to) && init?.method === "GET") trace.push("rule");
      if (url === to) {
        const guard = new Headers(init?.headers).get("if-match");
        if (init?.method === "PUT" && guard) {
          if (how === "gone before cleanup") target.data.delete(to);
          return new Response(null, { status: 415 });
        }
        if (init?.method === "HEAD" && attempts) {
          trace.push("head");
          if (how === "unknown") return new Response(null, { status: 403 });
          if (how === "signed out") return new Response(null, { status: 401 });
        }
        if (init?.method === "DELETE") {
          trace.push("delete");
          attempts++;
          expect(guard).toBeTruthy();
          expect(guard).toBe(previous.get(from)?.etag);
          if (how === "gone before delete") {
            target.data.delete(to);
            return new Response(null, { status: 404 });
          }
          if (how === "busy") return new Response(null, { status: 429 });
          if (how === "offline") throw new TypeError("connection lost");
          if (how === "refused") return new Response(null, { status: 403 });
          if (attempts === 1 && how !== "normal") {
            if (how === "lost after") await target.fetch(url, init);
            if (how === "new file") {
              target.store(to, "", "application/pdf");
              saved = target.data.get(to)?.etag;
            }
            if (how === "new lock") {
              const rule = target.access.get(target.acl(to));
              target.setAcl(to, new TextDecoder().decode(rule?.bytes));
              saved = target.access.get(target.acl(to))?.etag;
            }
            if (how === "429")
              return new Response(null, { status: 429, headers: { "retry-after": "0" } });
            throw new TypeError("connection lost");
          }
        }
      }
      return target.fetch(url, init);
    },
  });
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  if (
    [
      "normal",
      "gone before cleanup",
      "gone before delete",
      "429",
      "lost before",
      "lost after",
    ].includes(how)
  ) {
    expect(target.data.has(to)).toBe(false);
    expect(result).toMatchObject({ verified: true, failed: [], copied: [`${target.root}z`] });
    expect(result.skipped).toContainEqual({ url: from, reason: reasons.rejected });
    expect(previous.get(from)).toEqual({
      sourceUrl: from,
      targetUrl: to,
      stage: "removed",
      pending: false,
    });
    expect(trace).toEqual(
      how === "gone before cleanup"
        ? []
        : how === "normal" || how === "gone before delete"
          ? ["delete"]
          : how === "lost after"
            ? ["delete", "head"]
            : ["delete", "head", "rule", "delete"],
    );
  } else {
    expect(target.data.has(to)).toBe(true);
    expect(attempts).toBe(how === "busy" || how === "offline" ? 3 : 1);
    if (how === "new file") expect(target.data.get(to)?.etag).toBe(saved);
    if (how === "new lock") expect(target.access.get(target.acl(to))?.etag).toBe(saved);
    expect(result.verified).toBe(false);
    expect(result.cleanup).toEqual([to]);
    if (how === "busy") expect(result.paused).toBe("busy");
    else if (how === "offline" || how === "unknown") expect(result.paused).toBe("network");
    else if (how === "signed out") expect(result.paused).toBe("signin");
    else expect(result.copied).toContain(`${target.root}z`);
  }
});

it.each([
  "403",
  "owner edit",
  "no version",
] as const)("accounts for an empty item that could not be locked (%s)", async (failure) => {
  const { source, target } = await pods("acp", "wac");
  const from = fileAt(source),
    to = fileAt(target);
  source.store(from, "private");
  source.store(`${source.root}z`, "healthy");
  const sides = { source: source.side(), target: target.side() };
  target.writeEtags = false;
  let ownerVersion: string | undefined;
  if (failure === "no version") {
    target.afterWrite = (url) => {
      const item = target.data.get(url);
      if (item && url === to) item.etag = "";
    };
  } else {
    target.responses.set(`PUT ${target.acl(to)}`, () => {
      if (failure === "owner edit") {
        target.store(to, "", "application/pdf");
        ownerVersion = target.data.get(to)?.etag;
      }
      return new Response(null, { status: 403 });
    });
  }
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.copied).toEqual([`${target.root}z`]);
  expect(result.skipped.map((s) => s.url)).toContain(from);
  expect(result.verified).toBe(failure === "403");
  if (failure === "403") {
    expect(target.data.has(to)).toBe(false);
    expect(result.cleanup).toBeUndefined();
  } else {
    expect(target.requests.every((r) => r.method !== "DELETE")).toBe(true);
    expect(result.cleanup).toEqual([to]);
    if (failure === "owner edit")
      expect(target.data.get(to)).toMatchObject({ etag: ownerVersion, type: "application/pdf" });
  }
});

it("treats 507 while filling as full and takes back only its own empty placeholder with If-Match", async () => {
  const { source, target } = await pods();
  source.store(`${source.root}a`, "a");
  const dest = `${target.root}a`;
  const opts = { source: source.side(), target: target.side() };
  const plan = await planMigration(opts);
  let tag: string | undefined;
  target.afterWrite = (url) => {
    if (url === target.acl(dest)) {
      tag = target.data.get(dest)?.etag;
      target.denied.set(`PUT ${dest}`, 507);
    }
  };
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(result).toMatchObject({ paused: "quota", verified: false });
  expect(tag).toBeTruthy();
  expect(target.requests.find((r) => r.method === "DELETE")?.headers.get("if-match")).toBe(tag);
  expect(target.data.has(dest)).toBe(false);
});

it("does not take back a different empty file that replaced the placeholder", async () => {
  const { source, target } = await pods();
  source.store(`${source.root}a`, "a");
  const dest = `${target.root}a`;
  const opts = { source: source.side(), target: target.side() };
  const plan = await planMigration(opts);
  target.afterWrite = (url) => {
    if (url === target.acl(dest))
      target.responses.set(`PUT ${dest}`, () => {
        target.store(dest, "");
        return new Response(null, { status: 413 });
      });
  };
  await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(target.data.has(dest)).toBe(true);
  expect(target.requests.filter((r) => r.method === "DELETE")).toEqual([]);
});

it.each(["fill", "grant"])("rechecks permissions before retrying a throttled %s", async (phase) => {
  const { source, target } = await pods("acp", "wac");
  const path = `${source.root}a`,
    dest = `${target.root}a`;
  source.store(path, "private");
  source.setAcl(path, await acl(source, path, policy(grant())));
  let throttled = false;
  const http = createPodHttp({
    root: target.root,
    fetch: async (input, init) => {
      if (
        !throttled &&
        init?.method === "PUT" &&
        new Headers(init.headers).has("if-match") &&
        input === (phase === "fill" ? dest : target.acl(dest))
      ) {
        throttled = true;
        if (phase === "fill") target.setAcl(dest, await acl(target, dest, policy(grant())));
        else source.setAcl(path, await acl(source, path));
        return new Response(null, { status: 429 });
      }
      return target.fetch(input, init);
    },
  });
  const opts = { source: source.side(), target: { ...target.side(), http } };
  const plan = await planMigration(opts);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(throttled).toBe(true);
  expect(result.verified).toBe(false);
  if (phase === "fill") expect(target.data.get(dest)?.bytes.length).toBe(0);
  else expect(await target.permissions(dest)).toEqual(new Set());
});

it("pauses for sign-in during planning when the session is lost while reading access", async () => {
  const { source, target } = await pods();
  const item = `${source.root}x`;
  source.store(item, "x");
  source.responses.set(`GET ${source.acl(item)}`, () => {
    source.denied.set(`HEAD ${source.root}`, 401);
    return new Response(null, { status: 401 });
  });
  await expect(
    planMigration({ source: source.side(), target: target.side() }),
  ).rejects.toMatchObject({ reason: "signin" });
});

it("never assumes a lost reply to a folder create belongs to the move", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response("", { headers: { "content-type": "text/turtle" } }));
  const http = createPodHttp({ root, fetch });
  await expect(
    http.put(`${file}/`, "", { ifNoneMatch: "*", contentType: "text/turtle" }),
  ).rejects.toMatchObject({ reason: "network" });
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "GET"]);
});

it.each([401, 403])("pauses on %i while checking the result of a write", async (status) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError("Load failed"))
    .mockResolvedValueOnce(new Response(null, { status }));
  const http = createPodHttp({ root, fetch });
  await expect(
    http.put(file, "hello", { ifMatch: '"tag"', contentType: "text/plain" }),
  ).rejects.toMatchObject({ reason: status === 401 ? "signin" : "network" });
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "GET"]);
});

it("pauses if the connection breaks while the file is arriving", async () => {
  const { source, target } = await pods("acp", "wac");
  source.store(fileAt(source), "abc");
  source.store(`${source.root}z`, "z");
  const opts = { source: source.side(), target: target.side() };
  const plan = await planMigration(opts);
  source.responses.set(
    `GET ${fileAt(source)}`,
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError("network error"));
          },
        }),
      ),
  );
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(result).toMatchObject({ paused: "network", verified: false, copied: [] });
  expect(result.skipped.every(({ url }) => url === source.root)).toBe(true);
});
function fileAt(side: { root: string }) {
  return `${side.root}a`;
}

it.each([
  ["application/octet-stream", "429"],
  ["application/octet-stream", "lost before"],
  ["application/octet-stream", "lost after"],
  ["application/octet-stream", "false success"],
  ["text/plain", "lost before"],
  ["text/plain", "429"],
])("checks that an empty %s file really replaced the temporary item after %s", async (type, how) => {
  const { source, target } = await pods("acp", "wac");
  const from = fileAt(source),
    to = fileAt(target);
  source.store(from, "", type);
  source.setAcl(from, await acl(source, from, policy(grant())));
  const previous = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous,
      async put(row: MoveRow) {
        previous.set(row.sourceUrl, row);
      },
    },
  };
  let attempts = 0;
  sides.target.http = createPodHttp({
    root: target.root,
    fetch: async (url, init) => {
      if (
        url === to &&
        init?.method === "PUT" &&
        new Headers(init.headers).has("if-match") &&
        ++attempts === 1
      ) {
        if (how === "429") return new Response(null, { status: 429 });
        if (how === "false success") return new Response(null, { status: 205 });
        if (how === "lost after") await target.fetch(url, init);
        throw new TypeError("connection lost");
      }
      return target.fetch(url, init);
    },
  });
  const run = async () => {
    const plan = await planMigration(sides);
    return executeMigration(finalizePlan(plan, resolve(plan)), sides);
  };
  let result = await run();
  if (how === "false success") {
    expect(result.verified).toBe(false);
    expect(previous.get(from)?.stage).not.toBe("verified");
    expect(await target.permissions(to)).toEqual(new Set());
    result = await run();
  }
  expect(attempts).toBe(how === "lost after" ? 1 : 2);
  expect(result).toMatchObject({ verified: true, copied: [to], failed: [] });
  expect(target.data.get(to)?.type).toBe(type);
  expect(previous.get(from)).toMatchObject({ stage: "verified", contentType: type });
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
});

it("does not count another move’s empty marker as a completed copy", async () => {
  const { source, target } = await pods();
  source.store(fileAt(source), "", "application/octet-stream");
  target.store(fileAt(target), "", "application/octet-stream; move=someone-else");
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  expect(plan.resources.find((r) => r.sourceUrl === fileAt(source))?.already).toBeUndefined();
  expect(plan.report.find((r) => r.resourceUrl === fileAt(source))).toMatchObject({
    severity: "needs-decision",
    recommended: "per-resource",
  });
});

it("recognizes a file with unchanged bytes and an unchanged ETag after losing the reply", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError("Load failed"))
    .mockResolvedValueOnce(
      new Response("done", { headers: { etag: '"tag"', "content-type": "text/plain" } }),
    );
  const http = createPodHttp({ root, fetch });
  const response = await http.put(file, new TextEncoder().encode("done"), {
    ifMatch: '"tag"',
    contentType: "text/plain",
  });
  expect(response.ok).toBe(true);
  expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "GET"]);
});

it.each([
  false,
  true,
])("revalidates the source version before a delayed upload (changed %s)", async (edit) => {
  const { source, target } = await pods("acp", "wac");
  const item = fileAt(source);
  source.store(item, "old");
  source.store(`${source.root}z`, "other");
  let rejected = false;
  const opts = {
    source: source.side(),
    target: {
      ...target.side(),
      http: createPodHttp({
        root: target.root,
        fetch: async (input, init) => {
          if (
            input === fileAt(target) &&
            init?.method === "PUT" &&
            new Headers(init.headers).has("if-match") &&
            !rejected
          ) {
            rejected = true;
            if (edit) source.store(item, "new");
            return new Response(null, { status: 429 });
          }
          return target.fetch(input, init);
        },
      }),
    },
  };
  const plan = await planMigration(opts);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(rejected).toBe(true);
  expect(result).toMatchObject({ verified: true, failed: [] });
  expect(result.copied).toContain(`${target.root}z`);
  expect(target.data.has(fileAt(target))).toBe(!edit);
  if (edit)
    expect(result.skipped).toContainEqual({
      url: item,
      reason: expect.stringContaining("changed"),
    });
});
