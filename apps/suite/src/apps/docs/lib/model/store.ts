// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6 — fresh companion reservations
// CRUD and LDP listing ported from apps/pod-docs/src/store.ts.
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { containedResources } from "@jeswr/ldp-container";
import {
  type BuildDocumentInput,
  buildDocument,
  DocumentDoc,
  type PodDocument,
  parseDocument,
} from "@jeswr/solid-docs/document";
import {
  DOCS_SLUG,
  docContainerUrls,
  documentUpdateLocation,
  isDirectChild,
  LEGACY_DOCS_SLUG,
  toSlug,
} from "@jeswr/solid-docs/layout";
import { DOCUMENT_CLASS, NS, PREFIXES } from "@jeswr/solid-docs/vocab";
import { wacAllowOf, withWriteAccess } from "@jeswr/storage-client";
import { termsEqual } from "@jeswr/suite-vocab";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { applyUpdate, Doc } from "yjs";
import { listedSize } from "../../../../lib/listed-size.js";
import {
  OutOfScopeError,
  ResourceReadError,
  ResourceWriteError,
  TitleConflictError,
} from "./errors.js";
import { DocumentReplacedError, sameIncarnation } from "./incarnation.js";
import {
  DOCUMENT_BUDGET,
  nameFromUrl,
  REVALIDATE_HEADERS,
  readRdf,
  serializeTurtle,
  writeRdf,
} from "./rdf-io.js";
import { discoverRegistrations, ensureTypeRegistrations } from "./type-index.js";
import { DocumentUpdateStore } from "./update-store.js";

export interface StoredDocument {
  readOnly?: true;
  url: string;
  etag: string | null;
  data: PodDocument;
}
export interface DocumentEntry {
  url: string;
  /** A title and address can both be reused between listing and choosing Delete. */
  instanceId?: string | undefined;
  /** For older documents without an instance id, only this exact version may move. */
  etag?: string | null;
  name: string;
  title: string;
  isContainer: false;
  legacy: boolean;
  readOnly: boolean;
  modified: string | undefined;
  /** The date and size its folder gave when the title was read: while they stay, so does the title. */
  stamp?: string | undefined;
}
export interface Snapshot {
  body: string;
  /** Captured with the body so remote format changes cannot reinterpret it. */
  format: string;
  wordCount?: number | undefined;
}
/** Retain this object across retries; preparation runs before the document is published. */
export interface CreatePreparation {
  reservation?: { url: string; instanceId: string };
  prepare: (assets: string) => Promise<Snapshot>;
}
export interface SaveOptions {
  /** Regenerate body and format together from the live editor after each conflict. */
  regenerate: () => Snapshot | Promise<Snapshot>;
  /** Injectable clock/backoff seam; default uses real timers. */
  wait?: ((milliseconds: number) => Promise<void>) | undefined;
}
type MetadataInput = Partial<Omit<BuildDocumentInput, keyof Snapshot>> & {
  body?: never;
  format?: never;
  wordCount?: never;
};
/** Callbacks must use one captured editor state so its log, body and format agree. */
export interface CopyState {
  /** Resume the same private reservation after an interrupted copy. */
  reservation?: StoredDocument | undefined;
  onReserved?: ((copy: StoredDocument) => Promise<void>) | undefined;
  /** Recovery merges stable local updates with an existing copy's current log. */
  mergeExisting?: boolean;
  /** Only referenced assets, not every file left in the source container. */
  assets: readonly string[];
  /** Recovery may resolve an asset from the source incarnation's trash pair. */
  readAsset?: ((url: string) => Promise<Response> | undefined) | undefined;
  /** Empty mapping targets mean a missing image must become a visible placeholder. */
  allowMissingAssets?: boolean;
  snapshot: (assetUrls: ReadonlyMap<string, string>) => Snapshot | Promise<Snapshot>;
  /** Persist a clone of the captured state with the same remapped asset references. */
  persistFullState: (
    updates: string,
    fetchImpl: typeof fetch,
    assetUrls: ReadonlyMap<string, string>,
    instanceId: string | undefined,
  ) => Promise<void>;
}

/** Documents read at once for the list: browsers open about this many connections to a server. */
const LIST_READS = 6;
/** A file changed again within this time may keep its date, so its title is read once more. */
const SETTLED = 10_000;

/** All I/O uses the supplied account fetch; no auth globals or editor imports. */
export class DocsStore {
  readonly container: string;
  readonly legacyContainer: string;
  /** The open document as last read or written, to ask only whether it has changed since. */
  private known: { document: StoredDocument; allow: boolean } | undefined;
  constructor(
    private readonly podRoot: string,
    private readonly webId: string,
    private readonly fetchImpl: typeof fetch,
    private readonly opened: () => string | undefined = () => undefined,
  ) {
    // Account requests, including copy adapters and profile reads, must never
    // follow a server-selected destination with the caller's credentials.
    const own = refuseRedirects(fetchImpl);
    // A server that doesn't say so is asked whether the reader may change someone else's document.
    const theirs = withWriteAccess(own);
    this.fetchImpl = (input, init) =>
      (String(input) === this.opened() && !String(input).startsWith(podRoot) ? theirs : own)(
        input,
        init,
      );
    this.container = new URL(DOCS_SLUG, podRoot).href;
    this.legacyContainer = new URL(LEGACY_DOCS_SLUG, podRoot).href;
  }

  docContainerUrls(slug: string) {
    return docContainerUrls(slug, this.container);
  }

  /**
   * The user's own document folders, plus the one document they opened from another pod: its
   * owner's access rules decide what they may do there. Never a second address in this pod.
   */
  private assertScope(url: string, write = false): void {
    if (url === this.opened() && !url.startsWith(this.podRoot)) {
      docContainerUrls(url); // throws unless this names a document
      return;
    }
    if (
      !isDirectChild(url, this.container) &&
      (write || !isDirectChild(url, this.legacyContainer))
    ) {
      throw new OutOfScopeError(url, this.container);
    }
  }

  /**
   * Read a document. One that was read or saved here before is sent again only if it changed:
   * each save asks several times, and a long document took most of a second to read each time.
   */
  async read(url: string): Promise<StoredDocument | undefined> {
    this.assertScope(url);
    const known = this.known?.document.url === url ? this.known : undefined;
    const etag = known?.document.etag;
    if (!known || !etag) return this.remember(await this.load(url));
    let unchanged: Response | undefined;
    const asking: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("if-none-match", etag);
      const response = await this.fetchImpl(input, { ...init, headers });
      if (response.status === 304) unchanged = response;
      return response;
    };
    try {
      return this.remember(await this.load(url, asking));
    } catch (error) {
      if (!unchanged) throw error;
      const allow = wacAllowOf(unchanged.headers);
      // The same words, but perhaps no longer the same rights to them.
      if (!allow && known.allow) return this.remember(await this.load(url));
      const { data } = known.document;
      return { url, etag, data, ...(allow?.write === false && { readOnly: true }) };
    }
  }

  private async load(url: string, fetchImpl = this.fetchImpl) {
    const { dataset, etag, response } = await readRdf(url, fetchImpl, DOCUMENT_BUDGET);
    const data = parseDocument(url, dataset);
    const allow = wacAllowOf(response.headers);
    if (data === undefined) return undefined;
    const document: StoredDocument = {
      url,
      etag,
      data,
      ...(allow?.write === false && { readOnly: true }),
    };
    return { document, allow: !!allow };
  }

  private remember(read: { document: StoredDocument; allow: boolean } | undefined) {
    this.known = read;
    return read?.document;
  }

  /** Claim only the version that was opened, preserving all existing RDF and history. */
  async claimIdentity(
    stored: StoredDocument,
    instanceId?: string,
    options: { requireHistory?: boolean; recover?: boolean } = {},
  ): Promise<StoredDocument> {
    this.assertScope(stored.url, true);
    if (stored.data.instanceId) return stored;
    const joinClaim = (remote: StoredDocument | undefined) => {
      if (
        !remote?.data.instanceId ||
        JSON.stringify({ ...remote.data, instanceId: undefined }) !==
          JSON.stringify({ ...stored.data, instanceId: undefined })
      )
        throw new DocumentReplacedError();
      return remote;
    };
    const { dataset, etag } = await readRdf(stored.url, this.fetchImpl, DOCUMENT_BUDGET);
    if (etag !== stored.etag) {
      const data = parseDocument(stored.url, dataset);
      return joinClaim(data ? { url: stored.url, etag, data } : undefined);
    }
    // Discover in isolation: a legacy log may already own an identity. All
    // writers (including list renames) must join it before modifying RDF.
    const container = documentUpdateLocation(stored);
    const probe = new Doc();
    try {
      try {
        const updates = await new DocumentUpdateStore(
          container,
          this.fetchImpl,
          async () => {},
          !options.requireHistory,
        ).loadUpdates();
        for (const { update } of updates) applyUpdate(probe, update);
        const recorded = probe.getMap("document").get("instanceId");
        if (typeof recorded === "string") instanceId = recorded;
      } catch (error) {
        if (!options.recover) throw error;
      }
    } finally {
      probe.destroy();
    }
    instanceId ??= crypto.randomUUID();
    new DocumentDoc(`${stored.url}#it`, dataset, DataFactory).instanceId = instanceId;
    try {
      const written = await writeRdf(stored.url, dataset, {
        etag,
        readBack: true,
        fetchImpl: this.fetchImpl,
      });
      return { ...stored, etag: written.etag, data: { ...stored.data, instanceId } };
    } catch (error) {
      if (!(error instanceof ResourceWriteError && error.status === 412)) throw error;
      // Concurrent first opens may join the winner only when identity was the
      // sole change. Otherwise a fresh open must inspect the new incarnation.
      return joinClaim(await this.read(stored.url));
    }
  }

  /**
   * Default location plus registered legacy location; legacy rows are read-only. A document's
   * title is inside it, with its whole text, so one that has not changed since it was `listed`
   * is not read again.
   */
  async list(listed: readonly DocumentEntry[] = []): Promise<DocumentEntry[]> {
    const before = new Map(listed.map((entry) => [entry.url, entry]));
    const { dataset: profile } = await readRdf(this.webId, this.fetchImpl);
    const registrations = await discoverRegistrations(
      this.webId,
      profile,
      this.fetchImpl,
      this.podRoot,
    );
    const containers = [this.container];
    if (
      registrations.some(
        (r) => termsEqual(r.forClass, DOCUMENT_CLASS) && r.container === this.legacyContainer,
      )
    ) {
      containers.push(this.legacyContainer);
    }
    const out: DocumentEntry[] = [];
    for (const url of containers) {
      let listing: ReturnType<typeof containedResources>;
      let now: number;
      try {
        const { dataset, response } = await readRdf(url, this.fetchImpl);
        now = Date.parse(response.headers.get("date") ?? "") || Date.now();
        listing = containedResources(dataset, url);
      } catch (e) {
        // Only a missing container proves absence. An inaccessible canonical
        // or registered legacy container must fail the whole listing.
        if (e instanceof RdfFetchError && e.status === 404) continue;
        throw e;
      }
      const legacy = url === this.legacyContainer;
      const waiting = listing.filter(
        (resource) => isDirectChild(resource.id, url) && !resource.isContainer,
      );
      const read = async () => {
        for (let resource = waiting.pop(); resource; resource = waiting.pop()) {
          const { id, name, modified } = resource;
          const stamp =
            modified && now - modified.getTime() > SETTLED
              ? `${modified.toISOString()} ${listedSize(resource) ?? ""}`
              : undefined;
          const same = before.get(id);
          if (stamp && same?.stamp === stamp && (same.instanceId || same.etag !== undefined)) {
            out.push(same);
            continue;
          }
          try {
            const { document } = (await this.load(id)) ?? {};
            if (document)
              out.push({
                url: id,
                name,
                title: document.data.title,
                instanceId: document.data.instanceId,
                etag: document.etag,
                isContainer: false,
                // The document's own date: its file gets a new one when it comes back from Trash.
                modified: document.data.modified ?? modified?.toISOString(),
                legacy,
                readOnly: legacy,
                stamp,
              });
          } catch {
            // A single vanished, forbidden or malformed child must not hide the other rows.
          }
        }
      };
      await Promise.all(Array.from({ length: LIST_READS }, read));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  private async createContainer(url: string): Promise<void> {
    const dataset = new Store();
    const container = new Container(url, dataset, DataFactory);
    container.type.add(`${NS.LDP}BasicContainer`);
    try {
      await writeRdf(url, dataset, { createOnly: true, fetchImpl: this.fetchImpl });
    } catch (error) {
      // Community Solid Server answers 409, not 412, for a container that is already there. A 409
      // that names another conflict must surface: the caller would try new names for ever.
      if (
        error instanceof ResourceWriteError &&
        error.status === 409 &&
        (await this.fetchImpl(url, { method: "HEAD" })).ok
      )
        throw new ResourceWriteError(url, 412, { cause: error });
      throw error;
    }
  }

  /** Allocate the readable slug, using -2, -3, … on create-only collisions. */
  async create(
    input: Omit<BuildDocumentInput, "priorRevisions">,
    slugHint?: string,
    preparation?: CreatePreparation,
  ): Promise<StoredDocument> {
    const slug = toSlug(slugHint ?? input.title) || crypto.randomUUID().slice(0, 8);
    return this.createAtSlug(input, slug, preparation);
  }

  private async createAtSlug(
    input: Omit<BuildDocumentInput, "priorRevisions">,
    slug: string,
    preparation?: CreatePreparation,
  ): Promise<StoredDocument> {
    await this.ensureRegistered();
    for (let suffix = 1; ; suffix++) {
      const url =
        preparation?.reservation?.url ??
        `${this.container}${slug}${suffix === 1 ? "" : `-${suffix}`}.ttl`;
      this.assertScope(url, true);
      const layout = docContainerUrls(url);
      const instanceId =
        preparation?.reservation?.instanceId ?? input.instanceId ?? crypto.randomUUID();
      try {
        // Reserve a fresh companion tree before publishing its links in the document.
        // A collision anywhere belongs to another document, even if its .ttl is gone.
        if (!preparation?.reservation) {
          for (const child of [
            layout.container,
            layout.updateLog,
            layout.assets,
            layout.comments,
          ]) {
            await this.createContainer(child);
          }
          if (preparation) preparation.reservation = { url, instanceId };
        }
        const snapshot = await preparation?.prepare(layout.assets);
        const dataset = buildDocument(url, {
          ...input,
          ...snapshot,
          ...layout,
          instanceId,
          creator: input.creator ?? this.webId,
        });
        const { etag } = await writeRdf(url, dataset, {
          createOnly: true,
          readBack: true,
          fetchImpl: this.fetchImpl,
          prefixes: PREFIXES,
        });
        return { url, etag, data: parseDocument(url, dataset) as PodDocument };
      } catch (error) {
        if (error instanceof ResourceWriteError && error.status === 412) {
          if (input.instanceId || preparation?.reservation) {
            let existing: StoredDocument | undefined;
            try {
              existing = await this.read(url);
            } catch (readError) {
              if (!(readError instanceof RdfFetchError && readError.status === 404))
                throw readError;
            }
            // A draft may have published its snapshot before losing the first
            // acknowledgement. Reuse only its persisted allocation identity.
            if (existing?.data.instanceId === instanceId) return existing;
          }
          if (preparation) delete preparation.reservation;
          continue;
        }
        throw error;
      }
    }
  }

  /** Conditional snapshot save, preserving remote history and unchanged metadata on 412. */
  async save(
    stored: StoredDocument,
    input: MetadataInput,
    options?: Omit<SaveOptions, "regenerate">,
  ): Promise<StoredDocument>;
  async save(
    stored: StoredDocument,
    input: Partial<BuildDocumentInput>,
    options: SaveOptions,
  ): Promise<StoredDocument>;
  async save(
    stored: StoredDocument,
    input: Partial<BuildDocumentInput>,
    options: Partial<SaveOptions> = {},
  ): Promise<StoredDocument> {
    this.assertScope(stored.url, true);
    stored = await this.claimIdentity(stored, input.instanceId);
    let current = stored;
    let snapshot: Snapshot = {
      body: input.body ?? stored.data.body,
      format: input.format ?? stored.data.format,
      wordCount: input.wordCount ?? stored.data.wordCount,
    };
    const localTitle = input.title ?? stored.data.title;
    const titleChanged = localTitle !== stored.data.title;
    const wait =
      options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    for (let attempt = 0; ; attempt++) {
      // A 412 retry may have read a new document at the same readable slug.
      if (
        current !== stored &&
        (!sameIncarnation(stored, current) || current.data.updateLog !== stored.data.updateLog)
      )
        throw new DocumentReplacedError();
      if (
        titleChanged &&
        current.data.title !== stored.data.title &&
        current.data.title !== localTitle
      ) {
        throw new TitleConflictError(stored.url, localTitle, current.data.title);
      }
      const dataset = buildDocument(stored.url, {
        ...current.data,
        ...input,
        ...snapshot,
        instanceId: current.data.instanceId,
        title: titleChanged ? localTitle : current.data.title,
        priorRevisions: current.data.revisions,
        editor: this.webId,
      });
      try {
        const { etag } = await writeRdf(stored.url, dataset, {
          etag: current.etag,
          fetchImpl: this.fetchImpl,
          prefixes: PREFIXES,
        });
        const data = parseDocument(stored.url, dataset) as PodDocument;
        // Whether the server names rights is known only once it has answered a read.
        const allow = this.known?.document.url === stored.url && this.known.allow;
        return this.remember({
          document: { url: stored.url, etag, data },
          allow,
        }) as StoredDocument;
      } catch (error) {
        if (!(error instanceof ResourceWriteError && error.status === 412) || attempt >= 3)
          throw error;
        await wait(2_000 * 2 ** attempt);
        const remote = await this.read(stored.url);
        if (!remote) throw new ResourceReadError(stored.url, 422);
        current = remote;
        // Metadata has no local body intent. Rebase its coupled snapshot fields
        // on every remote version rather than replaying the initially read body.
        snapshot = options.regenerate
          ? await options.regenerate()
          : {
              body: remote.data.body,
              format: remote.data.format,
              wordCount: remote.data.wordCount,
            };
      }
    }
  }

  /** Copy a live snapshot and its referenced assets; editor persistence is an injected seam. */
  async makeCopy(source: StoredDocument, state: CopyState): Promise<StoredDocument> {
    this.assertScope(source.url);
    const sourceAssets = source.data.assets ?? docContainerUrls(source.url).assets;
    const sourceLayout = docContainerUrls(source.url);
    if (sourceAssets !== sourceLayout.assets)
      throw new OutOfScopeError(sourceAssets, sourceLayout.assets);
    for (const asset of state.assets) {
      if (!isDirectChild(asset, sourceAssets)) throw new OutOfScopeError(asset, sourceAssets);
    }
    // Create reserves the name before dependent resources are copied. Failures propagate;
    // no success is returned until the new log, assets and final snapshot are durable.
    let copy = state.reservation;
    if (copy) {
      this.assertScope(copy.url, true);
      const current = await this.read(copy.url);
      if (
        !current ||
        !sameIncarnation(copy, current) ||
        current.data.wasDerivedFrom !== `${source.url}#it`
      )
        throw new ResourceReadError(copy.url, 422);
      // Recovery snapshots come from the merged current log, so use its latest
      // validator and metadata. Other copies retain the original reservation
      // and can settle a lost acknowledgement only with identical final bytes.
      if (state.mergeExisting) copy = current;
    } else
      copy = await this.createAtSlug(
        {
          title: `Copy of ${source.data.title}`.slice(0, 200),
          body: "",
          format: source.data.format,
          wasDerivedFrom: `${source.url}#it`,
        },
        `${toSlug(nameFromUrl(source.url).slice(0, -4)) || "document"}-copy`,
      );
    await state.onReserved?.(copy);
    const target = docContainerUrls(copy.url);
    const mapping = new Map<string, string>();
    for (const asset of new Set(state.assets)) {
      const destination = `${target.assets}${new URL(asset).pathname.split("/").at(-1)}`;
      const response = await (state.readAsset?.(asset) ?? this.fetchImpl(asset));
      if (!response.ok) {
        if (state.allowMissingAssets && [404, 410].includes(response.status)) {
          mapping.set(asset, "");
          continue;
        }
        throw new ResourceReadError(asset, response.status);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const written = await this.fetchImpl(destination, {
        method: "PUT",
        headers: {
          "content-type": response.headers.get("content-type") ?? "application/octet-stream",
          "if-none-match": "*",
        },
        body: bytes,
      });
      if (!written.ok) {
        // A retry may find an asset copied before the interruption. Reuse only
        // the same bytes; an unrelated occupant must never be overwritten.
        if (!state.reservation || written.status !== 412)
          throw new ResourceWriteError(destination, written.status);
        const existing = await this.fetchImpl(destination);
        if (!existing.ok) throw new ResourceReadError(destination, existing.status);
        const prior = new Uint8Array(await existing.arrayBuffer());
        if (prior.length !== bytes.length || prior.some((byte, index) => byte !== bytes[index]))
          throw new ResourceWriteError(destination, 412);
      }
      mapping.set(asset, destination);
    }
    await state.persistFullState(target.updateLog, this.fetchImpl, mapping, copy.data.instanceId);
    const snapshot = await state.snapshot(mapping);
    // Fresh copy history captures the copied content, never the reservation's empty body.
    const dataset = buildDocument(copy.url, {
      ...copy.data,
      ...snapshot,
      priorRevisions: [],
      now: new Date(copy.data.modified as string),
    });
    let etag: string | null;
    try {
      ({ etag } = await writeRdf(copy.url, dataset, {
        etag: copy.etag,
        fetchImpl: this.fetchImpl,
        prefixes: PREFIXES,
      }));
    } catch (error) {
      if (!(error instanceof ResourceWriteError && error.status === 412)) throw error;
      // An earlier final PUT may have committed and lost its acknowledgement.
      // Only our byte-identical intended snapshot settles that old reservation.
      const current = await this.fetchImpl(copy.url, { headers: REVALIDATE_HEADERS });
      if (!current.ok) throw new ResourceReadError(copy.url, current.status);
      if ((await current.text()) !== (await serializeTurtle(dataset, PREFIXES))) throw error;
      etag = current.headers.get("etag");
    }
    return { url: copy.url, etag, data: parseDocument(copy.url, dataset) as PodDocument };
  }

  async ensureRegistered(): Promise<void> {
    await ensureTypeRegistrations({
      webId: this.webId,
      podRoot: this.podRoot,
      registrations: [{ forClass: DOCUMENT_CLASS, container: this.container }],
      fetchImpl: this.fetchImpl,
    });
  }
}

export function createDocsStore(options: {
  podRoot: string;
  webId: string;
  fetchImpl: typeof fetch;
  /** The document the user opened by its address, which may belong to somebody else's pod. */
  opened?: () => string | undefined;
}): DocsStore {
  return new DocsStore(options.podRoot, options.webId, options.fetchImpl, options.opened);
}
export { DOCS_SLUG, docContainerUrls, nameFromUrl, toSlug };
