// AUTHORED-BY Claude Opus 5.6
import { openJournal } from "@jeswr/solid-journal";
import { describe, expect, it, vi } from "vitest";
import { readMoods } from "../src/apps/insights/sources/adapters/journal";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

async function setup() {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.parse("2026-11-11T12:00:00Z"), { calendar: false }),
  });
  const session: PodSession = {
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    displayName: "Fictional sample",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return session;
}
async function write(session: PodSession) {
  const journal = await openJournal(session.fetch, session.storageUrl, session.webId, {
    solidFixture: true,
  });
  await journal.initialize();
  const save = (day: string, mood?: "awful" | "great") => {
    const created = new Date(`${day}T20:00:00Z`);
    return journal.save({
      text: "Private words",
      created,
      tags: [],
      ...(mood && { mood }),
    });
  };
  await save("2026-11-01", "awful");
  await save("2026-11-02", "great");
  await save("2026-11-03");
}
describe("moods from the journal", () => {
  it("reads one to five from entries with a mood, without writing", async () => {
    const session = await setup();
    await write(session);
    const fetch = vi.fn(session.fetch);
    const moods = await readMoods({ ...session, fetch });
    expect(moods.sort((a, b) => a.value - b.value)).toEqual([
      { at: new Date("2026-11-01T20:00:00Z"), value: 1 },
      { at: new Date("2026-11-02T20:00:00Z"), value: 5 },
    ]);
    const methods = fetch.mock.calls.map(([input, init]) =>
      input instanceof Request ? input.method : (init?.method ?? "GET"),
    );
    expect(methods.every((method) => ["GET", "HEAD", "OPTIONS"].includes(method))).toBe(true);
  });
  it("treats a journal that was never started as empty, and does not start one", async () => {
    const session = await setup();
    expect(await readMoods(session)).toEqual([]);
    const folder = await session.fetch(`${session.storageUrl}journal/`, { method: "HEAD" });
    expect(folder.status).toBe(404);
  });
  it("reports a journal it is refused, rather than calling it empty", async () => {
    const session = await setup();
    await write(session);
    const fetch: typeof globalThis.fetch = async (input, init) =>
      String(input instanceof Request ? input.url : input).includes("/journal/")
        ? new Response(null, { status: 403 })
        : session.fetch(input, init);
    await expect(readMoods({ ...session, fetch })).rejects.toThrow();
  });
});
