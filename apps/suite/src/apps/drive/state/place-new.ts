// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** For the apps: puts a document that was started from a Drive folder into that folder. */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { decodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import type { DocumentChoice } from "../../docs/lib/sharing/identity";
import { createSolidDriveClient } from "../lib/client/client";
import { captureSelection } from "../lib/documents/folder-selection";
import { mayAddTo } from "../lib/documents/rules";
import { isAnswer, placeDocument } from "../lib/documents/shortcuts";
import { offerPlacement } from "./placement-offers";

export async function placeNewDocument(
  session: PodSession,
  folderRef: string,
  url: string,
  title?: string,
  draft?: { identity: DocumentChoice; retry(pending: boolean): Promise<void> },
): Promise<"added" | "retry" | "unavailable"> {
  const mayFinish = () => (session.canFinishSave ?? session.active)?.() !== false;
  if (!mayFinish()) return "retry";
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
    const { identity } = draft ?? (await captureSelection(client, url, "docs"));
    if (!mayFinish()) return "retry";
    const made = await placeDocument(client, folder, { url, title });
    // A link and its target have separate access rules. Offering to share the document
    // must never delay or repeat a successful placement.
    // With an outstanding draft, this can be the first confirmation of a
    // successful write whose reply was lost. Its lock and marker make it one offer.
    if (!made.already || draft)
      void offerPlacement(session, folder, [
        {
          url,
          shortcut: made.url,
          name: title || "Untitled document",
          app: "docs",
          ...(identity && { identity }),
        },
      ]);
    return "added";
  } catch (error) {
    if (!mayFinish()) return "retry";
    const pending = valid && !isAnswer(error);
    let spent = false;
    toast.error("Your document is saved. We couldn’t add it to the folder.", {
      action: {
        label: "Try again",
        onClick: () => {
          if (spent) return;
          if (session.active?.() === false && !session.resume?.()) {
            toast.error("Sign in to the same account and add the document from Drive.");
            return;
          }
          // A definite refusal leaves no draft marker to consume. Use this
          // action once. A further failure offers its own retry.
          if (!pending) spent = true;
          // The draft may have been finished in another tab, or its editor closed.
          if (draft)
            return draft.retry(pending).catch(() => {
              if (mayFinish())
                toast.error("Couldn’t check this draft. Open Drive to check the folder.");
            });
          return placeNewDocument(session, folderRef, url, title);
        },
      },
    });
    return pending ? "retry" : "unavailable";
  }
}
