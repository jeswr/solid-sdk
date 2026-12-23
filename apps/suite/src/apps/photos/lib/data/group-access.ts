// AUTHORED-BY Claude Opus 5.6
import { removeGrant } from "@jeswr/pod-access/roles";
import type { PodSession } from "@/lib/session/pod-session";
import { groupDirectory } from "../../../../shell/groups/client";

const BATCH = 12;

/** The groups that the album or photo is shared with can view its files too. */
export async function extendGroups(
  session: PodSession,
  root: string,
  target: string,
  files: readonly string[],
  progress: (done: number) => void,
) {
  const directory = await groupDirectory(session);
  for (let at = 0; at < files.length; at += BATCH) {
    const held = await directory.extend(target, files.slice(at, at + BATCH), { within: root });
    if (!held.length) return;
    progress(Math.min(files.length, at + BATCH));
  }
}
/** Ends a removed group's access to files. Returns the files that could not be changed. */
export async function removeGroup(
  session: PodSession,
  group: string,
  files: readonly string[],
  progress: (done: number) => void,
): Promise<string[]> {
  const failed: string[] = [];
  let done = 0;
  for (let at = 0; at < files.length; at += BATCH)
    await Promise.all(
      files.slice(at, at + BATCH).map(async (file) => {
        try {
          const result = await removeGrant(
            [file],
            { type: "group", id: group },
            {
              fetch: session.fetch,
              root: session.storageUrl,
              webId: session.webId,
              model: "wac",
              kind: "resource",
            },
          );
          if (result.failed.length) throw result.failed[0]?.error;
        } catch {
          failed.push(file);
        }
        progress(++done);
      }),
    );
  return failed;
}
