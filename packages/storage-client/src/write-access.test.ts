// AUTHORED-BY Claude Opus 5.6
import { Parser } from "n3";
import { expect, test, vi } from "vitest";
import { wacAllowOf, withWriteAccess } from "./index.js";

const URL_ = "https://pod.example/deck.ttl";
const SILENT = { "content-type": "text/turtle", "accept-patch": "text/n3" };
/** A server that answers reads with `headers` and patches with `patched`. */
function server(headers: Record<string, string>, patched: number | Error = 409, status = 200) {
  return vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method !== "PATCH")
      return new Response(status === 200 ? "<> a <#x>." : null, { status, headers });
    if (patched instanceof Error) throw patched;
    return new Response(null, { status: patched });
  });
}

test.each([
  [409, { read: true, write: true, append: true, control: false }],
  [403, { read: true, write: false, append: false, control: false }],
  [401, null],
  [415, null],
  [200, null],
  [new TypeError("offline"), null],
])("a patch answered with %s reads as %j", async (patched, expected) => {
  const fetch = server(SILENT, patched);
  const response = await withWriteAccess(fetch)(URL_);
  expect(wacAllowOf(response.headers)).toEqual(expected);
  expect(await response.text()).toBe("<> a <#x>.");
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("the patch only deletes one statement, about nothing the document names", async () => {
  const fetch = server(SILENT);
  await withWriteAccess(fetch)(new Request(URL_));
  const [url, init] = fetch.mock.calls[1] ?? [];
  expect(url).toBe(URL_);
  expect(init?.headers).toEqual({ "content-type": "text/n3" });
  const quads = new Parser({ format: "text/n3", baseIRI: URL_ }).parse(String(init?.body));
  const solid = "http://www.w3.org/ns/solid/terms#";
  const patch = quads.filter(({ graph }) => graph.termType === "DefaultGraph");
  expect(patch.map(({ predicate }) => predicate.value).sort()).toEqual([
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
    `${solid}deletes`,
  ]);
  const deleted = quads.filter(({ graph }) => graph.termType !== "DefaultGraph");
  expect(deleted).toHaveLength(1);
  expect(deleted[0]?.subject.value).toMatch(/^https:\/\/pod\.example\/deck\.ttl#[0-9a-f-]{36}$/);
});

test("keeps the address of the answer", async () => {
  const fetch = server(SILENT);
  fetch.mockImplementationOnce(async () =>
    Object.defineProperty(new Response("", { headers: SILENT }), "url", { value: URL_ }),
  );
  expect((await withWriteAccess(fetch)(URL_)).url).toBe(URL_);
});

test.each<[string, Record<string, string>, RequestInit?, number?]>([
  ["the server says it already", { ...SILENT, "wac-allow": 'user="read",public=""' }],
  ["the server takes no N3 patch", { "content-type": "text/turtle" }],
  ["it is not Turtle", { ...SILENT, "content-type": "image/png" }],
  ["there is no content type", { "accept-patch": "text/n3" }],
  ["it is not a read", SILENT, { method: "PUT" }],
  ["the read was refused", SILENT, undefined, 403],
])("asks nothing when %s", async (_why, headers, init, status) => {
  const fetch = server(headers, 409, status);
  if (!headers["content-type"])
    fetch.mockImplementationOnce(async () => new Response(null, { headers }));
  const response = await withWriteAccess(fetch)(URL_, init);
  expect(fetch).toHaveBeenCalledOnce();
  expect(response.headers.get("wac-allow")).toBe(headers["wac-allow"] ?? null);
});

test("asks nothing about a folder", async () => {
  const fetch = server(SILENT);
  await withWriteAccess(fetch)("https://pod.example/deck/");
  expect(fetch).toHaveBeenCalledOnce();
});

test("the question goes where, and as whom, the read went, and stops with it", async () => {
  const fetch = server(SILENT);
  const reading = new AbortController();
  const as = { credentials: "omit", referrerPolicy: "no-referrer" } as const;
  await withWriteAccess(fetch)(URL_, { ...as, signal: reading.signal });
  await withWriteAccess(fetch)(new Request(URL_, { ...as, signal: reading.signal }));
  for (const call of [1, 3]) {
    const init = fetch.mock.calls[call]?.[1];
    expect(init).toMatchObject({ ...as, method: "PATCH", redirect: "manual" });
    expect(init?.signal?.aborted).toBe(false);
  }
  reading.abort();
  expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
});

test("a question that is never answered does not hold up the document", async () => {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  const fetch = vi.fn<typeof globalThis.fetch>((_input, init) =>
    init?.method === "PATCH"
      ? new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          limit.abort();
        })
      : Promise.resolve(new Response("<> a <#x>.", { headers: SILENT })),
  );
  const response = await withWriteAccess(fetch)(URL_);
  expect(timeout).toHaveBeenCalledWith(5000);
  expect(await response.text()).toBe("<> a <#x>.");
  expect(response.headers.has("wac-allow")).toBe(false);
  timeout.mockRestore();
});
