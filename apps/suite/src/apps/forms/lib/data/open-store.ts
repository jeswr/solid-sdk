// AUTHORED-BY Claude Opus 5.6
import { refuseRedirects } from "@jeswr/guarded-fetch";
import * as shaclForms from "@jeswr/shacl-forms";
import { createPodClient } from "@jeswr/storage-client";
import { containerExists } from "@/lib/existing-container";
import { ownerOnlyContainers } from "@/lib/private-container";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import type { PodSession } from "@/lib/session/pod-session";
import { openDemoFormsStore } from "./demo-store";
import { createPodFormsStore } from "./pod-store";
import type { FormsStore } from "./store";

const CONTAINER = '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"';

/**
 * The Forms store for a signed-in person: their own pod's `forms/`, with answers under
 * `forms/responses/`. Both folders are made on first use and must be the owner's alone, so an
 * answer is never written into a folder that somebody else can read.
 */
export async function openFormsStore(session: PodSession): Promise<FormsStore> {
  if (session.mode === "demo") return openDemoFormsStore(session);
  const transport = refuseRedirects(session.fetch);
  const privacy = ownerOnlyContainers(session, "Forms");
  const ensure = async (path: string) => {
    const url = new URL(path, session.storageUrl).href;
    const response = await transport(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*", link: CONTAINER },
      body: "",
    });
    if (!response.ok && !containerExists(response))
      throw new Error("Couldn't prepare the forms folder");
    await privacy.require(url, response.ok);
    return url;
  };
  const formsContainer = await ensure("forms/");
  const responsesContainer = await ensure("forms/responses/");
  const { storage } = await createPodClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    capabilities: await sessionCapabilitiesCache(session),
  });
  return createPodFormsStore({
    storage,
    ownerWebId: session.webId,
    formsContainer,
    responsesContainer,
    runtime: shaclForms,
    readShapes: (shape) => {
      const url = new URL(shape);
      url.hash = "";
      return storage.readRdf(url.href);
    },
    publicFetch: session.publicFetch,
  });
}
