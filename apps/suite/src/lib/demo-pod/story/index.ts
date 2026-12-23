// AUTHORED-BY Claude Opus 5.6
/**
 * Builds the demo pod with the persona's whole story in it, by running the apps' own stores
 * against a pod in memory. What a visitor opens is therefore what the apps would have written,
 * and an app that changes its format changes the demo with it. The result is a snapshot, so
 * the "modified" dates that the story sets along the way are kept.
 */
import type { DemoPodSession } from "@/lib/session/types";
import { DEMO_ROOT, DEMO_WEBID } from "../constants";
import { createDemoPod, type DemoPodSnapshot } from "../pod";
import { buildDemoSeed } from "../seed";
import type { StoryContext } from "./context";
import { seedCalendar } from "./calendar";
import { seedChat } from "./chat";
import { seedContacts } from "./contacts";
import { seedDocs } from "./docs";
import { ALICE, storyDates } from "./facts";
import { seedMail } from "./mail";
import { seedNotes } from "./notes";
import SAMPLES from "./samples";
import { seedSheets } from "./sheets";
import { seedTasks } from "./tasks";

/** Placeholders in the base seed that the story replaces. */
const REPLACED =
  /^(?:docs\/launch|notes\/weekend\.ttl$|calendar\/personal\/.|calendar\/work\/(?:planning|design)\.ttl$)/;
const DRIVE_NOTES = [
  "# Notes",
  "",
  "- Ask Bram about the sync service",
  "- Send Carol the big version of the waffle photo",
  "- Draft the launch plan in Docs",
  "",
].join("\n");

export async function buildDemoStory(now: number): Promise<DemoPodSnapshot> {
  let time = now;
  const seed = (await buildDemoSeed(now))
    .filter(({ path }) => !REPLACED.test(path))
    .map((file) => (file.path === "drive/notes.md" ? { ...file, body: DRIVE_NOTES } : file));
  const pod = createDemoPod({ root: DEMO_ROOT, seed, now: () => time });
  const session: DemoPodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: ALICE.name,
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => undefined,
  };
  const places = new Map<string, string>();
  const story: StoryContext = {
    now,
    dates: storyDates(now),
    session,
    clock: () => new Date(time),
    setClock: (value) => {
      time = value;
    },
    place: (name) => {
      const url = places.get(name);
      if (!url) throw new Error(`The story has no place called ${name}`);
      return url;
    },
  };
  // Samples first: other items link to the places they create.
  for (const sample of Object.values(SAMPLES)) {
    story.setClock(now);
    await sample(session, new Date(now));
  }
  const { openPlaces } = await import("@/apps/places/lib/data");
  const repository = await openPlaces(session);
  await repository.initialize();
  for (const { url, data } of (await repository.load()).places) places.set(data.name, url);
  await seedContacts(story);
  await seedCalendar(story);
  await seedDocs(story);
  await seedNotes(story);
  await seedSheets(story);
  await seedTasks(story);
  await seedChat(story);
  await seedMail(story);
  return pod.snapshot();
}
