// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createBookmarkRepository } from "@jeswr/solid-bookmark/pod";
import { createDeckRepository } from "@jeswr/solid-slides";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { ensureSample as bookmarksSample } from "@/apps/bookmarks/demo/sample";
import { ensureSample as journalSample } from "@/apps/journal/demo/sample";
import { openJournalData } from "@/apps/journal/lib/data/store";
import { ensureSample as moneySample } from "@/apps/money/demo/sample";
import { ensureSample as photosSample } from "@/apps/photos/demo/sample";
import { sampleWeek } from "@/apps/places/demo/sample";
import { openPlaces } from "@/apps/places/lib/data";
import { seedSlides } from "@/apps/slides/demo/sample";
import { openTrips } from "@/apps/trips/lib/data/open";
import { ensureWalletSample } from "@/apps/wallet/demo/sample";
import type { DemoPodSession } from "@/lib/session/types";

/**
 * The apps in the story that already fill their own demo storage on first use, run here
 * against the pod being built instead, so that other items can link to theirs. The apps keep
 * their own call for demos saved before the story existed; it finds this data and does nothing.
 * Apps outside the story still fill their storage when they are first opened.
 */
export async function seedSamples(session: DemoPodSession, now: Date): Promise<void> {
  const { storage } = await createPodClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    capabilities: createMemoryCache(),
  });
  const known = new Map<string, string>();
  const bookmarks = createBookmarkRepository({
    storage,
    fetch: session.fetch,
    profile: session.webId,
    collectionStorage: {
      getItem: (key: string) => known.get(key) ?? null,
      setItem: (key: string, value: string) => void known.set(key, value),
    },
    verifyOwnerOnly: (url: string) => verifyPrivateDemoAccess(session, url, session.webId),
  });
  await bookmarksSample(session, bookmarks, now);

  const journal = await openJournalData(session);
  await journal.initialize();
  await journalSample(session, journal, now);

  await moneySample(session, now);
  await photosSample(session);

  // The app repeats a missed Type Index entry whenever it opens, so there is nobody to warn here.
  const places = await openPlaces(session, () => undefined);
  await places.initialize();
  await places.importTimeline(sampleWeek(now.getTime()));

  // A reader may already be asking about this address and waiting for us.
  // Open the sample decks on the builder's own storage, just like bookmarks.
  const slides = createDeckRepository(storage, { profile: session.webId });
  await slides.initialise();
  await seedSlides(session, slides);

  await openTrips(session, now);
  // Its insurance ends on the day of the flight, so it must share the story's date.
  await ensureWalletSample(session, now);
}
