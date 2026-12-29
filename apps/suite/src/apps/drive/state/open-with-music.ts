// AUTHORED-BY Claude Opus 5.6
"use client";
/** "Open with Music" adds an audio file to the Music library. The file itself stays in Drive. */
import { isOwnStorage } from "../lib/client/ownership";
import { previewKind } from "../lib/view/view";
import { createOpenWithController } from "./open-with";

export const { useOpenWith: useOpenWithMusic } = createOpenWithController({
  name: "Music",
  state(item, { storageUrl, offlineReason }) {
    if (item.kind !== "file" || previewKind(item.contentType, item.name) !== "audio")
      return undefined;
    // Music links only to files in the standard Drive folder.
    if (!isOwnStorage(item.url, new URL("drive/", storageUrl).href)) return undefined;
    return { kind: "convert", ...(offlineReason ? { disabledReason: offlineReason } : {}) };
  },
  // Music checks its own folders before it writes.
  probeWritable: async () => undefined,
  async convert(item, session) {
    const { addDriveAudio } = await import("../../music/lib/data/owned");
    const url = await addDriveAudio(session.fetch, session.storageUrl, item.url, session);
    return { url, href: "/music/tracks" };
  },
});
