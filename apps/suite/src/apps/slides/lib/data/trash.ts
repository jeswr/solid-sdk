// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import {
  type DeckRepository,
  DeckVersionError,
  isStrongEtag,
  type StoredDeck,
} from "@jeswr/solid-slides";
import type { PodSession } from "@/lib/session/pod-session";
import { UNTITLED } from "../templates";

/** What others may still be able to open of a deleted presentation. */
export interface LeftOpen {
  pictures: number;
  comments: boolean;
}
/** Told what of a deleted presentation others may still open, and how to try again. */
export type StillOpen = (
  name: string,
  left: LeftOpen,
  /** Answers "back" when the presentation was restored meanwhile: what is shared now is meant. */
  retry: () => Promise<LeftOpen | "back" | undefined>,
) => void;
/** Makes the pictures and comments of a deleted presentation its owner's alone. */
export async function closeDeckParts(
  session: PodSession,
  url: string,
  name: string,
  uploads: (deck: string) => Promise<readonly string[]>,
  stillOpen: StillOpen,
): Promise<void> {
  const [{ closePictures }, { CommentAccess }] = await Promise.all([
    import("./close-pictures"),
    import("./comment-access"),
  ]);
  const closeAll = async (): Promise<LeftOpen | undefined> => {
    const [pictures, comments] = await Promise.all([
      // One at least when they can't even be listed.
      uploads(url)
        .then((listed) => closePictures(session, listed))
        .then(
          (open) => open.length,
          () => 1,
        ),
      new CommentAccess(session, url).write(new Map()).then(
        () => false,
        () => true,
      ),
    ]);
    return pictures || comments ? { pictures, comments } : undefined;
  };
  const left = await closeAll();
  if (!left) return;
  stillOpen(name, left, async () => {
    const { ok, status } = await session.fetch(url, { method: "HEAD", cache: "no-store" });
    if (ok) return "back";
    // Any other answer doesn't say that it is still deleted. It may be back, and shared.
    if (status !== 404 && status !== 410)
      throw new Error(`Couldn't look for the presentation (${status})`);
    return closeAll();
  });
}
/**
 * Moves a presentation to Drive's Trash, where it can be restored or deleted for good. Its
 * pictures and comments stay where they are, so a restored presentation still has them, but like
 * the presentation only their owner can open them. A restored one is its owner's alone until it is
 * shared again, which shares its pictures too.
 */
export async function trashDeck(
  session: PodSession,
  { url, deck, etag }: StoredDeck,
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
  const closeRest = (name: string) => closeDeckParts(session, url, name, uploads, stillOpen);
  let item: Awaited<ReturnType<typeof client.stat>>;
  try {
    item = await client.stat(url);
  } catch (error) {
    // Already gone, such as when the page closed just after an earlier attempt.
    // What belongs to it may not have been closed yet.
    if (error instanceof DriveError && error.kind === "not-found")
      return closeRest(deck.name || UNTITLED);
    throw error;
  }
  // The six seconds for Undo can include somebody else's save. Drive checks this
  // version again during the move, so it must be the one the person chose.
  if (!isStrongEtag(item.etag) || (item.etag !== etag && `W/${item.etag}` !== etag))
    throw new DeckVersionError();
  const { done, failed } = await trashItems(
    client,
    new URL("drive/", session.storageUrl).href,
    [{ ...item, app: "slides", name: deck.name || item.name }],
    { webId: session.webId, now: new Date() },
  );
  if (!done.length) throw failed[0]?.error ?? new Error("The presentation wasn't moved to Trash");
  await closeRest(deck.name || item.name);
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
