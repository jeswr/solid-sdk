// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// sst-sljm (Diary F16): the Health demo seed reserves its clock first and writes a completion
// marker last, so an interrupted seed resumes on a later visit with the same data.

import { checkOwnerOnly } from "@jeswr/pod-access";
import { createPodClient } from "@jeswr/storage-client";
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/health/demo/sample";
import { sampleRuns } from "../src/apps/health/demo/story";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { emptyHealthDocument } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/types";

const ROOT = "https://seed.test/";
const OWNER = `${ROOT}profile#me`;
const NOW = new Date("2026-11-20T12:00:00Z");
const LATER = new Date("2026-12-02T09:00:00Z");

function demo(fetch?: (pod: ReturnType<typeof createDemoPod>) => typeof globalThis.fetch) {
  const pod = createDemoPod({ root: ROOT });
  const session = (wrapped = fetch?.(pod) ?? pod.fetch): PodSession => ({
    mode: "demo",
    webId: OWNER,
    displayName: "Avery",
    storageUrl: ROOT,
    // A fresh function each time: ensureSample shares one flight per fetch.
    fetch: (input, init) => wrapped(input, init),
    subscribe: pod.subscribe,
    reset: async () => {},
  });
  return { pod, session };
}
const has = (pod: ReturnType<typeof createDemoPod>, path: string) =>
  pod.has(`${ROOT}health/${path}`);

it("resumes an interrupted seed with the reserved clock and then marks it complete", async () => {
  let fail = true;
  const { pod, session } = demo((pod) => async (input, init) => {
    // Interrupt the seed at its last step (the diary), after every other step was written.
    if (fail && init?.method === "PUT" && String(input).includes("/health/diary/2026-11/")) {
      fail = false;
      return new Response(null, { status: 500 });
    }
    return pod.fetch(input, init);
  });
  await expect(ensureSample(session(), NOW)).rejects.toThrow();
  expect(has(pod, ".sample-progress.ttl")).toBe(true);
  expect(has(pod, ".sample-complete.ttl")).toBe(false);
  // Meanwhile the visitor edits a sample record and a sample workout: a resumed seed keeps both.
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  const edited = ["medications/sample-vitamin.ttl", `workouts/${sampleRuns(NOW)[0]?.id}/index.ttl`];
  for (const path of edited) {
    const { etag } = await store.read(path);
    await store.write(path, emptyHealthDocument(), { etag: etag as string });
  }
  // A later visit, on a later day, completes the same sample instead of skipping it.
  await ensureSample(session(), LATER);
  expect(has(pod, ".sample-complete.ttl")).toBe(true);
  const reference = demo();
  await ensureSample(reference.session(), NOW);
  const paths = (snapshot: ReturnType<typeof pod.snapshot>) =>
    Object.keys(snapshot)
      .filter((url) => url.includes("/health/") && !url.endsWith(".acl"))
      .sort();
  expect(paths(pod.snapshot())).toEqual(paths(reference.pod.snapshot()));
  for (const path of edited) expect((await store.read(path)).document.size).toBe(0);
  // Complete: a further visit writes nothing.
  const before = pod.snapshot();
  await ensureSample(session(), LATER);
  expect(pod.snapshot()).toEqual(before);
});

it("leaves a pod seeded before the markers existed, and real pods, alone", async () => {
  const { pod, session } = demo();
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  await store.initialize();
  await store.write("observations/2026-11.ttl", emptyHealthDocument(), { create: true });
  const before = pod.snapshot();
  await ensureSample(session(), NOW);
  await ensureSample({ ...session(), mode: "solid" } as PodSession, NOW);
  expect(pod.snapshot()).toEqual(before);
});

it("seeds a pod whose empty layout was created before the clock was reserved", async () => {
  const { pod, session } = demo();
  await createHealthDataStore(pod.fetch, ROOT, OWNER).initialize();
  await ensureSample(session(), NOW);
  expect(has(pod, ".sample-complete.ttl")).toBe(true);
});

it.each([
  ["complete marker", "HEAD", ".sample-complete.ttl"],
  ["clock", "GET", ".sample-progress.ttl"],
  ["layout", "GET", "observations/"],
  ["sample record", "PUT", "medications/sample-vitamin.ttl"],
])("fails, and retries later, when the %s can't be read or written", async (_name, method, path) => {
  let fail = true;
  const { pod, session } = demo((pod) => async (input, init) => {
    if (fail && (init?.method ?? "GET") === method && String(input) === `${ROOT}health/${path}`)
      return new Response(null, { status: 503 });
    return pod.fetch(input, init);
  });
  await expect(ensureSample(session(), NOW)).rejects.toThrow();
  fail = false;
  await ensureSample(session(), NOW);
  expect(has(pod, ".sample-complete.ttl")).toBe(true);
});

it("refuses a clock marker that holds no clock", async () => {
  const { pod, session } = demo();
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  await store.initialize();
  await store.write(".sample-progress.ttl", emptyHealthDocument(), { create: true });
  await expect(ensureSample(session(), NOW)).rejects.toThrow("Couldn't check your Health storage");
});

// Each save used to set up and check every folder again: some 4,700 requests, and five seconds of
// "Opening Health" on the first visit to the demo.
it("sets up the diary's folders once each, and leaves every one of them private", async () => {
  const folders: string[] = [];
  let requests = 0;
  const { pod, session } = demo((pod) => async (input, init) => {
    requests++;
    if (init?.method === "PUT" && String(input).endsWith("/")) folders.push(String(input));
    return pod.fetch(input, init);
  });
  await ensureSample(session(), NOW);
  const diary = folders.filter((folder) => folder.startsWith(`${ROOT}health/diary/`));
  expect(diary.length).toBeGreaterThan(0);
  expect(new Set(diary).size).toBe(diary.length);
  expect(requests).toBeLessThan(1600);
  const { storage } = await createPodClient({ fetch: pod.fetch, storage: ROOT });
  // health-diary-acl.test.ts shows that this check notices a folder others can read.
  const access = (url: string) =>
    checkOwnerOnly({ storage, url, ownerWebId: OWNER, accessModel: "wac" });
  for (const folder of folders)
    expect(await access(folder), folder).toMatchObject({ private: true });
  // A store for a real save finds nothing to repair.
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  expect(await store.inspectFolder()).toEqual({ state: "private" });
  await expect(
    store.write("diary/2026-11/after.ttl", emptyHealthDocument(), { create: true }),
  ).resolves.toBeDefined();
});
