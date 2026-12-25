// AUTHORED-BY Claude Opus 5.6
/** For the apps: puts a document that was started from a Drive folder into that folder. */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { decodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { createSolidDriveClient } from "../lib/client/client";
import { mayAddTo } from "../lib/documents/rules";
import { isAnswer, placeDocument } from "../lib/documents/shortcuts";
import { loadSharing } from "../lib/sharing/adapter";
import { isPrivate } from "../lib/view/sharing-summary";

export async function placeNewDocument(
  session: PodSession,
  folderRef: string,
  url: string,
): Promise<"added" | "retry" | "unavailable"> {
  if (session.active?.() === false) return "retry";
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
    const { already } = await placeDocument(client, folder, { url });
    // A link and its target have separate access rules. Reading them is optional
    // and must never delay or repeat a successful placement.
    if (!already && session.active?.() !== false)
      void loadSharing(session, folder)
        .then(({ state, contentsDiffer }) => {
          if (session.active?.() === false) return;
          if (contentsDiffer)
            toast.success("Added to the folder", {
              description:
                "The folder and its contents are shared differently. Check Share to see who can open this document.",
              duration: 8000,
            });
          else if (!isPrivate(state, webId))
            toast.success("Added to a shared folder", {
              description:
                "People can see the link in the folder. Use Share to give them access to the document.",
              duration: 8000,
            });
        })
        .catch(() => {
          if (session.active?.() !== false)
            toast.success("Added to the folder", {
              description: "Adding a link leaves the document’s sharing settings unchanged.",
            });
        });
    return "added";
  } catch (error) {
    if (session.active?.() === false) return "retry";
    toast.error("Your document is saved, but couldn't be added to the folder you started it in.");
    return valid && !isAnswer(error) ? "retry" : "unavailable";
  }
}
