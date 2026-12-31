// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { checkOwnerOnlyAuto } from "@jeswr/pod-access";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createPodClient } from "@jeswr/storage-client";
import { folderReceipt } from "@/apps/drive/lib/client/server-gaps";
import { containerExists } from "@/lib/existing-container";
import { ownerOnlyContainers } from "@/lib/private-container";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { wacView } from "@/lib/wac-view";
import { createFormAccess, type FormAccessControl } from "./access";
import { recogniseOwner } from "./reviews";
import { createFormsStore, type FormsStore } from "./store";

const CONTAINER = '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"';

export interface FormsLibrary {
  store: FormsStore;
  access: FormAccessControl;
}

/** Make sure a folder exists and is the owner's alone. Says whether it was made just now. */
function privateFolders(session: PodSession) {
  const transport = refuseRedirects(session.fetch);
  const privacy = ownerOnlyContainers(session, "Forms");
  return async (path: string): Promise<{ url: string; created: boolean }> => {
    const url = new URL(path, session.storageUrl).href;
    const response = await transport(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*", link: CONTAINER },
      body: "",
    });
    if (!response.ok && !containerExists(response))
      throw new Error("Couldn't prepare the forms folder");
    await privacy.require(url, response.ok);
    return { url, created: response.ok };
  };
}
export type FormReaderSession = Pick<PodSession, "mode" | "storageUrl" | "webId" | "fetch">;

/** Read-only callers need no setup writes, sample data, or access to quiz keys. */
export async function formReader(session: FormReaderSession) {
  const viewed = { ...session, fetch: wacView(session.fetch, session.storageUrl) };
  // Share the session's access and capabilities caches. Only the storage
  // transport needs the optional receipt from a child deletion.
  const parentVersions = new Map<string, string | undefined>();
  const { storage } = await createPodClient({
    storage: session.storageUrl,
    capabilities: await sessionCapabilitiesCache(viewed),
    async fetch(input, init) {
      const response = await viewed.fetch(input, init);
      const url = String(input);
      if (init?.method === "DELETE" && response.ok && parentVersions.has(url))
        parentVersions.set(url, folderReceipt(response.headers, new URL(".", url).href));
      return response;
    },
  });
  recogniseOwner(storage, async (url) => {
    if (session.mode === "demo") return verifyPrivateDemoAccess(session, url, session.webId);
    // Inspect the server's own access rules, including inherited policies.
    const native = await openPodClient(session);
    return (await checkOwnerOnlyAuto({ storage: native.storage, ownerWebId: session.webId, url }))
      .private;
  });
  return { storage, access: createFormAccess(storage, viewed), parentVersions };
}

/** One opening per session: a second screen must not see a folder that is still being set up. */
const opened = new WeakMap<typeof fetch, Promise<FormsLibrary>>();
export function openForms(session: PodSession): Promise<FormsLibrary> {
  let library = opened.get(session.fetch);
  if (!library) {
    library = openLibrary(session);
    opened.set(session.fetch, library);
    library.catch(() => opened.delete(session.fetch));
  }
  return library;
}

/**
 * A signed-in person's forms, kept in `forms/` in their own storage. The folder is made on first
 * use and must be theirs alone: opening one form for answers opens only that form and its own
 * answers folder. Copies of answers they sent to other people go to `forms/responses/`.
 */
async function openLibrary(session: PodSession): Promise<FormsLibrary> {
  const ensure = privateFolders(session);
  const { url: formsFolder, created } = await ensure("forms/");
  const { storage, access, parentVersions } = await formReader(session);
  const store = createFormsStore({
    storage,
    parentVersions,
    formsFolder,
    copiesFolder: async () => (await ensure("forms/responses/")).url,
    keysFolder: async () => (await ensure("forms/marks/")).url,
    reviewsFolder: async () => (await ensure("forms/reviews/")).url,
  });
  if (session.mode === "demo") {
    const { seedForms } = await import("../../demo/sample");
    await seedForms({ storage, store, access, fresh: created });
  }
  return { store, access };
}
