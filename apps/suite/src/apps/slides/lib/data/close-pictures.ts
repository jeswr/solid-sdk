// AUTHORED-BY Claude Opus 5.6
import type { PodSession } from "@/lib/session/pod-session";
import type { SharePerson, SharingAdapter } from "../../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../../shell/share/verified-wac-adapter";

async function close(files: SharingAdapter, picture: string, owner: string): Promise<boolean> {
  const load = () => files.load(picture, new AbortController().signal);
  const state = await load();
  const isOther = ({ webId, role }: SharePerson) => role !== "owner" && webId !== owner;
  for (const { webId } of state.people.filter(isOther))
    await files.setPerson(picture, webId, null, { narrowOnly: true });
  if (state.general.mode !== "restricted")
    await files.setGeneral(picture, { mode: "restricted" }, { narrowOnly: true });
  const now = await load();
  return now.general.mode === "restricted" && !now.groups?.length && !now.people.some(isOther);
}
/**
 * Leaves these pictures to their owner alone, as the presentation they belong to is while it is in
 * Trash. Answers those that others may still be able to open.
 */
export async function closePictures(
  session: PodSession,
  pictures: readonly string[],
  files: SharingAdapter = new VerifiedWacSharingAdapter(session),
): Promise<string[]> {
  const open: string[] = [];
  for (const picture of pictures)
    if (!(await close(files, picture, session.webId).catch(() => false))) open.push(picture);
  return open;
}
