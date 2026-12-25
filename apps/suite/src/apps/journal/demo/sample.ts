// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { EntryData, JournalStore } from "@jeswr/solid-journal";
import { SAMPLE_PHOTOS, type SampleSlug } from "@/apps/photos/demo/library";
import { assetMarker } from "@/lib/demo-pod/assets";
import { dayFrom, storyDates } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";

type Story = readonly [
  title: string,
  text: string,
  mood: NonNullable<EntryData["mood"]>,
  tag: string,
];
/** The last few weeks, by days ago. */
const RECENT: Record<number, Story> = {
  0: [
    "A little room to breathe",
    "Took the long way home through Willowbank and left my phone in my pocket. The launch list is still long, but it is *our* list and it is getting shorter.\n\nSmall thing to remember: a quiet walk can change the whole afternoon.",
    "good",
    "outdoors",
  ],
  1: [
    "The map finally looks like a map",
    'Bob fixed the tiles and suddenly the harbour was just **there**, boats and all. Bram went quiet on the call and then said "oh, that\'s lovely".',
    "great",
    "work",
  ],
  2: [
    "Seedlings everywhere",
    "Dana gave me two trays of peas and marigolds for the children's table. They are on every windowsill now.\n\n- Water them in the morning\n- Ask Alex about the spare pots",
    "good",
    "garden",
  ],
  3: [
    "Flat found!",
    "Maya found a flat in Lisbon with a balcony, and I booked it before anyone could change their mind. Now I need to find my passport.",
    "great",
    "travel",
  ],
  4: [
    "A slower kind of day",
    "Work felt noisy today. I made soup, put on a favourite album and let the evening be simple. Tomorrow is a fresh page.",
    "okay",
    "reflection",
  ],
  7: [
    "Book club at Alex's",
    "We argued about the ending of The Clockwork Orchard for an hour, and nobody changed their mind. Oat biscuits, again. No complaints.",
    "good",
    "friends",
  ],
};
/** Ghent, day by day. */
const GHENT: Record<number, Story> = {
  0: [
    "Hello, Ghent",
    "Carol read the whole guidebook aloud on the train. We dropped our bags and went straight to the water. The whole of Graslei was gold.",
    "great",
    "travel",
  ],
  1: [
    "Castle, then waffles",
    "Gravensteen in the morning and the Blue Bicycle after. Carol says it was the best waffle of the trip, and it was only the second.",
    "great",
    "travel",
  ],
  2: [
    "One last walk by the canal",
    "Quiet water, church bells, wet cobbles. We promised to do this every year.",
    "good",
    "travel",
  ],
};
/** Stands for the Saturday at the garden, whose distance depends on the weekday. */
const GARDEN = -1;
/** Ordinary days further back, by days ago. Days in Ghent take precedence. */
const OLDER: Record<number, Story> = {
  9: [
    "Made something with my hands",
    "Spent an hour at the Moss Lane pottery studio. My bowl leans to one side, but it is mine.\n\n- Try again next week\n- Enjoy the practice",
    "great",
    "creativity",
  ],
  [GARDEN]: [
    "Saturday jobs at Little Lantern",
    "Turned the compost, mended the gate and drank three cups of tea. Dana is planning an open day. I said I would make the poster.",
    "good",
    "garden",
  ],
  33: [
    "The skipper",
    "Interview day. A ferry skipper told us they just want to know if the boat is running. I wrote it on a sticky note and put it on my screen.",
    "good",
    "work",
  ],
  17: [
    "Too many tabs",
    "Said yes to one thing too many this week. Wrote it all down, crossed out half, felt better.",
    "bad",
    "reflection",
  ],
  28: [
    "Packing for Ghent",
    "One bag, one book, two pairs of dry socks. Carol has a spreadsheet. Of course.",
    "good",
    "travel",
  ],
  31: [
    "Piano, badly",
    "Played the same eight bars for an hour. By the end the left hand knew something the right hand did not.",
    "okay",
    "creativity",
  ],
  35: [
    "First sketches of the harbour",
    "Filled four pages with little boats. One of them might even be a good idea.",
    "good",
    "work",
  ],
  39: [
    "What I want to keep",
    "Coffee by the window at Fern & Finch, a good book, and time to think.\n\n> Make space for the ordinary things.",
    "good",
    "gratitude",
  ],
  44: [
    "Rain all day",
    "Cancelled everything and made a very large pan of stew. The neighbours got some too.",
    "okay",
    "reflection",
  ],
  43: [
    "We won the Harbour Map",
    "Sam rang at four with the news. Open Data Works said yes. Bob did a small dance and denied it afterwards.",
    "great",
    "work",
  ],
  57: [
    "Bed number eleven",
    "Dana gave me my own raised bed. It is mostly stones. I love it.",
    "great",
    "garden",
  ],
  64: [
    "Starting again",
    "Bought a new notebook, then remembered I have this one. A page most days, that is the whole plan.",
    "good",
    "reflection",
  ],
};
/** Photos from the same days in the demo's camera roll, by the title of their entry. */
const PICTURES: Record<string, readonly SampleSlug[]> = {
  "Hello, Ghent": ["ghent-square"],
  "Castle, then waffles": ["ghent-waffle", "ghent-violas"],
  "One last walk by the canal": ["ghent-belfry"],
  "Saturday jobs at Little Lantern": ["greenhouse", "poppies"],
  "A year ago, a new beginning": ["misty-park"],
};
/** Puts a photo in the journal. The pod keeps only a marker for it, so the demo stays small. */
function attachSample(store: JournalStore, slug: SampleSlug) {
  const { size } = SAMPLE_PHOTOS.find(
    (photo) => photo.slug === slug,
  ) as (typeof SAMPLE_PHOTOS)[number];
  const marker = assetMarker({ path: `/samples/photos/${slug}.jpg`, size });
  return store.attach(new Blob([marker], { type: "image/jpeg" }));
}
const seeding = new WeakMap<typeof globalThis.fetch, Promise<void>>();
export function sampleEntries(now = new Date()): EntryData[] {
  const { ghent, gardenDaysAgo } = storyDates(now.getTime());
  const entries: EntryData[] = [];
  for (let day = 0; day < 65; day++) {
    const created = new Date(now);
    created.setDate(created.getDate() - day);
    created.setHours(18, 30, 0, 0);
    // Opened before half past six, today's entry was written a little while ago instead.
    if (created > now)
      created.setTime(Math.max(created.setHours(0, 0, 0, 0), now.getTime() - 30 * 60_000));
    const date = dayFrom(now.getTime(), -day);
    const away = GHENT[(Date.parse(date) - Date.parse(ghent.start)) / 86_400_000];
    const story = away ?? RECENT[day] ?? OLDER[day === gardenDaysAgo ? GARDEN : day];
    if (!story) continue;
    const [title, text, mood, tag] = story;
    entries.push({
      created,
      modified: created,
      title,
      text,
      mood,
      tags: [tag],
      location: away ? "Ghent" : "Merewick",
      weather: day % 2 ? "Cloudy, 12°C" : "Bright and cool",
    });
  }
  const lastYear = new Date(now);
  lastYear.setFullYear(lastYear.getFullYear() - 1);
  entries.push({
    created: lastYear,
    title: "A year ago, a new beginning",
    text: "The first page of a new notebook. I hoped to find a little time each day to notice what matters.",
    mood: "great",
    tags: ["reflection"],
  });
  return entries;
}
export function ensureSample(
  session: PodSession,
  store: JournalStore,
  now = new Date(),
): Promise<void> {
  if (session.mode !== "demo") return Promise.resolve();
  const existing = seeding.get(session.fetch);
  if (existing) return existing;
  const task = (async () => {
    if ((await store.list()).length) return;
    for (const entry of sampleEntries(now)) {
      const images: string[] = [];
      for (const slug of PICTURES[entry.title as string] ?? [])
        images.push(await attachSample(store, slug));
      await store.save({ ...entry, images });
    }
  })().catch((error: unknown) => {
    seeding.delete(session.fetch);
    throw error;
  });
  seeding.set(session.fetch, task);
  return task;
}
