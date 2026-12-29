// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import { healthTransport } from "../src/apps/health/lib/data/store";
import { createHealthStore, MAX_HEALTH_BODY_BYTES } from "../src/apps/health/lib/model";

const ROOT = "https://caps.health.test/";
const OWNER = `${ROOT}profile#me`;
const CHUNK = 1024 * 1024;

/** A body one chunk past the cap that records how much of it was pulled. */
function oversized() {
  const state = { pulled: 0 };
  const total = MAX_HEALTH_BODY_BYTES / CHUNK + 4;
  const chunk = new TextEncoder().encode(" ".repeat(CHUNK));
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= total) return controller.close();
      state.pulled++;
      controller.enqueue(chunk);
    },
  });
  return { body, state, total };
}

it("reads JSON-LD Health documents through a byte cap instead of response.json() (Diary F11)", async () => {
  const big = oversized();
  const fetch: typeof globalThis.fetch = async () =>
    new Response(big.body, { headers: { "content-type": "application/ld+json" } });
  const store = createHealthStore(fetch, ROOT, OWNER);
  await expect(store.read("diary/2026-11/entry.jsonld")).rejects.toThrow(/byte limit/);
  // Reading stopped at the cap; the rest of the body was never pulled.
  expect(big.state.pulled).toBeLessThan(big.total);
});

it("treats an oversized stored body as a conflict when confirming a lost create (Diary F11)", async () => {
  const big = oversized();
  const fetch: typeof globalThis.fetch = async (_input, init) =>
    init?.method === "PUT"
      ? new Response(null, { status: 412 })
      : new Response(big.body, { headers: { "content-type": "text/turtle" } });
  const response = await healthTransport(fetch)(`${ROOT}health/diary/entry.ttl`, {
    method: "PUT",
    headers: { "if-none-match": "*", "content-type": "text/turtle" },
    body: "<#it> <#p> <#o> .",
  });
  expect(response.status).toBe(412);
  expect(big.state.pulled).toBeLessThan(big.total);
});

it("still reports a transport failure while reading the stored body", async () => {
  const fetch: typeof globalThis.fetch = async (_input, init) =>
    init?.method === "PUT"
      ? new Response(null, { status: 412 })
      : new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new TypeError("connection reset"));
            },
          }),
        );
  await expect(
    healthTransport(fetch)(`${ROOT}health/diary/entry.ttl`, {
      method: "PUT",
      headers: { "if-none-match": "*", "content-type": "text/turtle" },
      body: "<#it> <#p> <#o> .",
    }),
  ).rejects.toThrow("connection reset");
});
