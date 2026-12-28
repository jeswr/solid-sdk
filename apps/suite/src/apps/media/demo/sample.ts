// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { MediaEntry, MediaRepository } from "@jeswr/solid-media-log";
import { addDays, dayFrom, storyDates } from "@/lib/demo-pod/story/facts";
import { listItemOf } from "../lib/lists";

/** How the demo's own items are marked, so that they are added once and never shown as a source. */
export const SAMPLE_SOURCE = "Demo";

/**
 * Alice's shelves: fictional works and makers, dated from the day the demo is opened, that agree
 * with the rest of her story. The book club at Alex's argued about The Clockwork Orchard a week
 * ago and reads Letters from the Moon next; she has a guide to Lisbon on the go; and Bob is
 * halfway through Night Ferry with her.
 */
export function sampleMedia(now = new Date()): MediaEntry[] {
  const today = dayFrom(now.getTime());
  const ago = (days: number) => addDays(today, -days);
  const noon = (days: number) => `${ago(days)}T12:00:00.000Z`;
  const { ghent } = storyDates(now.getTime());
  const entries: MediaEntry[] = [
    // In the middle of
    {
      title: "Letters from the Moon",
      kind: "book",
      creator: "Imogen Ashby",
      year: 2023,
      status: "in-progress",
      started: ago(5),
      progress: 96,
      progressTotal: 288,
      review: "For the next book club at Alex's.",
    },
    {
      title: "Lisbon on Foot",
      kind: "book",
      creator: "Duarte Salgueiro",
      year: 2025,
      status: "in-progress",
      started: ago(12),
      progress: 48,
      progressTotal: 176,
      review: "Maya wants the tile museum. Bob wants custard tarts. Mark both.",
    },
    {
      title: "Signal Station",
      kind: "tv",
      creator: "North Window Studio",
      year: 2026,
      status: "in-progress",
      started: ago(9),
      season: 2,
      progress: 4,
      progressTotal: 8,
    },
    {
      title: "Night Ferry",
      kind: "game",
      creator: "Copper Kite",
      year: 2025,
      status: "in-progress",
      started: ago(16),
      rating: 4.5,
      review:
        "Playing the two-player story with Bob on Thursdays. He will not stop ringing the bell.",
    },
    // Next
    {
      title: "After the Rain",
      kind: "film",
      creator: "Mira Ash",
      year: 2026,
      status: "want",
      added: noon(2),
    },
    {
      title: "The Short Way to the Sea",
      kind: "book",
      creator: "Aster Reed",
      year: 2024,
      status: "want",
      added: noon(4),
      progressTotal: 164,
      review: "Something short for the plane.",
    },
    {
      title: "Rua das Flores",
      kind: "film",
      creator: "Inês Tavares",
      year: 2022,
      status: "want",
      added: noon(6),
    },
    {
      title: "The Greenhouse Year",
      kind: "tv",
      creator: "Potting Shed Films",
      year: 2025,
      status: "want",
      added: noon(10),
      review: "Dana says to start with the second episode.",
    },
    {
      title: "Mosslight Valley",
      kind: "game",
      creator: "Pebble Lantern",
      year: 2026,
      status: "want",
      added: noon(21),
    },
    // Finished lately
    {
      title: "The Clockwork Orchard",
      kind: "book",
      creator: "Ada Fenwick",
      year: 2021,
      status: "finished",
      started: ago(31),
      finished: ago(8),
      rating: 4.5,
      review:
        "Read for the book club. We argued about the ending for an hour and nobody changed their mind.",
    },
    {
      title: "The Last Lighthouse",
      kind: "film",
      creator: "Rowan Vale",
      year: 2025,
      status: "finished",
      finished: ago(3),
      rating: 5,
      review: "Quiet and beautiful. I would have watched another hour of just the boats.",
    },
    {
      title: "Canal Street",
      kind: "film",
      creator: "Lotte Maes",
      year: 2019,
      status: "finished",
      finished: addDays(ghent.end, 3),
      rating: 4,
      review: "Watched with Carol the week we came home from Ghent. She pointed at every bridge.",
    },
    {
      title: "Birds of the Harbour Wall",
      kind: "book",
      creator: "Tobias Wren",
      year: 2018,
      status: "finished",
      started: ago(52),
      finished: ago(38),
      rating: 3.5,
      review: "A field guide. For work, honestly.",
    },
    {
      title: "Small Hours",
      kind: "tv",
      creator: "Fern & Daughter",
      year: 2024,
      status: "finished",
      started: ago(74),
      finished: ago(46),
      rating: 4,
    },
    // Earlier
    {
      title: "Paper Moons",
      kind: "film",
      creator: "Ellis Fen",
      year: 2012,
      status: "finished",
      finished: ago(63),
      rating: 4.5,
      repeatCount: 1,
      review: "Better the second time.",
    },
    {
      title: "Tessellate",
      kind: "game",
      creator: "Fold & Sons",
      year: 2023,
      status: "finished",
      finished: ago(88),
      rating: 4,
    },
    {
      title: "A Map of Small Things",
      kind: "book",
      creator: "Finley Moss",
      year: 2024,
      status: "finished",
      started: ago(120),
      finished: ago(101),
      rating: 5,
      review: "The kind of book you want to lend to everyone. Lent to Maya.",
    },
    {
      title: "Bright Side of the Hill",
      kind: "film",
      creator: "Jo Merrow",
      year: 2023,
      status: "finished",
      finished: ago(126),
      rating: 3,
    },
    {
      title: "The Salt Road",
      kind: "book",
      creator: "Nadia Quist",
      year: 2020,
      status: "finished",
      finished: ago(149),
      rating: 4,
    },
    {
      title: "Harbour Days",
      kind: "tv",
      creator: "Slipway Television",
      year: 2021,
      status: "finished",
      finished: ago(171),
      rating: 3.5,
    },
    {
      title: "Room for One More",
      kind: "film",
      creator: "Pia Lund",
      year: 2024,
      status: "finished",
      finished: ago(204),
      rating: 2.5,
      review: "One more was too many.",
    },
    {
      title: "How to Grow a Town",
      kind: "book",
      creator: "Marcus Eddy",
      year: 2022,
      status: "finished",
      finished: ago(236),
      rating: 4.5,
      review: "Gave a copy to Dana for the garden.",
    },
    {
      title: "The Tin Comet",
      kind: "game",
      creator: "Loose Rivet",
      year: 2022,
      status: "finished",
      finished: ago(270),
      rating: 3.5,
    },
    {
      title: "Winter Kitchen",
      kind: "book",
      creator: "Greta Holm",
      year: 2017,
      status: "finished",
      finished: ago(318),
      rating: 4,
    },
    {
      title: "Ten Miles North",
      kind: "film",
      creator: "Callum Brae",
      year: 2016,
      status: "finished",
      finished: ago(377),
      rating: 4,
    },
    // Not for her
    {
      title: "Beyond the Blue Gate",
      kind: "book",
      creator: "Sage Harker",
      year: 2022,
      status: "abandoned",
      started: ago(210),
      progress: 68,
      review: "Life is short and this is not.",
    },
  ];
  return entries.map((entry) => ({
    ...entry,
    ...(entry.added === undefined && (entry.started ?? entry.finished)
      ? { added: `${entry.started ?? entry.finished}T12:00:00.000Z` }
      : {}),
    ...(entry.progress === undefined && entry.progressTotal === undefined
      ? {}
      : { progressUnit: entry.kind === "book" ? "page" : "episode" }),
    source: SAMPLE_SOURCE,
  }));
}
/** What Alice and Bob mean to watch together, one of which they have seen. */
async function sampleList(repository: MediaRepository) {
  const { records } = await repository.load();
  const items = [
    { title: "After the Rain", note: "Bob has wanted to see this since the trailer." },
    { title: "The Last Lighthouse" },
    { title: "Rua das Flores", note: "Before Lisbon." },
  ];
  await repository.createList((url) => ({
    title: "To watch with Bob",
    description: "One each on Sundays.",
    purpose: "collection",
    items: items.flatMap(({ title, note }) => {
      const record = records.find(({ data }) => data.title === title);
      return record ? [{ ...listItemOf(url, record), note }] : [];
    }),
  }));
}
/** Accounts whose samples are being written: every repository of the account waits for the same. */
const seeds = new Map<string, Promise<void>>();
/** Accounts whose samples were begun here and not finished, so a retry finishes them. */
const begun = new Set<string>();
export function ensureMediaSample(
  repository: MediaRepository,
  mode: string,
  now: Date,
  account: string,
): Promise<void> {
  if (mode !== "demo") return Promise.resolve();
  const previous = seeds.get(account);
  if (previous) return previous;
  const task = (async () => {
    const existing = await repository.load();
    const known = new Set(
      existing.records
        .filter(({ data }) => data.source === SAMPLE_SOURCE)
        .map(({ data }) => data.title),
    );
    // Samples from an earlier visit stay as they were left: a deleted one is not brought back.
    if (known.size && !begun.has(account)) return;
    begun.add(account);
    const written = await Promise.allSettled(
      sampleMedia(now)
        .filter((entry) => !known.has(entry.title))
        .map((entry) => repository.save(entry)),
    );
    const failed = written.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
    await sampleList(repository);
    begun.delete(account);
  })().finally(() => {
    seeds.delete(account);
  });
  seeds.set(account, task);
  return task;
}
