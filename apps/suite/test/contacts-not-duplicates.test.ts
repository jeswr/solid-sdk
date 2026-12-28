// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import {
  ContactsWriteError,
  PartialWriteError,
  retryConflicts,
  rootCause,
} from "../src/apps/contacts/lib/model/transport";
import { NotDuplicatesFile } from "../src/apps/contacts/state/not-duplicates";

const ROOT = "https://pod.example/alice/";
const FILE = `${ROOT}settings/contacts-preferences.json`;

/** One settings file, with conditional writes. */
function storage(initial?: string) {
  let body = initial;
  let version = 1;
  const puts: { url: string; body: string }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if ((init?.method ?? "GET") === "GET")
      return body === undefined
        ? new Response(null, { status: 404 })
        : new Response(body, { headers: { etag: `"${version}"` } });
    const free = body === undefined ? headers.get("if-none-match") === "*" : false;
    if (!free && headers.get("if-match") !== `"${version}"`)
      return new Response(null, { status: 412 });
    body = String(init?.body);
    version++;
    puts.push({ url: String(input), body });
    return new Response(null, { status: 205 });
  });
  return { fetch, puts, read: () => (body === undefined ? undefined : JSON.parse(body)) };
}

describe("the Not duplicates choices in the person's storage", () => {
  it("are made on the first choice, and nothing is written before", async () => {
    const pod = storage();
    const file = new NotDuplicatesFile(pod.fetch, ROOT);
    expect(await file.join(new Set())).toEqual(new Set());
    expect(pod.puts).toEqual([]);
    expect(await file.join(new Set(["a b"]))).toEqual(new Set(["a b"]));
    expect(pod.puts.map(({ url }) => url)).toEqual([FILE]);
    expect(pod.read()).toEqual({ notDuplicates: ["a b"] });
  });

  it("joins what two devices chose at the same moment, and keeps other settings", async () => {
    const pod = storage('{"other":{"kept":true},"notDuplicates":["a b",7]}');
    const devices = [1, 2].map(() => new NotDuplicatesFile(pod.fetch, ROOT));
    await Promise.all(devices.map((file, index) => file.join(new Set([`c${index} d`]))));
    expect(pod.read().other).toEqual({ kept: true });
    expect(new Set(pod.read().notDuplicates)).toEqual(new Set(["a b", "c0 d", "c1 d"]));
    const writes = pod.puts.length;
    expect((await devices[0]?.join(new Set(["a b"])))?.size).toBe(3);
    expect(pod.puts).toHaveLength(writes);
  });

  it.each([
    "not json",
    "[]",
    "null",
  ])("leaves a file it doesn't know as it is: %s", async (text) => {
    const pod = storage(text);
    await expect(new NotDuplicatesFile(pod.fetch, ROOT).join(new Set(["a b"]))).rejects.toThrow();
    expect(pod.puts).toEqual([]);
  });

  it("writes nothing when the file can't be read, is too long or has no version", async () => {
    const answers = [
      new Response(null, { status: 403 }),
      new Response("x".repeat(2 * 1024 * 1024 + 1), { headers: { etag: '"1"' } }),
      new Response("{}"),
    ];
    for (const answer of answers) {
      const fetch = vi.fn(async () => answer);
      await expect(new NotDuplicatesFile(fetch, ROOT).join(new Set(["a b"]))).rejects.toThrow();
      expect(fetch).toHaveBeenCalledOnce();
    }
  });

  it("reports a refused save", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Response(null, { status: 403 })
        : new Response(null, { status: 404 }),
    );
    await expect(new NotDuplicatesFile(fetch, ROOT).join(new Set(["a b"]))).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("retrying a write that met another", () => {
  const met = (status: number) => new ContactsWriteError(status, FILE, null);
  it.each([
    412, 409,
  ])("tries again after a %i, also inside a partly done change", async (status) => {
    const work = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(met(status))
      .mockRejectedValueOnce(new PartialWriteError([], new PartialWriteError([], met(status))))
      .mockResolvedValue("done");
    expect(await retryConflicts(work)).toBe("done");
    expect(work).toHaveBeenCalledTimes(3);
  });
  it("gives up after five tries, and at once for anything else", async () => {
    const busy = vi.fn(async () => {
      throw met(412);
    });
    await expect(retryConflicts(busy)).rejects.toMatchObject({ status: 412 });
    expect(busy).toHaveBeenCalledTimes(5);
    for (const error of [met(403), new Error("other")]) {
      const work = vi.fn(async () => {
        throw error;
      });
      await expect(retryConflicts(work)).rejects.toBe(error);
      expect(work).toHaveBeenCalledOnce();
    }
  });
  it("finds what stopped a partly done change", () => {
    const cause = met(412);
    expect(rootCause(new PartialWriteError([], cause))).toBe(cause);
    expect(rootCause(cause)).toBe(cause);
  });
});
