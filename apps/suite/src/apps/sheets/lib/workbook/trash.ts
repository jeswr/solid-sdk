// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { createSolidDriveClient } from "../../../drive/lib/client/client";
import {
  type BatchResult,
  restoreItems,
  trashItems,
} from "../../../drive/lib/operations/operations";
import type { TrashedWorkbook } from "../contract";

const whole = ({ done, failed, warnings = [] }: BatchResult<unknown>) =>
  done.length > 0 && !failed.length && !warnings.length;

/** Move a workbook's folder to Drive's Trash, where it can be restored or deleted for good. */
export async function trashWorkbook(
  options: { podRoot: string; webId: string; fetch: typeof fetch },
  container: string,
  title: string,
): Promise<TrashedWorkbook> {
  const client = createSolidDriveClient({
    storageUrl: options.podRoot,
    webId: options.webId,
    fetch: createPodScopedFetch(options.podRoot, { fetch: options.fetch }),
  });
  const drive = new URL("drive/", options.podRoot).href;
  // Trash shows the workbook under its title, and restores it to its own folder.
  const item = { ...(await client.stat(container)), workbook: true as const, name: title };
  const moved = await trashItems(client, drive, [item], { webId: options.webId, now: new Date() });
  return {
    whole: whole(moved),
    async restore() {
      const restored = await restoreItems(client, drive, moved.done);
      return whole(restored) ? restored.done[0]?.url : undefined;
    },
  };
}
