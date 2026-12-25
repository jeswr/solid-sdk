// AUTHORED-BY Codex GPT-6.1-Sol
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { readContainerMembers } from "@jeswr/ldp-container";
import { createPodFetch } from "@jeswr/pod-export";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { NS } from "@jeswr/suite-vocab";

import { exportFolders } from "./export-job";

/** Root choices remain available even when the complete inventory exceeds its safety limits. */
export async function exportRootFolders(
  fetch: typeof globalThis.fetch,
  root: string,
  signal: AbortSignal,
) {
  const transport = createPodFetch({ root, fetch, signal });
  const members = await readContainerMembers(transport, root, { scope: root, signal });
  return exportFolders({
    root,
    estimatedBytes: 0,
    unknownSizes: 0,
    resources: (members ?? []).map((member) => ({
      url: member.url,
      kind: member.container ? "container" : "binary",
      contentType: "",
    })),
  });
}

const appClasses = [
  ["Docs", `${NS.POD_DOCS}Document`],
  ["Tasks", `${NS.TASK}Task`],
  ["Tasks", "http://www.w3.org/2005/01/wf/flow#Task"],
  ["Contacts", `${NS.VCARD}AddressBook`],
  ["Calendar", `${NS.SCHEMA}Event`],
  ["Calendar", `${NS.SCHEDULING}Calendar`],
  ["Calendar", `${NS.SCHEDULING}CalendarEvent`],
  ["Notes", `${NS.SCHEMA}TextDigitalDocument`],
  ["Photos", `${NS.SCHEMA}ImageObject`],
  ["Photos", `${NS.SCHEMA}Photograph`],
  ["Photos", `${NS.SCHEMA}ImageGallery`],
  ["Sheets", `${NS.SCHEMA}SpreadsheetDigitalDocument`],
  ["Mail", `${NS.SCHEMA}EmailMessage`],
  ["Money", `${NS.FINANCE}FinancialAccount`],
  ["Health", `${NS.HEALTH}HealthRecord`],
  ["Chat", `${NS.POD_CHAT}ChatRoom`],
  ["Music", `${NS.SCHEMA}MusicRecording`],
  ["Agent", `${NS.AGENT}AgentWorkspace`],
] as const;

/** Each app once, with every place its things are kept. A missing index never prevents an export. */
export async function exportApps(
  fetch: typeof globalThis.fetch,
  root: string,
  webId: string,
  signal: AbortSignal,
) {
  const scoped = createPodFetch({ root, fetch, signal });
  const { storage, features } = await createPodClient({
    fetch: scoped,
    storage: root,
    signal,
    capabilities: createMemoryCache(),
  });
  const index = createTypeIndex({ storage, features, profile: webId, fetch: scoped });
  const found = await index.findAll(appClasses.map(([, iri]) => iri));
  signal.throwIfAborted();
  const names = new Set<string>(appClasses.map(([name]) => name));
  const apps = new Map<string, Set<string>>();
  for (const [name, iri] of appClasses)
    for (const raw of found.get(iri) ?? []) {
      try {
        const url = new URL(assertWithinPodScope(root, raw));
        url.hash = "";
        if (url.search) continue;
        // Several apps can list the same kind of thing: a folder called notes/ is Notes', not Docs'.
        const folder = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
        const own = `${folder.charAt(0).toUpperCase()}${folder.slice(1)}`;
        const app = names.has(own) ? own : name;
        apps.set(app, (apps.get(app) ?? new Set()).add(url.href));
      } catch {
        /* Not a place in this storage. */
      }
    }
  return [...apps]
    .map(([label, urls]) => ({ label, urls: [...urls] }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
