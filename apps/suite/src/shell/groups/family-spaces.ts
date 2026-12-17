// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol

import { checkPresetAccess } from "@jeswr/pod-access";
import { ensurePrivateContainerAccess, verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createPodClient } from "@jeswr/storage-client";
import { type FamilySpace, ownerOnlyAccess } from "@jeswr/suite-groups";
import { createCalendar, eventContainer } from "@/apps/calendar/state/repository";
import { createAlbum } from "@/apps/photos/lib/data/albums";
import { photoStorage } from "@/apps/photos/lib/model";
import { TaskStore } from "@/apps/tasks/lib/model/store";
import type { GroupsSession } from "./client";

export function familySpaces(
  session: GroupsSession,
  chosen: string[],
  role: "viewer" | "editor",
): FamilySpace[] {
  const client = () => createPodClient({ fetch: session.fetch, storage: session.storageUrl });
  const { mode } = session;
  // Demo sessions use the demo pod's check, as the Calendar and Tasks apps do; every other
  // session (or a session without a mode) reads the effective policy.
  const privateAccess = async (url: string, owner: string) =>
    mode === "demo"
      ? verifyPrivateDemoAccess({ ...session, mode }, url, owner)
      : owner === session.webId &&
        ownerOnlyAccess({ ...session, storage: (await client()).storage }, url);
  return chosen.map(
    (key): FamilySpace => ({
      key,
      role,
      create: async () => {
        if (key === "calendar") {
          // A fresh calendar: never adopt (and so grant) an existing private calendar/family/.
          const url = await createCalendar(session, "Family", "blue", { exclusive: true });
          return [url, eventContainer(url)];
        }
        if (key === "photos") {
          // Album membership is a reference: Photos extends the album's group access to each
          // photo's document, original and thumbnail as photos are added (album-groups.ts).
          const album = await createAlbum(
            photoStorage(session.fetch, session.storageUrl, {
              // The album is written only into a Photos folder shown to be the owner's alone;
              // its group access is granted on the album document afterwards. A Photos folder
              // this write has just created is set up owner-only first, as Photos' own writes do
              // (destinationGuard); an existing one is only verified, never rewritten.
              verifyDestination: async (container, options) =>
                options?.created === true
                  ? (
                      await ensurePrivateContainerAccess({ ...session, mode: "solid" }, container, {
                        created: true,
                        storage: (await client()).storage,
                      })
                    ).private
                  : privateAccess(container, session.webId),
              // The album document does not exist yet: an access document already set up for it
              // (which would govern it once written) must be absent or owner-only, as Photos'
              // own presetGuard checks (review L7). The demo pod has none of its own.
              verifyNewDocument: async (url) =>
                mode === "demo" ||
                checkPresetAccess({
                  storage: (await client()).storage,
                  url,
                  ownerWebId: session.webId,
                  acpDialect: "css",
                }),
            }),
            "Family",
            new Date().toISOString(),
          );
          return [album.url];
        }
        const store = new TaskStore({
          storage: session.storageUrl,
          webId: session.webId,
          fetch: session.fetch,
          ensurePrivateTasksAccess: privateAccess,
          ensurePrivateIndexAccess: privateAccess,
        });
        const project = await store.createProject("Family");
        return [project.url, project.tracker.stateStore as string];
      },
    }),
  );
}
