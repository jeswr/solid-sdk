// AUTHORED-BY GPT-6.3 Astra
import { appFolder } from "@/lib/app-folder";
import { PrivateContainerError } from "@/lib/private-container-error";
import type { PodSession } from "@/lib/session/pod-session";

/** A new copy may contain form answers, an earlier version or somebody else's
 * shared cells. Confirm the destination afresh before the first write. */
export async function checkCopyDestination(session: PodSession) {
  if (session.mode === "demo") return;
  const folder = appFolder(session, "sheets");
  const { readAudience } = await import("@/lib/folder-access");
  if ((await folder.prepare()) || (await readAudience(session, folder.url)).state !== "private")
    throw new PrivateContainerError("Sheets");
}
