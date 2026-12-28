// AUTHORED-BY Codex GPT-6
import { vi } from "vitest";
import { createSolidDriveClient } from "@/apps/drive/lib/client/client";
import type { FolderDocument, PersonChange } from "@/apps/drive/lib/documents/document-access";
import { applyToDocuments } from "@/apps/drive/lib/documents/folder-sharing";
import { createFolder } from "@/apps/drive/lib/operations/operations";
import { loadSharing } from "@/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "@/apps/drive/lib/sharing/share-adapter";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import { buildDemoStory } from "@/lib/demo-pod/story";
import type { PodSession } from "@/lib/session/pod-session";

export const webId = "https://person.example/profile/card#me";
export const signal = () => new AbortController().signal;
export const change = (role: PersonChange["role"], narrowOnly = !role): PersonChange => ({
  webId,
  role,
  narrowOnly,
});
export const viewer = change("viewer");
export const removal = change(null);

export async function story() {
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
  const denied = new Set<string>();
  const writes: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? "GET";
    if (method === "PUT") writes.push(url);
    if (denied.has(`${method} ${url}`)) return Promise.resolve(new Response(null, { status: 403 }));
    return pod.fetch(input, init);
  };
  const session: PodSession = {
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    mode: "demo",
    fetch,
    displayName: "Me",
    subscribe: () => () => {},
    reset: vi.fn(),
  };
  const client = createSolidDriveClient(session);
  const folder = await createFolder(client, `${DEMO_ROOT}drive/`, "Team");
  async function grant(role: PersonChange["role"]) {
    const folderAccess = new DriveSharingAdapter(session);
    await folderAccess.load(folder, signal());
    await folderAccess.setPerson(folder, webId, role);
  }
  const run = (change: PersonChange, documents: FolderDocument[]) =>
    applyToDocuments(session, client, folder, { change, documents }, signal());
  const role = async (url: string) =>
    (await loadSharing(session, url)).state.people.find((person) => person.webId === webId)?.role;
  return { client, folder, session, denied, writes, grant, run, role };
}

export const brief = `${DEMO_ROOT}docs/harbour-map-brief.ttl`;
