// AUTHORED-BY Claude Opus 5.6
import { type EntryData, MOODS, openJournal } from "@jeswr/solid-journal";
import type { Sample } from "@jeswr/suite-insights";
import type { PodSession } from "@/lib/session/pod-session";

/** A journal that was never started has no folder, which the privacy check reports as unverifiable. */
async function neverStarted(session: PodSession): Promise<boolean> {
  const folder = new URL("journal/", session.storageUrl);
  return (await session.fetch(folder, { method: "HEAD" })).status === 404;
}

/** One to five for each entry with a mood. The words in an entry never leave this function. */
export async function readMoods(session: PodSession): Promise<Sample[]> {
  const journal = await openJournal(session.fetch, session.storageUrl, session.webId, {
    solidFixture: session.mode === "demo",
  });
  let entries: EntryData[];
  try {
    // An entry the Journal itself would hide, because others can read it, is left out here too.
    entries = await journal.list({ onPrivacySkip: () => undefined });
  } catch (error) {
    if (await neverStarted(session)) return [];
    throw error;
  }
  return entries.flatMap((entry) =>
    entry.mood ? [{ at: entry.created, value: MOODS.indexOf(entry.mood) + 1 }] : [],
  );
}
