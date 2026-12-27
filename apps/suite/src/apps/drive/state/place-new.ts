// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** For the apps: puts a document that was started from a Drive folder into that folder. */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { decodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { createSolidDriveClient } from "../lib/client/client";
import { mayAddTo } from "../lib/documents/rules";
import { placeDocument } from "../lib/documents/shortcuts";
import { offerPlacement } from "./placement-offers";

export async function placeNewDocument(
  session: PodSession,
  folderRef: string,
  url: string,
  title?: string,
): Promise<void> {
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
    const client = createSolidDriveClient({
      storageUrl,
      webId,
      fetch: createPodScopedFetch(storageUrl, { fetch: session.fetch }),
    });
    const made = await placeDocument(client, folder, { url, title });
    if (!made.already)
      await offerPlacement(session, folder, [
        {
          url,
          shortcut: made.url,
          name: title || "Untitled document",
          app: "docs",
        },
      ]);
  } catch {
    toast.error("Your document is saved, but couldn't be added to the folder you started it in.", {
      action: {
        label: "Try again",
        onClick: () => {
          if (session.active?.() === false && !session.resume?.()) {
            toast.error("Sign in to the same account and add the document from Drive.");
            return;
          }
          void placeNewDocument(session, folderRef, url, title);
        },
      },
    });
  }
}
