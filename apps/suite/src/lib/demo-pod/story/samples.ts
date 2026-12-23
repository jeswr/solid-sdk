// AUTHORED-BY Claude Opus 5.6
import type { DemoPodSession } from "@/lib/session/types";

/**
 * The apps in the story that already fill their own demo storage on first use, run here
 * against the pod being built instead, so that other items can link to theirs. The apps keep
 * their own call for demos saved before the story existed; it finds this data and does nothing.
 * Apps outside the story still fill their storage when they are first opened.
 */
const SAMPLES: Record<string, (session: DemoPodSession, now: Date) => Promise<unknown>> = {
  bookmarks: async (session, now) => {
    const [
      { createBookmarkRepository },
      { createPodClient },
      { createMemoryCache },
      sample,
      access,
    ] = await Promise.all([
      import("@jeswr/solid-bookmark/pod"),
      import("@jeswr/storage-client"),
      import("@jeswr/storage-capabilities/cache"),
      import("@/apps/bookmarks/demo/sample"),
      import("@jeswr/pod-access/roles"),
    ]);
    const { storage } = await createPodClient({
      fetch: session.fetch,
      storage: session.storageUrl,
      capabilities: createMemoryCache(),
    });
    const known = new Map<string, string>();
    const repository = createBookmarkRepository({
      storage,
      fetch: session.fetch,
      profile: session.webId,
      collectionStorage: {
        getItem: (key: string) => known.get(key) ?? null,
        setItem: (key: string, value: string) => void known.set(key, value),
      },
      verifyOwnerOnly: (url: string) => access.verifyPrivateDemoAccess(session, url, session.webId),
    });
    await sample.ensureSample(session, repository, now);
  },
  journal: async (session, now) => {
    const [{ openJournalData }, { ensureSample }] = await Promise.all([
      import("@/apps/journal/lib/data/store"),
      import("@/apps/journal/demo/sample"),
    ]);
    const store = await openJournalData(session);
    await store.initialize();
    await ensureSample(session, store, now);
  },
  money: async (session, now) =>
    (await import("@/apps/money/demo/sample")).ensureSample(session, now),
  photos: async (session) => (await import("@/apps/photos/demo/sample")).ensureSample(session),
  places: async (session, now) => {
    const [{ openPlaces }, { sampleWeek }] = await Promise.all([
      import("@/apps/places/lib/data"),
      import("@/apps/places/demo/sample"),
    ]);
    const repository = await openPlaces(session);
    await repository.initialize();
    await repository.importTimeline(sampleWeek(now.getTime()));
  },
  slides: async (session) => {
    const [{ connectSlides }, { seedSlides }] = await Promise.all([
      import("@/apps/slides/lib/data/connect"),
      import("@/apps/slides/demo/sample"),
    ]);
    const repository = await connectSlides(session);
    await repository.initialise();
    await seedSlides(session, repository);
  },
  trips: async (session) => (await import("@/apps/trips/lib/data/open")).openTrips(session),
};
export default SAMPLES;
