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
  it("leaves out an entry that others can read, as the Journal does", async () => {
    const session = await setup();
    await write(session);
    const listing = await (await session.fetch(`${session.storageUrl}journal/`)).text();
    const names = [...new Set(listing.match(/[0-9a-f-]{36}\.ttl/g))];
    expect(names).toHaveLength(3);
    for (const name of names) {
      const entry = `${session.storageUrl}journal/${name}`;
      const shared = await session.fetch(`${entry}.acl`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
          <#owner> a acl:Authorization; acl:agent <${session.webId}>; acl:accessTo <${entry}>;
            acl:mode acl:Read, acl:Write, acl:Control.
          <#public> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>;
            acl:accessTo <${entry}>; acl:mode acl:Read.`,
      });
      expect(shared.ok).toBe(true);
    }
    expect(await readMoods(session)).toEqual([]);
  });
});
