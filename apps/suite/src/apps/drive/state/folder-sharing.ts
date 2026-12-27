// AUTHORED-BY GPT-6.3 Astra
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import { nameOf } from "../lib/files/paths";
import { loadSharing } from "../lib/sharing/adapter";
import { isPrivate } from "../lib/view/sharing-summary";

/** It is the link in Drive that inherits folder access. A document keeps its own access. */
export async function noteFolderSharing(
  session: PodSession,
  folder: string,
  count: number,
  openShare?: () => void,
) {
  const access = await loadSharing(session, folder).catch(() => undefined);
  if (session.active?.() === false) return;
  const label = folder === new URL("drive/", session.storageUrl).href ? "My Drive" : nameOf(folder);
  let title = `Check who can open ${label}`;
  if (access && !access.contentsDiffer) {
    const { state } = access;
    if (isPrivate(state, session.webId)) return;
    const people = state.people.filter((person) => person.webId !== session.webId).length;
    title =
      state.link !== "none" || state.groups?.length
        ? `${label} is shared`
        : `${people} other ${people === 1 ? "person" : "people"} can open ${label}`;
  }
  const explanation =
    count === 1
      ? "Others may see the title. Adding it here doesn't share the document."
      : "Others may see the titles. Adding them here doesn't share the documents.";
  toast(title, {
    description: openShare ? explanation : `${explanation} Use Share to invite people.`,
    duration: 10000,
    ...(openShare ? { action: { label: "Share…", onClick: openShare } } : {}),
  });
}
