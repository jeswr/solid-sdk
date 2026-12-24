// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { type DeckRepository, deckFromMarkdown } from "@jeswr/solid-slides";
import { longDay, storyDates } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";

const SAMPLES = ["sample-garden.ttl", "sample-studio.ttl"] as const;
const seeding = new WeakMap<typeof fetch, Promise<void>>();
export function seedSlides(session: PodSession, repository: DeckRepository): Promise<void> {
  if (session.mode !== "demo") return Promise.resolve();
  const existing = seeding.get(session.fetch);
  if (existing) return existing;
  const now = Date.now();
  const daysAgo = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000);
  const task = (async () => {
    const { decks, broken } = await repository.list();
    const samples = SAMPLES.map((name) => new URL(name, repository.container).href);
    if (decks.length && !broken.some((entry) => samples.includes(entry.url))) return;
    const { launch, openDay } = storyDates(now);
    const garden = deckFromMarkdown(
      `# A greener neighbourhood
Little Lantern community garden · open day, ${longDay(openDay)}
???
Welcome everyone. Dana introduces the volunteers, then I start.
---
# What we grew together
- 18 raised beds, looked after by 31 neighbours
- A home for pollinators along the north border
- Saturday seed swaps, whatever the weather
Note: Pause for questions.
---
# How to join in
1. Come along any Saturday from 10:00
2. Pick a bed, or share one
3. Take something home to plant
---
# Next season
Plant something small. Share what grows.`,
    );
    garden.theme = "warm";
    garden.created = daysAgo(24);
    garden.modified = daysAgo(9);
    const studio = deckFromMarkdown(
      `# Harbour Map
Northbank Studio and Open Data Works
???
Bram opens. I take over from slide two.
---
# One map for the whole harbour
- Tide times, ferries and moorings in one place
- Built on data the harbour already publishes
- Works on a phone, in the rain, with one hand
---
# What we heard
> I just want to know if the ferry is running.
???
This is the skipper from the second round of interviews.
---
# Launch
1. Quiet release to the harbour office
2. Public launch on ${longDay(launch)}
3. Collect feedback for two weeks, then fix the top five
---
# Thank you
What would you add to the map?`,
    );
    studio.theme = "dark";
    studio.created = daysAgo(16);
    studio.modified = daysAgo(2);
    // Idempotent: an interrupted seed leaves an empty or broken sample, which is replaced.
    await repository.ensure(garden, SAMPLES[0]);
    await repository.ensure(studio, SAMPLES[1]);
  })().catch((error: unknown) => {
    seeding.delete(session.fetch);
    throw error;
  });
  seeding.set(session.fetch, task);
  return task;
}
