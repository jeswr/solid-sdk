// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { DeckRepository, StoredDeck } from "@jeswr/solid-slides";
import type { PodSession } from "@/lib/session/pod-session";

/**
 * Moves a presentation to Drive's Trash, where it can be restored or deleted for good. Its
 * pictures stay where they are, so a restored presentation still shows them.
 */
export async function trashDeck(session: PodSession, { url, deck }: StoredDeck): Promise<void> {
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
}

/** The repository as the deck list uses it: what it deletes goes to Trash. */
export function deletingToTrash(repository: DeckRepository, session: PodSession): DeckRepository {
  return Object.create(repository, {
    remove: { value: (item: StoredDeck) => trashDeck(session, item) },
  });
}
