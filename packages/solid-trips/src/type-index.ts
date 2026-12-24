// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { checkOwnerOnly } from "@jeswr/pod-access";
import { createTypeIndex } from "@jeswr/pod-type-index";
import type { StorageClient } from "@jeswr/storage-client";
import { NamedNodeAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";

/** A user-explainable reason the private Type Index cannot take a registration. */
export class TypeIndexSetupError extends Error {
  constructor(
    message: string,
    /** The account has no private Type Index yet, as when it is new: nothing is wrong. */
    readonly missing = false,
  ) {
    super(message);
    this.name = "TypeIndexSetupError";
  }
}
const PRIVATE = "http://www.w3.org/ns/solid/terms#privateTypeIndex";
const PREFS = "http://www.w3.org/ns/pim/space#preferencesFile";
/** Exact identity-document read exception; all data and mutations stay pod-scoped. */
export function tripsTypeIndex(
  storage: StorageClient,
  fetch: typeof globalThis.fetch,
  owner: string,
  demo: boolean,
  acpDialect?: "css" | "ess",
) {
  const profile = new URL(owner);
  if (!/^https?:$/.test(profile.protocol) || profile.username || profile.password)
    throw new TypeError("Invalid WebID");
  profile.hash = "";
  const profileUrl = profile.href;
  const readProfile = async (signal = AbortSignal.timeout(30000)) => {
    const result = await fetchRdf(profileUrl, {
      fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
      signal,
      maxBytes: 512 * 1024,
      maxQuads: 10000,
    });
    return { ...result, contentType: result.contentType ?? "text/turtle" };
  };
  // Registration follows the check of the private index at once and starts by reading the same
  // profile: hand it that copy, once. A retry after a conflict reads the profile again.
  let checked: ReturnType<typeof readProfile> | undefined;
  const takeProfile = (signal?: AbortSignal) => {
    const profile = checked ?? readProfile(signal);
    checked = undefined;
    return profile;
  };
  const verify = async (url: string) => {
    const scoped = assertWithinPodScope(storage.root, url);
    if (
      !demo &&
      !(
        await checkOwnerOnly({
          storage,
          url: scoped,
          ownerWebId: owner,
          ...(acpDialect && { acpDialect }),
        })
      ).private
    )
      throw new TypeIndexSetupError(
        "Your private Type Index must already be owner-only. Trips has not changed its access.",
      );
  };
  // pod-type-index currently scopes the WebID as though it were a storage document.
  // Supply just this exact identity read; do not broaden any data/write operation.
  const indexStorage: StorageClient = {
    ...storage,
    isWithinStorage: (url) => url === owner || url === profileUrl || storage.isWithinStorage(url),
    readRdf: (url, options) =>
      url === profileUrl ? takeProfile(options?.signal) : storage.readRdf(url, options),
    head: async (url, options) => {
      if (url !== profileUrl) return storage.head(url, options);
      const { contentType, etag } = await (checked ?? readProfile(options?.signal));
      // Only pod observations can supply auxiliary-resource or access metadata.
      return {
        url: profileUrl,
        status: 200,
        etag,
        contentType,
        lastModified: null,
        body: null,
        bytes: async () => new Uint8Array(),
        text: async () => "",
        blob: async () => new Blob([], { type: contentType }),
        links: new Map(),
        parent: null,
        metadataUrl: null,
        kind: "resource",
        allow: null,
      };
    },
    writeRdf: async (url, dataset, options) => {
      await verify(url);
      return storage.writeRdf(url, dataset, options);
    },
    // Registration only edits an existing private index. Bootstrap belongs to the
    // account setup flow; this must never create shared settings or rewrite the profile.
    create: async () => {
      throw new TypeIndexSetupError("Set up a private Type Index before registering Trips", true);
    },
  };
  const index = createTypeIndex({
    storage: indexStorage,
    features: storage.features,
    profile: owner,
    fetch,
  });
  async function verifyPrivateIndex() {
    checked = undefined;
    if (storage.protocol !== "solid") return;
    const reading = readProfile();
    const profileData = await reading;
    const agent = new TermWrapper(owner, profileData.dataset, DataFactory);
    const indexes = new Set<string>();
    const direct = OptionalFrom.subjectPredicate(agent, PRIVATE, NamedNodeAs.string);
    if (direct) indexes.add(assertWithinPodScope(storage.root, direct));
    const prefs = OptionalFrom.subjectPredicate(agent, PREFS, NamedNodeAs.string);
    if (prefs) {
      const url = assertWithinPodScope(storage.root, prefs);
      await verify(url);
      const data = await storage.readRdf(url);
      const linked = OptionalFrom.subjectPredicate(
        new TermWrapper(owner, data.dataset, DataFactory),
        PRIVATE,
        NamedNodeAs.string,
      );
      if (linked) indexes.add(assertWithinPodScope(storage.root, linked));
    }
    if (!indexes.size)
      throw new TypeIndexSetupError("Set up a private Type Index before registering Trips", true);
    for (const url of indexes) await verify(url);
    checked = reading;
  }
  return { index, verifyPrivateIndex };
}
