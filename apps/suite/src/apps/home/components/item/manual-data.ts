// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, PodScopeError } from "@jeswr/guarded-fetch";
import { isAuxiliaryResource } from "@jeswr/storage-client";
import { NS } from "@jeswr/suite-vocab";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { discoverProfileLinks } from "@/apps/docs/lib/model/type-index";
import { isStrongEtag } from "@/lib/strong-etag";
import type { FieldSpec } from "../../lib/forms/field-types";
import { applyFieldEdits } from "../../lib/forms/subject-edit";
import type { DataType } from "../../lib/model/domains";
import { inStorage, readResource, serializeTurtle, subjectOf } from "../../lib/model/rdf";
import { registrationsFrom } from "../../lib/model/type-index";
import {
  assertFolderNotPublic,
  discardEmptyDocument,
  PublicFolderError,
  preparePrivateDocument,
  publiclyAccessible,
  verifyPrivateDocument,
} from "./private-acl";

export interface ManualSession {
  storageUrl: string;
  webId: string;
  fetch: typeof fetch;
  /** Credential-free transport for a public profile hosted outside storage. */
  publicFetch?: typeof fetch;
}
class WritableNode extends TermWrapper {
  addIri(predicate: string, value: string) {
    SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself).add(
      DataFactory.namedNode(value),
    );
  }
  type(value: string) {
    SetFrom.subjectPredicate(this, `${NS.RDF}type`, NamedNodeAs.string, NamedNodeFrom.string).add(
      value,
    );
  }
}
export function manualUrl(
  storage: string,
  type: DataType,
  title: string,
  id = crypto.randomUUID().slice(0, 8),
): string {
  if (!type.manualForm || !type.container)
    throw new Error("This data type can't be added manually");
  if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid item identifier");
  const slug =
    title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || type.id;
  return assertWithinPodScope(storage, new URL(`${type.container}${slug}-${id}.ttl`, storage).href);
}

/**
 * Re-read and reapply a small graph change on 412, preserving all unrelated statements.
 * A private document that does not exist yet gets a verified owner-only ACL before its
 * content is written (ACL-first, or the empty-document fallback); if that or the
 * post-write check fails, nothing is left behind to link.
 */
async function update(
  session: ManualSession,
  url: string,
  edit: (dataset: Store) => boolean,
  privateDocument = false,
): Promise<void> {
  const target = assertWithinPodScope(session.storageUrl, url);
  for (let attempt = 0; attempt < 3; attempt++) {
    let dataset: Store;
    let etag: string | null = null;
    let missing = false;
    try {
      const read = await readResource(session.fetch, target);
      if (
        (privateDocument &&
          (publiclyAccessible(read.headers) ||
            subjectOf(read.dataset, target).types.includes(`${NS.SOLID}ListedDocument`))) ||
        [...read.dataset].some((quad) => quad.graph.termType !== "DefaultGraph")
      )
        throw new Error("Home can't safely update this file.");
      dataset = new Store([...read.dataset]);
      etag = read.etag;
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      dataset = new Store();
      missing = true;
    }
    if (!edit(dataset)) return;
    if (!missing && !isStrongEtag(etag)) throw new Error("Reload and try saving again");
    const prepared =
      privateDocument && missing ? await preparePrivateDocument(session, target) : undefined;
    // After the empty-document fallback, content replaces exactly that empty document.
    const condition = prepared?.etag
      ? { "if-match": prepared.etag }
      : missing
        ? { "if-none-match": "*" }
        : { "if-match": etag as string };
    const response = await session.fetch(target, {
      method: "PUT",
      redirect: "error",
      headers: { "content-type": "text/turtle", ...condition },
      body: await serializeTurtle(dataset),
    });
    if (response.ok) {
      if (prepared === undefined) return;
      try {
        await verifyPrivateDocument(session, target, prepared.acl);
        return;
      } catch (error) {
        await discardEmptyDocument(session, target, response.headers.get("etag"));
        throw error;
      }
    }
    // A failed first write leaves no empty placeholder behind. On 412 another writer
    // replaced it; the retry then reads and edits their version.
    if (prepared?.etag && response.status !== 412)
      await discardEmptyDocument(session, target, prepared.etag);
    if (response.status !== 412) throw new Error("Couldn't finish saving. Please try again.");
  }
  throw new Error("This item keeps changing. Please try again.");
}

function unsafeSettings(): never {
  throw new Error(
    "Home can't find safe private settings here. Skip registration to keep the item.",
  );
}

export async function registerManualType(
  session: ManualSession,
  classIri: string,
  container: string,
): Promise<void> {
  assertWithinPodScope(session.storageUrl, container);
  const profileUrl = session.webId.split("#")[0] as string;
  const internalProfile = inStorage(profileUrl, session.storageUrl);
  // A WebID hosted elsewhere is public: read it without credentials or redirects so
  // the storage's authenticated transport never reaches another host.
  const profileFetch: typeof fetch = internalProfile
    ? session.fetch
    : (input, init) =>
        (session.publicFetch ?? globalThis.fetch)(input, {
          ...init,
          credentials: "omit",
          redirect: "error",
        });
  const profile = (await readResource(profileFetch, profileUrl)).dataset;
  const checked = (url: string) => {
    if (!inStorage(url, session.storageUrl) || isAuxiliaryResource(url)) unsafeSettings();
    return assertWithinPodScope(session.storageUrl, url).replace(/#.*/, "");
  };
  const visited = new Set([profileUrl]);
  const publicFiles = new Set<string>();
  const readSettings = async (url: string, fetch: typeof globalThis.fetch) => {
    visited.add(url);
    const file = await readResource(fetch, checked(url));
    if (publiclyAccessible(file.headers)) publicFiles.add(url);
    return file;
  };
  const links = await discoverProfileLinks(
    session.webId,
    profile,
    session.fetch,
    session.storageUrl,
    true,
    undefined,
    readSettings,
  ).catch((error) => {
    if (error instanceof PodScopeError) unsafeSettings();
    throw error;
  });
  if (links.preferences.length > 1) unsafeSettings();
  const preferences = links.preferences[0];
  const index = links.privateIndexes[0];
  // Updating an external profile needs its own host's editor, never this storage's transport.
  if (!index && !preferences && !internalProfile)
    throw new Error(
      "Your profile doesn't link any settings in this storage yet. Skip registration to keep the item.",
    );
  const prefsUrl = preferences ?? new URL("settings/prefs.ttl", session.storageUrl).href;
  for (const url of links.publicIndexes) publicFiles.add(url);
  const indexes = new Set(links.privateIndexes);
  // A missing link to an existing preferences file must not create a second index.
  if (!preferences && !index) {
    if (visited.has(prefsUrl) || publicFiles.has(prefsUrl)) unsafeSettings();
    try {
      const file = await readSettings(prefsUrl, session.fetch);
      const owner = subjectOf(file.dataset, session.webId);
      for (const url of owner.iris(`${NS.SOLID}publicTypeIndex`)) publicFiles.add(checked(url));
      for (const url of owner.iris(`${NS.SOLID}privateTypeIndex`)) indexes.add(checked(url));
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
    }
  }
  const indexUrl = checked(
    [...indexes][0] ?? new URL("settings/privateTypeIndex.ttl", session.storageUrl).href,
  );
  if (
    indexes.size > 1 ||
    publicFiles.has(indexUrl) ||
    visited.has(indexUrl) ||
    publicFiles.has(prefsUrl)
  )
    unsafeSettings();
  await update(
    session,
    indexUrl,
    (dataset) => {
      if (
        registrationsFrom(dataset).some(
          (reg) => reg.forClass === classIri && reg.container === container,
        )
      )
        return false;
      const document = new WritableNode(indexUrl, dataset, DataFactory);
      document.type(`${NS.SOLID}TypeIndex`);
      document.type(`${NS.SOLID}UnlistedDocument`);
      const node = new WritableNode(
        `${indexUrl}#manual-${crypto.randomUUID()}`,
        dataset,
        DataFactory,
      );
      node.type(`${NS.SOLID}TypeRegistration`);
      node.addIri(`${NS.SOLID}forClass`, classIri);
      node.addIri(`${NS.SOLID}instanceContainer`, container);
      return true;
    },
    true,
  );
  if (!index) {
    const link = (predicate: string, target: string) => (dataset: Store) => {
      const owner = subjectOf(dataset, session.webId);
      if (owner.iris(`${NS.SOLID}publicTypeIndex`).some((url) => checked(url) === target))
        unsafeSettings();
      const existing = owner.iris(predicate);
      if (existing.some((url) => checked(url) !== target))
        throw new Error("Your settings changed. Try saving again.");
      if (existing.length) return false;
      new WritableNode(session.webId, dataset, DataFactory).addIri(predicate, target);
      return true;
    };
    await update(session, prefsUrl, link(`${NS.SOLID}privateTypeIndex`, indexUrl), true);
    if (!preferences) await update(session, profileUrl, link(`${NS.PIM}preferencesFile`, prefsUrl));
  }
}

export async function createManualItem(
  session: ManualSession,
  type: DataType,
  url: string,
  template: import("@rdfjs/types").DatasetCore,
  fields: readonly FieldSpec[],
  values: Readonly<Record<string, string>>,
) {
  if (!type.manualForm || !type.container)
    throw new Error("This data type can't be added manually");
  const container = new URL(type.container, session.storageUrl).href;
  const target = assertWithinPodScope(container, url);
  // Field values become RDF terms through valueToTerm (escaped IRIs, encoded mailto:).
  const dataset = applyFieldEdits(template, `${target}#it`, fields, values);
  // Manual items are personal: never write one where the public can read it.
  await assertFolderNotPublic(session, container);
  const response = await session.fetch(target, {
    method: "PUT",
    redirect: "error",
    headers: { "content-type": "text/turtle", "if-none-match": "*" },
    body: await serializeTurtle(dataset),
  });
  if (!response.ok) throw new Error("Couldn't save this item. Please try again.");
  // A HEAD that rejects (a dropped connection, or a redirect under redirect: "error") can't
  // confirm access either.
  const created = await session
    .fetch(target, { method: "HEAD", redirect: "error" })
    .catch(() => undefined);
  const checked = created?.ok === true;
  // Fail closed: an item whose access can't be confirmed is removed like a public one.
  if (!created || !checked || publiclyAccessible(created.headers)) {
    const etag = (checked && created.headers.get("etag")) || response.headers.get("etag");
    const removed = await session
      .fetch(target, {
        method: "DELETE",
        redirect: "error",
        ...(etag ? { headers: { "if-match": etag } } : {}),
      })
      .then(
        (deleted) => deleted.ok || deleted.status === 404,
        () => false,
      );
    if (!removed) throw new ExposedItemError(target, checked);
    throw checked
      ? new PublicFolderError()
      : new Error("Couldn't check who can see this item, so it wasn't saved. Please try again.");
  }
  try {
    await registerManualType(
      session,
      type.manualForm,
      new URL(type.container, session.storageUrl).href,
    );
  } catch (error) {
    // A retry reuses this form's resource URL instead of silently making duplicates.
    throw new ManualRegistrationError(target, error);
  }
  return target;
}
/** A new item was found public (or unverifiable) and couldn't be removed again. */
export class ExposedItemError extends Error {
  constructor(
    readonly url: string,
    /** The server said the item is public; otherwise its access couldn't be checked. */
    readonly verifiedPublic: boolean,
  ) {
    super(
      verifiedPublic
        ? "This item may still be visible to anyone; make the folder private."
        : `Couldn't check who can see the new item at ${url}, and it couldn't be removed. Check who can see it, or delete it.`,
    );
  }
}
export class ManualRegistrationError extends Error {
  constructor(
    readonly url: string,
    cause: unknown,
  ) {
    super("Your item was saved. Try again to finish adding it to Home.", { cause });
  }
}
