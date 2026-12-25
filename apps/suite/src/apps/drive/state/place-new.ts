// AUTHORED-BY Claude Opus 5.6
/** For the apps: puts a document that was started from a Drive folder into that folder. */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { decodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { createSolidDriveClient } from "../lib/client/client";
import { mayAddTo } from "../lib/documents/rules";
import { isAnswer, placeDocument } from "../lib/documents/shortcuts";

export async function placeNewDocument(
  session: PodSession,
  folderRef: string,
  url: string,
): Promise<"added" | "retry" | "unavailable"> {
  let valid = false;
  try {
    const folder = decodeRef(folderRef);
    const { storageUrl, webId } = session;
    const driveRoot = new URL("drive/", storageUrl).href;
    // The address of a page can be written by anyone.
    if (
      !folder.endsWith("/") ||
      !mayAddTo(folder, { storageUrl, driveRoot }) ||
      // Drive's own working folders, such as Trash.
      new URL(folder).pathname.split("/").some((part) => decodeURIComponent(part).startsWith("."))
    )
      throw new TypeError("Not a folder of this Drive");
    valid = true;
    const client = createSolidDriveClient({
      storageUrl,
      webId,
      fetch: createPodScopedFetch(storageUrl, { fetch: session.fetch }),
    });
    await placeDocument(client, folder, { url });
    return "added";
  } catch (error) {
    toast.error("Your document is saved, but couldn't be added to the folder you started it in.");
    return valid && !isAnswer(error) ? "retry" : "unavailable";
  }
}
