// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { deleteDocument, restoreDocument } from "../src/apps/docs/editor/operations";
import { comparingVersions } from "../src/apps/docs/editor/version-fetch";
import { buildDocument, serializeTurtle } from "../src/apps/docs/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const ROOT = "https://hyphen.test/alice/";
const DOC = `${ROOT}docs/plan.ttl`;
const LOG = `${ROOT}docs/plan/updates/`;
afterEach(() => vi.restoreAllMocks());

/** Community Solid Server turns down a read's own ETag when the media type has a hyphen. */
const hyphen = (http: typeof fetch): typeof fetch => {
  return async (input, init) => {
    const method = init?.method ?? "GET";
    if (["GET", "HEAD"].includes(method) && new Headers(init?.headers).has("if-match")) {
      const { headers } = await http(input, { method: "HEAD" });
      if (headers.get("content-type")?.includes("-"))
        return new Response(null, { status: 304, headers: { etag: headers.get("etag") ?? "" } });
    }
    return http(input, init);
  };
};

it("deletes and restores a document whose updates the server says are not their own version", async () => {
  // Counted from a real Yjs update: an empty document.
  const update = new Uint8Array([0, 0]);
  const pod = createDemoPod({
    root: ROOT,
    seed: [
      {
        path: "docs/plan.ttl",
        body: await serializeTurtle(buildDocument(DOC, { title: "Harbour plan", updateLog: LOG })),
        contentType: "text/turtle",
      },
      ...["1", "2"].map((name) => ({
        path: `docs/plan/updates/${name}`,
        body: update,
        contentType: "application/octet-stream",
      })),
    ],
  });
  const session = {
    storageUrl: ROOT,
    webId: `${ROOT}profile#me`,
    fetch: hyphen(pod.fetch),
  } as PodSession;
  const gone = await deleteDocument(DOC, session, "Harbour plan");
  expect(gone.failed).toEqual([]);
  // Both records say what the person called it; each file keeps its own name in Trash.
  expect(gone.done.map(({ name }) => name)).toEqual(["Harbour plan", "Harbour plan"]);
  expect(gone.done.map(({ url }) => url.replace(/.*\.trash\/[^/]+\//, "")).sort()).toEqual([
    "plan.ttl",
    "plan/",
  ]);
  expect(pod.has(DOC)).toBe(false);
  const back = await restoreDocument(gone.done, session);
  expect(back.failed).toEqual([]);
  expect(pod.has(DOC)).toBe(true);
});

it("passes only the very version asked for, and never asks again for a change", async () => {
  const http = vi.fn<typeof fetch>(async (_input, init) =>
    new Headers(init?.headers).has("if-match")
      ? new Response(null, { status: 412 })
      : new Response("now", { headers: { etag: '"now"' } }),
  );
  const compare = comparingVersions(http);
  const ask = (etag: string, method = "GET") =>
    compare("https://pod.test/a", { method, headers: { "if-match": etag } });
  expect((await ask('"now"')).status).toBe(200);
  expect((await ask('"before"')).status).toBe(412);
  expect((await ask('W/"now"')).status).toBe(412);
  http.mockClear();
  expect((await ask('"now"', "DELETE")).status).toBe(412);
  expect(http).toHaveBeenCalledTimes(1);
  // Nothing was asked of the version.
  http.mockResolvedValueOnce(new Response(null, { status: 304 }));
  expect((await compare("https://pod.test/a")).status).toBe(304);
});
