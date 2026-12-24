// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { DeckRepository, StoredDeck } from "@jeswr/solid-slides";
import type { PodSession } from "@/lib/session/pod-session";

/** Told which of a deleted presentation's pictures others may still open, and how to try again. */
export type StillOpen = (name: string, pictures: number, retry: () => Promise<number>) => void;
/**
 * Moves a presentation to Drive's Trash, where it can be restored or deleted for good. Its
 * pictures stay where they are, so a restored presentation still shows them, but like the
 * presentation only their owner can open them. A restored one is its owner's alone until it is
 * shared again, which shares its pictures too.
 */
export async function trashDeck(
  session: PodSession,
  { url, deck }: StoredDeck,
  uploads: (deck: string) => Promise<readonly string[]>,
  stillOpen: StillOpen,
): Promise<void> {
  // Drive's file operations load only when something is deleted.
  const [{ createSolidDriveClient, DriveError }, { trashItems }] = await Promise.all([
    import("../../../drive/lib/client/client"),
    import("../../../drive/lib/operations/operations"),
  ]);
  const client = createSolidDriveClient({
    storageUrl: session.storageUrl,
    webId: session.webId,
    fetch: createPodScopedFetch(session.storageUrl, { fetch: session.fetch }),
  });
  let item: Awaited<ReturnType<typeof client.stat>>;
  try {
    item = await client.stat(url);
  } catch (error) {
    // Already gone, such as when the page closed just after an earlier attempt.
    if (error instanceof DriveError && error.kind === "not-found") return;
    throw error;
  }
  const { done, failed } = await trashItems(
    client,
    new URL("drive/", session.storageUrl).href,
    [{ ...item, app: "slides", name: deck.name || item.name }],
    { webId: session.webId, now: new Date() },
  );
  if (failed.length || !done.length) throw new Error("The presentation wasn't moved to Trash");
  const { closePictures } = await import("./close-pictures");
  /** How many are left open; one at least when they can't even be listed. */
  const closeAll = async () => {
    try {
      return (await closePictures(session, await uploads(url))).length;
    } catch {
      return 1;
    }
  };
  const left = await closeAll();
  if (left) stillOpen(deck.name || item.name, left, closeAll);
}

/** The repository as the deck list uses it: what it deletes goes to Trash. */
export function deletingToTrash(
  repository: DeckRepository,
  session: PodSession,
  stillOpen: StillOpen,
): DeckRepository {
  return Object.create(repository, {
    remove: {
      value: (item: StoredDeck) =>
        trashDeck(session, item, (deck) => repository.pictures(deck), stillOpen),
    },
  });
}
