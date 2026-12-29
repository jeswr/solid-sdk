// AUTHORED-BY Claude Opus 5.6
/** What Ask makes of the demo pod's story, and what it then answers. */
import { answerQuestion, type PodItem } from "@jeswr/pod-ask";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type PodReading, readPodItems } from "../../src/apps/ask/lib/pod-items";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoStory } from "../../src/lib/demo-pod/story";
import type { PodSession } from "../../src/lib/session/pod-session";

const now = new Date("2026-12-23T12:00:00Z");
let reading: PodReading;
const progress = vi.fn();
beforeAll(async () => {
  // Trips fills the demo pod when it opens, by the clock. Unset, these answers changed at midnight.
  vi.useFakeTimers({ now, toFake: ["Date"] });
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(now.getTime()) });
  const session = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice Wilder",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
  } as unknown as PodSession;
  reading = await readPodItems(session, {
    signal: new AbortController().signal,
    onProgress: progress,
    now,
    timeZone: "Europe/London",
  });
}, 120_000);
afterAll(() => {
  vi.useRealTimers();
});
const all = (kind: PodItem["kind"]) => reading.items.filter((item) => item.kind === kind);
const ask = (question: string) =>
  answerQuestion(question, reading.items, {
    now,
    timeZone: "Europe/London",
    owner: "Alice Wilder",
  });

describe("the items of the demo pod", () => {
  it("reads all of it, one item for each real thing, under names and not file names", () => {
    expect(reading).toMatchObject({ limited: false, inboxUnidentified: false });
    expect(progress).toHaveBeenLastCalledWith({
      read: expect.any(Number),
      found: expect.any(Number),
    });
    const urls = reading.items.map(({ url }) => url);
    expect(new Set(urls).size).toBe(urls.length);
    for (const { href, title, url } of reading.items) {
      expect(title).not.toMatch(/\.(?:ttl|jsonld)$/);
      expect(title).not.toBe("Untitled");
      expect(href).toMatch(/^\//);
      expect(url).not.toContain(`${DEMO_ROOT}inbox/`);
    }
    for (const kind of [
      "event",
      "task",
      "contact",
      "note",
      "document",
      "sheet",
      "slides",
      "chat",
      "email",
      "transaction",
      "booking",
      "trip",
      "journal",
      "place",
      "media",
      "other",
    ] as const)
      expect(all(kind).length, kind).toBeGreaterThan(0);
  });
  it("says who wrote what others sent", () => {
    for (const item of [...all("chat"), ...all("email")])
      if (item.date) expect(item.from, item.title).toBeTruthy();
  });
});

it.each([
  ["When do we fly to Lisbon?", "Friday 8 January at 09:30"],
  ["Which tasks are overdue?", "Give Maya her umbrella back"],
  ["What's on tomorrow?", "“Design review” at 14:00"],
  ["What is Dana's email address?", "dana.finch@example.org"],
  ["How much did I spend on groceries this month?", "£239.14"],
  ["When does my passport expire?", "18 September 2028"],
  ["What did Bob say about the map labels?", "Bob Meadow wrote"],
  ["What is my bank balance?", "£1,406.45"],
  ["How much is left in my groceries budget?", "£100.86"],
  ["Where did we stay in Ghent?", "Canal House Rooms"],
  // An email to Bram is still a draft in this story.
  ["How many emails did I send Bram?", "You sent two emails to Bram Kerst"],
  ["What was the last email I sent?", "Sync service: one question"],
  ["Have I sent the slides to Bram?", "Your draft “Re: Harbour Map"],
  ["What books was I going to look for?", "The Clockwork Orchard"],
  ["How do I fix the boiler?", "look at the dial first"],
  ["What time can we check in?", "is at 15:00 on Friday 8 January"],
])("answers “%s” from it", (question, part) => {
  expect(ask(question).text).toContain(part);
});
