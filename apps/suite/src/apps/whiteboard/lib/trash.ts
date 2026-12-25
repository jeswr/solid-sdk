// AUTHORED-BY Claude Opus 5.6
/**
 * Deleted boards in Drive's Trash. The board's own file moves there, and everything else stays
 * beside the place it left, where nothing lists it: the drawing, its earlier versions and its
 * comments. So a restored board is whole again, and Drive removes them with a board that is
 * deleted forever. Meanwhile only their owner can open them.
 */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { StorageError } from "@jeswr/storage-client";
import type { PodSession } from "@/lib/session/pod-session";
import { wacView } from "@/lib/wac-view";
import { createSolidDriveClient, DriveError } from "../../drive/lib/client/client";
import { trashItems } from "../../drive/lib/operations/operations";
import { closePictures } from "../../slides/lib/data/close-pictures";
import type { Board } from "./drawing-io";
import { BoardRemarks, remarksOf } from "./remarks";
import { canvasOf } from "./sharing";

/**
 * Told when people whom a deleted board was shared with may still open its drawing or comments.
 * `retry` tries again, and answers what the board is now: closed, still open, or back because it
 * was restored meanwhile, when what is shared is meant to be.
 */
export type StillOpen = (retry: () => Promise<"closed" | "open" | "back">) => void;

/** Whether nobody but the owner can open the drawing and the comments of this board now. */
async function closed(session: PodSession, descriptor: string): Promise<boolean> {
  const fetch = wacView(session.fetch, session.storageUrl);
  /** Whether it has rules of its own. Without them it is open to whom the boards folder is. */
  const shared = async (url: string) => {
    const { ok, status } = await fetch(`${url}.acl`, { method: "HEAD", cache: "no-store" });
    if (!ok && status !== 404 && status !== 410)
      throw new Error(`Couldn't look at who can open the board (${status})`);
    return ok;
  };
  const drawing = canvasOf(descriptor);
  const remarks = remarksOf(descriptor);
  const done = await Promise.all([
    shared(drawing).then(async (own) => !own || !(await closePictures(session, [drawing])).length),
    shared(remarks).then(async (own) => {
      if (!own) return true;
      await new BoardRemarks(remarks, fetch).close();
      return !(await shared(remarks));
    }),
  ]).catch(() => [false]);
  return done.every(Boolean);
}
/** Makes what a deleted board left in its place its owner's alone. */
export async function closeBoardParts(
  session: PodSession,
  descriptor: string,
  stillOpen: StillOpen,
): Promise<void> {
  if (await closed(session, descriptor)) return;
  stillOpen(async () => {
    const { ok, status } = await session.fetch(descriptor, { method: "HEAD", cache: "no-store" });
    if (ok) return "back";
    // Any other answer doesn't say that it is still deleted. It may be back, and shared.
    if (status !== 404 && status !== 410)
      throw new Error(`Couldn't look for the board (${status})`);
    return (await closed(session, descriptor)) ? "closed" : "open";
  });
}

/** Drive's word for what went wrong with this file, as the pod would have said it. */
function asStorageError(error: unknown, url: string): unknown {
  for (let cause = error; cause instanceof Error; cause = cause.cause)
    if (cause instanceof DriveError && cause.url === url) {
      if (cause.kind === "not-found") return new StorageError("not-found", { url, method: "HEAD" });
      if (cause.kind === "conflict")
        return new StorageError("precondition-failed", { url, method: "DELETE" });
    }
  return error;
}
/**
 * Moves a board to Trash under its title, unless it or its drawing has changed since `board` was
 * read. `version` is that of the board's own file.
 */
export async function trashBoard(
  session: PodSession,
  board: Pick<Board, "title" | "descriptor" | "blob" | "etag">,
  version: string,
  stillOpen: StillOpen,
): Promise<void> {
  const { descriptor, blob, etag, title } = board;
  const client = createSolidDriveClient({
    storageUrl: session.storageUrl,
    webId: session.webId,
    fetch: createPodScopedFetch(session.storageUrl, { fetch: session.fetch }),
  });
  try {
    const [item, drawing] = await Promise.all([
      client.stat(descriptor),
      client.stat(blob).catch((error: unknown) => {
        // A board without its drawing can be deleted too.
        if (error instanceof DriveError && error.kind === "not-found") return undefined;
        throw error;
      }),
    ]);
    if (item.etag !== version || (drawing && etag && drawing.etag !== etag))
      throw new DriveError("conflict", 412, descriptor);
    const { done, failed } = await trashItems(
      client,
      new URL("drive/", session.storageUrl).href,
      // One row in Trash, with the size of the board and its drawing.
      [{ ...item, name: title, size: (item.size ?? 0) + (drawing?.size ?? 0) }],
      { webId: session.webId, now: new Date() },
    );
    if (failed[0]) throw failed[0].error;
    if (!done.length) throw new Error("The board wasn't moved to Trash");
  } catch (error) {
    const told = asStorageError(error, descriptor);
    // Gone already, such as when the page closed during an earlier attempt. What it left may not
    // have been closed yet.
    if (!(told instanceof StorageError && told.code === "not-found")) throw told;
  }
  await closeBoardParts(session, descriptor, stillOpen);
}
