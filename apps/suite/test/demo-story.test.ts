// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { createPodClient } from "@jeswr/storage-client";
import { textChips } from "@jeswr/suite-sdk/chips";
import { expect, it, vi } from "vitest";
import { calendarIO } from "../src/apps/calendar/lib/model";
import { loadHosted } from "../src/apps/calendar/state/hosted-events";
import { ChatClient } from "../src/apps/chat/lib/client";
import { loadSeen, type SeenReceipt } from "../src/apps/chat/lib/model";
import { seenBy } from "../src/apps/chat/state/seen";
import { ensureEventsSample } from "../src/apps/events/demo/sample";
import { createDemoPod, type DemoPodSnapshot } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { buildDemoStory } from "../src/lib/demo-pod/story";
import { ALICE, LINKS, PEOPLE, storyDates } from "../src/lib/demo-pod/story/facts";
import { peopleProfile } from "../src/lib/demo-pod/story/people";
import { suitePageFor } from "../src/lib/pod-links";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";

const text = ({ body }: DemoPodSnapshot["resources"][number][1]) => new TextDecoder().decode(body);
/** The targets of every chip in a stored item: message text, task descriptions, document HTML. */
function chips(stored: string): string[] {
  const value = stored.replaceAll('\\"', '"').replaceAll("\\n", "\n");
  const anchors = [...value.matchAll(/<a [^>]*data-chip[^>]*>/g)].map(
    ([tag]) => /href="([^"]+)"/.exec(tag)?.[1] as string,
  );
  return [...textChips(value).map(({ ref }) => ref.iri), ...anchors];
}

it("builds the whole story without queuing behind a first search waiting for that story", async () => {
  const waiting = Promise.withResolvers<void>();
  const made = Promise.withResolvers<ReturnType<typeof createDemoPod>>();
  const reader = createPodClient({
    storage: DEMO_ROOT,
    fetch: async (...args) => {
      waiting.resolve();
      return (await made.promise).fetch(...args);
    },
  });
  await waiting.promise;
  const timers = vi.spyOn(globalThis, "setTimeout");
  try {
    made.resolve(createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) }));
    // The two-second discovery queue timeout would conceal a circular wait.
    // Check which delays were scheduled, independent of machine speed.
    expect(timers.mock.calls.map(([, delay]) => delay)).not.toContain(2_000);
  } finally {
    timers.mockRestore();
    made.resolve(createDemoPod({ root: DEMO_ROOT }));
    await reader;
  }
}, 30_000);

it("links only to items that exist, and links them both ways across the apps", async () => {
  const snapshot = await buildDemoStory(Date.now());
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot });
  for (const { iri } of Object.values(LINKS))
    expect(pod.has(iri.split("#")[0] as string), iri).toBe(true);
  const targets = new Map<string, Set<string>>();
  for (const [url, resource] of snapshot.resources) {
    if (!/turtle|json/.test(resource.contentType)) continue;
    for (const iri of chips(text(resource))) {
      const document = iri.split("#")[0] as string;
      if (document.startsWith(DEMO_ROOT)) expect(pod.has(document), `${url} → ${iri}`).toBe(true);
      else expect(await peopleProfile(document), `${url} → ${iri}`).toContain("foaf");
      const from = url.slice(DEMO_ROOT.length).split("/")[0] as string;
      targets.set(from, (targets.get(from) ?? new Set()).add(document));
    }
  }
  const apps = (from: string) =>
    new Set([...(targets.get(from) ?? [])].map((url) => new URL(url).pathname.split("/")[1]));
  expect([...apps("docs")]).toEqual(expect.arrayContaining(["tasks", "sheets", "slides"]));
  expect([...apps("tasks")]).toEqual(expect.arrayContaining(["docs", "notes", "sheets"]));
  expect([...apps("notes")]).toEqual(expect.arrayContaining(["places"]));
  expect([...apps("chat")]).toEqual(expect.arrayContaining(["calendar", "photos", "trips"]));
});

it("shows who has seen the chat messages, with one person still to read the last one", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    snapshot: await buildDemoStory(Date.now()),
  });
  const chat = new ChatClient(pod.fetch, DEMO_ROOT, DEMO_WEBID, pod.fetch, "Alice", false);
  const standing = new Map<string, string>();
  for (const slug of ["harbour-map", "lisbon-weekend", "little-lantern", "carol"]) {
    const url = `${DEMO_ROOT}chat/rooms/${slug}/`;
    const room = await chat.room(url);
    const { messages } = await chat.messages(url, { days: 60 });
    const others = (room.memberContainers ?? []).filter(({ owner }) => owner !== room.creator);
    const receipts = new Map<string, SeenReceipt>();
    for (const member of others) {
      const { receipt } = await loadSeen(pod.fetch, url, member);
      expect(receipt, `${slug} ${member.owner}`).toBeDefined();
      if (receipt) receipts.set(member.owner, receipt);
    }
    const people = others.map(({ owner }) => owner);
    const seen = [...seenBy(messages, room.creator as string, people, receipts).values()].at(-1);
    standing.set(slug, `${seen?.status} ${seen?.seen.length} ${seen?.waiting.length}`);
  }
  expect(Object.fromEntries(standing)).toEqual({
    "harbour-map": "seen 2 0",
    "lisbon-weekend": "sent 1 1",
    "little-lantern": "seen 2 0",
    carol: "seen 1 0",
  });
});

it("has something in every app of the story, and nothing written in the future", async () => {
  const now = Date.now();
  const { resources, containers } = await buildDemoStory(now);
  const count = (path: string) =>
    resources.filter(([url]) => url.startsWith(`${DEMO_ROOT}${path}`)).length;
  for (const [path, least] of [
    ["calendar/", 10],
    ["chat/rooms/", 20],
    ["docs/", 4],
    ["journal/", 10],
    ["mail/alice/threads/", 10],
    ["money/", 5],
    ["notes/", 7],
    ["photos/items/", 10],
    ["places/visits/", 10],
    ["sheets/", 6],
    ["slides/", 2],
    ["tasks/projects/harbour-map/", 8],
    ["trips/reservations/", 6],
  ] as const)
    expect(count(path), path).toBeGreaterThanOrEqual(least);
  for (const [url, { modified }] of [...resources, ...containers])
    expect(modified, url).toBeLessThanOrEqual(now);
});

it.each([
  ["a Sunday evening", "2026-06-28T21:30:00Z"],
  ["a Saturday", "2026-08-01T09:00:00Z"],
  ["the week the clocks go forward", "2027-03-26T10:00:00Z"],
  ["the night the clocks go back", "2026-10-25T00:30:00Z"],
  ["new year's eve", "2026-12-31T23:50:00Z"],
  ["a leap day", "2028-02-29T12:00:00Z"],
])("can be opened on %s", async (_, time) => {
  const now = Date.parse(time);
  vi.useFakeTimers({ now, toFake: ["Date"] });
  try {
    const { ghent, today, review, launch, openDay, lisbon } = storyDates(now);
    const order = [ghent.start, ghent.end, today, review, launch, openDay, lisbon.end];
    expect(order).toEqual([...order].sort());
    const { resources } = await buildDemoStory(now);
    expect(resources.map(([url]) => url)).toContain(LINKS.brief.iri.split("#")[0]);
  } finally {
    vi.useRealTimers();
  }
});

it("opens links to places, bookings, decks, albums, rooms and people inside the suite", () => {
  const page = (ref: Parameters<typeof suitePageFor>[0]) => suitePageFor(ref, DEMO_ROOT);
  expect(page(LINKS.trips)).toBe("/trips");
  expect(page({ iri: `${DEMO_ROOT}places/places/1.ttl`, kind: "place", label: "Home" })).toBe(
    "/places?place=1",
  );
  expect(page(LINKS.launchDeck)).toBe(
    `/slides?deck=${encodeURIComponent(`${DEMO_ROOT}slides/sample-studio.ttl`)}`,
  );
  expect(page(LINKS.ghentAlbum)).toMatch(/^\/photos\/a\/[^/]+$/);
  expect(page(LINKS.projectRoom)).toMatch(/^\/chat\/r\/[^/]+$/);
  expect(page({ iri: `${DEMO_ROOT}drive/notes.md`, kind: "link", label: "Notes" })).toMatch(
    /^\/drive\/p\//,
  );
  expect(page({ iri: `${DEMO_ROOT}drive/`, kind: "link", label: "Drive" })).toMatch(
    /^\/drive\/f\//,
  );
  expect(page({ iri: PEOPLE.carol.webId, kind: "person", label: "Carol Wilder" })).toBe(
    "/contacts?q=Carol+Wilder",
  );
  const inPod = (path: string) =>
    page({ iri: `${DEMO_ROOT}${path}`, kind: "link", label: "Saved" }) ?? "";
  // The pod names trips and media items, with or without an extension.
  for (const [path, href] of [
    ["trips/jwbulb3l", "/trips?trip=jwbulb3l"],
    ["trips/a.ttl#it", "/trips?trip=a.ttl"],
    ["trips/reservations/r1", "/trips?booking=r1"],
    ["journal/e1.ttl#it", "/journal?entry=e1.ttl"],
    ["whiteboards/", "/whiteboard"],
    // Money knows an account by its whole address.
    ["money/accounts/a.ttl#it", `/money/a/${encodeRef(`${DEMO_ROOT}money/accounts/a.ttl#it`)}`],
    ["money/accounts/a.ttl", "/money"],
    ["recipes/", "/recipes"],
  ] as const)
    expect(inPod(path)).toBe(href);
  for (const name of ["3f2c", "import-1.ttl"])
    expect(inPod(`media/${name}#it`)).toBe(
      `/media/item?${new URLSearchParams({ ref: `${DEMO_ROOT}media/${name}` })}`,
    );
  expect(inPod("media/")).toBe("/media");
  for (const path of [
    "media/covers/1.jpg",
    "media/settings/goal.ttl",
    "trips/ticket.pdf",
    "whiteboards/b.excalidraw",
  ])
    expect(inPod(path)).toMatch(/^\/drive\/p\//);
  const file = `${DEMO_ROOT}money/receipt.pdf`;
  expect(page({ iri: file, kind: "link", label: "Receipt" })).toMatch(/^\/drive\/p\//);
  // Everything else keeps its ordinary link.
  const link = (root: string, path: string) =>
    suitePageFor({ iri: `${root}${path}`, kind: "link", label: "Journal" }, root);
  expect(link("https://pod.example/me/", "public/sites/journal/index.html")).toBeUndefined();
  expect(link("https://pod.example/me/", "publish/journal/pages/about.ttl")).toBe("/publish");
  expect(link(DEMO_ROOT, "public/sites/journal/index.html")).toMatch(/^\/drive\/p\//);
  expect(page(LINKS.launchPlan)).toBeUndefined();
  expect(page({ iri: "https://pod.example/x", kind: "link", label: "x" })).toBeUndefined();
  expect(page({ iri: "https://pod.example/#me", kind: "person", label: "x" })).toBeUndefined();
});

it("shows the open day Alice hosts once, on the days her calendar has it", async () => {
  const now = Date.now();
  const snapshot = await buildDemoStory(now);
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot });
  const session = {
    mode: "demo",
    webId: ALICE.webId,
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
  } as PodSession;
  await ensureEventsSample(session, new Date(now));
  const { items } = await loadHosted(session);
  const hosted = items.find(({ data }) => data.name === LINKS.openDay.label);
  const url = LINKS.openDay.iri.split("#")[0] as string;
  const entry = await calendarIO(pod.fetch, DEMO_ROOT).loadEvent(url);
  expect(hosted?.data.uid).toBeTruthy();
  expect(entry?.data.uid).toBe(hosted?.data.uid);
  expect(entry?.data.start).toEqual(hosted?.data.start);
});
