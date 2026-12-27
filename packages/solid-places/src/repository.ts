// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  ACP,
  type AcpDialect,
  checkOwnerOnly,
  createOwnerOnlySweep,
  detectAccessControl,
  type OwnerOnlySweep,
} from "@jeswr/pod-access";
import { readAccessModes, setGrants } from "@jeswr/pod-access/roles";
import { createTypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  isAuxiliaryResource,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import type { Store } from "n3";
import placesModel from "./generated/model.js";
import {
  entities,
  type JourneyData,
  missingLists,
  PLACE_CLASS,
  type PlaceData,
  type PlacesSnapshot,
  type RecordValue,
  serializeRecord,
  type VisitData,
} from "./model.js";
import type { TimelineImport } from "./timeline.js";

const MAX_RESOURCES = 100_000;
const MAX_RESOURCE_BYTES = 128 * 1024;
const MAX_RESOURCE_QUADS = 2000;
function boundedRecord(body: string): string {
  if (new TextEncoder().encode(body).byteLength > MAX_RESOURCE_BYTES)
    throw new RangeError("Places record exceeds 128 KiB");
  return body;
}
/** Canonical keys stay out of URLs; Web Crypto gives stable SHA-256 file names. */
export async function importId(key: string): Promise<string> {
  if (key.length > 4096) throw new RangeError("Import identifier is too long");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
type RecordKind = "Place" | "Visit" | "Journey";
type AnyRecord = PlaceData | VisitData | JourneyData;
interface RecordData {
  Place: PlaceData;
  Visit: VisitData;
  Journey: JourneyData;
}
type Patch<T, K extends keyof T> = { [Key in K]?: T[Key] | undefined };
/** What a person can change about a place. `undefined` clears an optional field. */
export type PlacePatch = Patch<
  PlaceData,
  "name" | "category" | "notes" | "saved" | "lists" | "address" | "latitude" | "longitude"
>;
export type VisitPatch = Patch<VisitData, "startTime" | "endTime" | "notes" | "confidence">;
/** What was deleted, with the document as it was, so that `restore` can put it back. */
export type DeletedRecord = {
  [K in RecordKind]: { kind: K; url: string; data: RecordData[K]; body: string };
}[RecordKind];
/** Read back after `restore`, under the address it has now. */
export type RestoredRecord = {
  [K in RecordKind]: { kind: K; record: RecordValue<RecordData[K]> };
}[RecordKind];
const DERIVED_NAME = /^[0-9a-f]{64}\.ttl$/;
const time = (value: Date) => value.getTime();
/** A retry must account for everything typed. Matching a name and coordinates is not enough. */
function sameAddition(held: PlaceData, offered: PlaceData): boolean {
  const { lists = [], created, modified: _modified, ...values } = held;
  const { lists: wanted = [], created: at, modified: _at, ...input } = offered;
  return (
    created?.getTime() === at?.getTime() &&
    (Object.keys({ ...values, ...input }) as (keyof typeof input)[]).every(
      (key) => values[key] === input[key],
    ) &&
    lists.length === wanted.length &&
    wanted.every((name) => lists.includes(name))
  );
}
const SOLID = "http://www.w3.org/ns/solid/terms#";
const PREFERENCES = "http://www.w3.org/ns/pim/space#preferencesFile";
/** Whether a stored record is the same imported item as `next`: by the key its import kept, which
 * outlasts another name or position, and without one on both sides by the fields that key is built
 * from. Used only for records a server stored under a name of its own choosing. */
export function sameImportedRecord(kind: RecordKind, stored: AnyRecord, next: AnyRecord): boolean {
  if (kind === "Place") {
    const [a, b] = [stored as PlaceData, next as PlaceData];
    if (a.importKey && b.importKey) return a.importKey === b.importKey;
    if (a.externalId || b.externalId) return a.externalId === b.externalId;
    return (
      a.latitude.toFixed(5) === b.latitude.toFixed(5) &&
      a.longitude.toFixed(5) === b.longitude.toFixed(5) &&
      a.name.toLowerCase() === b.name.toLowerCase()
    );
  }
  if (kind === "Visit") {
    const [a, b] = [stored as VisitData, next as VisitData];
    return (
      a.place === b.place &&
      time(a.startTime) === time(b.startTime) &&
      time(a.endTime) === time(b.endTime)
    );
  }
  const [a, b] = [stored as JourneyData, next as JourneyData];
  return (
    time(a.startTime) === time(b.startTime) &&
    time(a.endTime) === time(b.endTime) &&
    a.activityType === b.activityType &&
    a.startLatitude === b.startLatitude &&
    a.startLongitude === b.startLongitude &&
    a.endLatitude === b.endLatitude &&
    a.endLongitude === b.endLongitude
  );
}
type Head = Awaited<ReturnType<StorageClient["head"]>>;
type Read = Awaited<ReturnType<StorageClient["read"]>>;
interface ReadProof {
  value: Read;
  chunks: Uint8Array<ArrayBuffer>[];
}
/**
 * Re-expose a read over `body`. As in the storage-client contract, `bytes()/text()/blob()`
 * buffer that same stream once and return copies; never the original, locked response.
 */
function withBody(value: Read, body: ReadableStream<Uint8Array>): Read {
  let buffered: Promise<Uint8Array<ArrayBuffer>> | undefined;
  const bytes = async () => {
    buffered ??= new Response(body).arrayBuffer().then((data) => new Uint8Array(data));
    return (await buffered).slice();
  };
  return {
    ...value,
    body,
    bytes,
    text: async () => new TextDecoder().decode(await bytes()),
    blob: async () =>
      new Blob([await bytes()], value.contentType ? { type: value.contentType } : {}),
  };
}
/** A recorded access-document read with a fresh, single-use body over the recorded bytes. */
function replay({ value, chunks }: ReadProof): Read {
  return withBody(value, new Blob(chunks).stream());
}
/** Generated legacy read aliases per canonical predicate. Edits clear them. */
const ALIASES = new Map(
  // The generated entities are flat; their manifest entries carry the field aliases.
  (
    placesModel.manifest.entities as unknown as {
      fields: { predicate: string; aliasPredicates?: string[] }[];
    }[]
  )
    .flatMap(({ fields }) => fields)
    .flatMap((field) =>
      field.aliasPredicates ? [[field.predicate, field.aliasPredicates] as const] : [],
    ),
);
function missing(error: unknown) {
  return error instanceof StorageError && error.code === "not-found";
}
function version(etag: string | null): string {
  if (!etag || !/^(?:W\/)?"[\x21\x23-\x7E\x80-\xFF]*"$/.test(etag))
    throw new Error("A version is needed to save safely");
  return etag;
}

const LOAD_CONCURRENCY = 12;
/** Bounds the requests of one load. Never nest: a job waiting for another would hold its slot. */
function createPool(signal: AbortSignal) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active < LOAD_CONCURRENCY) active++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

/** What a walk found below one container, in listing order. */
interface Found {
  records: RecordValue<AnyRecord>[];
  skipped: number;
}

export class PlacesPrivacyError extends Error {
  constructor(
    /** The access rules could not be read, which says nothing about who has access. */
    readonly unanswered = false,
  ) {
    super("Cannot confirm owner-only Places storage");
    this.name = "PlacesPrivacyError";
  }
}
/** The record is no longer the version that the caller read. Nothing was saved or deleted. */
export class PlacesChangedError extends Error {
  constructor(kind: RecordKind) {
    super(`This ${kind.toLowerCase()} changed elsewhere. Reload before editing.`);
    this.name = "PlacesChangedError";
  }
}

const acpRel = `${ACP}accessControl`;

/** The HTTP backend lowercases Link relation keys. Keep every advertised target
 * visible to pod-access, including a second, conflicting access endpoint. */
function policyClient(client: StorageClient): StorageClient {
  return new Proxy(client, {
    get(target, key) {
      if (key === "head")
        return async (...args: Parameters<StorageClient["head"]>) => {
          const result = await target.head(...args);
          const lower = result.links.get(acpRel.toLowerCase());
          if (!lower) return result;
          const links = new Map(result.links);
          links.set(acpRel, [...(links.get(acpRel) ?? []), ...lower]);
          return { ...result, links };
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export interface PlacesAccessOptions {
  /** Trusted deployment configuration. Required for ACP, ignored for WAC. */
  acpDialect?: AcpDialect;
  /**
   * For an app that opens Places to show it: `initialize()` reads the history alongside its folder
   * checks, for the next `load()` to return if they passed, and returns without waiting for Type
   * Index registration. A registration warning goes to `onRegistrationWarning` instead.
   */
  opening?: { onRegistrationWarning: (message: string) => void } | undefined;
}

/** Unsupported or ambiguous access models refuse before history is written. */
export function createPlacesRepository(
  client: StorageClient,
  fetch: typeof globalThis.fetch,
  owner: string,
  { acpDialect, opening }: PlacesAccessOptions = {},
) {
  const storage = policyClient(client);
  const model = storage.features.accessControl.detail.model;
  function requireSupported() {
    const feature = storage.features.accessControl;
    if (
      storage.protocol !== "solid" ||
      feature.state !== "available" ||
      feature.detail.model !== model ||
      !(model === "wac" || (model === "acp" && (acpDialect === "css" || acpDialect === "ess")))
    )
      throw new Error(
        "Private Places needs a supported owner-only access model (WAC or a trusted ACP dialect)",
      );
    return model;
  }
  const base = new URL("places/", storage.root).href;
  const folders = {
    places: new URL("places/", base).href,
    visits: new URL("visits/", base).href,
    journeys: new URL("journeys/", base).href,
  };
  const collection = folders.places;
  let initialized = false;
  const scope = (url: string) => {
    if (!storage.isWithinStorage(url)) throw new Error("Untrusted places location");
    return url;
  };
  async function head(url: string) {
    try {
      return await storage.head(scope(url));
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
  }
  // Operation-scoped proofs: retain only container observations from successful shared
  // checks. File ACL overrides are always checked afresh. Opening, each load and each
  // import start from no proofs, so a container shared mid-session is re-checked; a
  // check that began before a reset never records into the next generation.
  // checkOwnerOnly drains each access document's body once, so a read is recorded as it is
  // drained (within the helper's own byte cap) and replayed as a fresh body.
  const verified = new Set<string>();
  const proofHeads = new Map<string, Head>();
  const proofReads = new Map<string, ReadProof>();
  let generation = 0;
  function forgetProofs() {
    generation++;
    verified.clear();
    proofHeads.clear();
    proofReads.clear();
  }
  async function requireOwnerOnly(url: string, accessStorage = storage, sweep?: OwnerOnlySweep) {
    requireSupported();
    const verdict = await checkOwnerOnly({
      storage: accessStorage,
      url,
      ownerWebId: owner,
      acpDialect,
      sweep,
    });
    if (!verdict.private)
      throw new PlacesPrivacyError(verdict.reasons.every(({ reason }) => reason === "unknown"));
  }
  async function verifyPrivacy(url: string) {
    scope(url);
    if (verified.has(url)) return;
    const started = generation;
    const heads = new Map<string, Head>();
    const reads = new Map<string, ReadProof>();
    const proofStorage = new Proxy(storage, {
      get(target, key) {
        if (key === "head")
          return async (...args: Parameters<StorageClient["head"]>) => {
            const cached = proofHeads.get(args[0]);
            if (cached) return cached;
            const value = await target.head(...args);
            heads.set(args[0], value);
            return value;
          };
        if (key === "read")
          return async (...args: Parameters<StorageClient["read"]>) => {
            const cached = proofReads.get(args[0]);
            if (cached) return replay(cached);
            const value = await target.read(...args);
            if (!value.body) return value;
            const chunks: Uint8Array<ArrayBuffer>[] = [];
            const body = value.body.pipeThrough(
              new TransformStream<Uint8Array, Uint8Array>({
                transform(chunk, controller) {
                  chunks.push(new Uint8Array(chunk));
                  controller.enqueue(chunk);
                },
                // Only a fully drained body is a reusable observation.
                flush() {
                  reads.set(args[0], { value, chunks });
                },
              }),
            );
            return withBody(value, body);
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await requireOwnerOnly(url, proofStorage);
    if (url.endsWith("/") && started === generation) {
      verified.add(url);
      for (const [key, value] of heads) proofHeads.set(key, value);
      for (const [key, value] of reads) proofReads.set(key, value);
    }
  }
  /** The one access document a resource advertises as its own; it may not exist yet. */
  function ownPolicy(url: string, { url: found, links, kind }: Head) {
    if (found !== url || (kind === "container") !== url.endsWith("/"))
      throw new PlacesPrivacyError();
    if (model === "wac" && links.has(acpRel)) throw new PlacesPrivacyError();
    const targets = new Set(
      [...(links.get("acl") ?? []), ...(links.get(acpRel) ?? [])].map((link) => link.target),
    );
    const [target] = targets;
    if (!target || targets.size !== 1) throw new Error("Cannot find unambiguous access rules");
    return scope(target);
  }
  // This only creates absent access documents. A concurrent winner must never
  // be replaced by ownOnly, even if it appeared before setGrants' first read.
  async function provisionMissing(url: string, existing: Head) {
    const { kind } = existing;
    const endpoint = ownPolicy(url, existing);
    if (await head(endpoint)) return;
    if (kind === "container") {
      for await (const entry of storage.listAll(url, { maxBytes: MAX_RESOURCE_BYTES }))
        if (entry.url !== endpoint)
          throw new Error("Make this Places folder private before opening it");
    }
    const sealed = await setGrants(
      [url],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: url }],
      {
        fetch: (input, init) => {
          if (
            init?.method === "PUT" &&
            (String(input) !== endpoint || new Headers(init.headers).get("if-none-match") !== "*")
          )
            throw new PlacesPrivacyError();
          return fetch(input, init);
        },
        root: storage.root,
        webId: owner,
        kind: kind === "container" ? "folder" : "resource",
        ownOnly: true,
        model: requireSupported(),
        ...(model === "acp" && { implementation: acpDialect }),
      },
    );
    if (sealed.failed.length && !(await head(endpoint)))
      throw new Error("Cannot protect Places storage");
  }
  /** Refuse to seal a folder under WAC when the root shows another or an ambiguous model. */
  async function requireRootModel() {
    if (model !== "wac") return;
    const evidence = await detectAccessControl({ storage, url: storage.root });
    if (
      evidence.model === "acp" ||
      (evidence.model === "undecided" &&
        ["mixed-models", "ambiguous-link", "ambiguous-dialect"].includes(evidence.reason))
    )
      throw new PlacesPrivacyError();
  }
  async function folder(parent: string, name: string) {
    const url = scope(new URL(`${name}/`, parent).href);
    if (verified.has(url)) return url;
    let existing = await head(url);
    if (parent === storage.root) await requireRootModel();
    if (!existing) {
      if (model === "acp" && parent !== storage.root) await verifyPrivacy(parent);
      try {
        const created = await storage.create(parent, null, { kind: "container", name });
        if (created.url !== url)
          throw new Error("Cannot create Places folder at the requested location");
      } catch (error) {
        if (!(error instanceof StorageError && error.code === "conflict")) throw error;
      }
      existing = await head(url);
      if (!existing) throw new Error("Cannot create Places folder");
    }
    await provisionMissing(url, existing);
    await verifyPrivacy(url);
    return url;
  }
  /** An existing folder with an access document of its own that proves it owner-only. */
  async function requireSealed(url: string, sweep: OwnerOnlySweep) {
    const sealed = async () => {
      // The same requests as the check beside it, so a session that joins reads sends them once.
      const existing = await storage.head(url, { revalidate: true });
      await storage.head(ownPolicy(url, existing), { revalidate: true });
    };
    await Promise.all([requireOwnerOnly(url, storage, sweep), sealed()]);
  }
  async function initialize(): Promise<{ registrationWarning?: string }> {
    initialized = false;
    dropOpened();
    forgetProofs();
    if (requireSupported() === "acp") {
      // A public Read on the root itself is common. Only member grants reach
      // Places. Check the actual folder independently after provisioning.
      const root = storage.root;
      const verdict = await checkOwnerOnly({ storage, url: root, ownerWebId: owner, acpDialect });
      if (!verdict.private) {
        if (
          verdict.reasons.some(
            (r) => r.reason !== "non-owner" || r.modes.some((mode) => mode !== "read"),
          )
        )
          throw new PlacesPrivacyError();
        const { members } = await readAccessModes(root, {
          root,
          fetch,
          model: "acp",
          implementation: acpDialect,
        });
        if (members.some(({ agent }) => agent.type !== "webid" || agent.id !== owner))
          throw new PlacesPrivacyError();
      }
    }
    // Folders sealed by an earlier open are checked together. Anything short of that, a missing
    // folder included, goes through the one-by-one path, which provisions and decides what to report.
    const sweep = createOwnerOnlySweep();
    const history = opening && readHistory(sweep);
    try {
      await Promise.all([
        requireRootModel(),
        ...[base, ...Object.values(folders)].map((url) => requireSealed(url, sweep)),
      ]);
      opened = history;
    } catch {
      history?.stop();
      await folder(storage.root, "places");
      // Each is made, sealed and checked on its own below a folder that is already sealed.
      const made = await Promise.allSettled(
        ["places", "visits", "journeys"].map((name) => folder(base, name)),
      );
      for (const result of made) if (result.status === "rejected") throw result.reason;
    }
    initialized = true;
    const registered = register();
    if (opening) {
      void registered.then((warning) => {
        if (warning) opening.onRegistrationWarning(warning);
      });
      return {};
    }
    const registrationWarning = await registered;
    return registrationWarning ? { registrationWarning } : {};
  }
  /**
   * Add Places to the private Type Index; resolves to a warning when it could not. The data is
   * still readable and writable then; only discovery by other apps is affected.
   */
  async function register(): Promise<string | undefined> {
    // A private Type Index is merely unlisted. Guard every index/preferences write,
    // including bootstrap destinations, rather than assuming that it is private.
    const profile = owner.split("#")[0];
    const indexStorage = new Proxy(storage, {
      get(target, key) {
        if (key === "readRdf")
          return async (...args: Parameters<StorageClient["readRdf"]>) => {
            if (args[0] !== profile) await requireOwnerOnly(scope(args[0]));
            return target.readRdf(...args);
          };
        if (key === "writeRdf")
          return async (...args: Parameters<StorageClient["writeRdf"]>) => {
            await requireOwnerOnly(scope(args[0]));
            return target.writeRdf(...args);
          };
        if (key === "create")
          return async (...args: Parameters<StorageClient["create"]>) => {
            await requireOwnerOnly(scope(args[0]));
            return target.create(...args);
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    // Registration is best-effort discovery metadata. A WebID outside this storage (createTypeIndex
    // throws a scope error), a missing or shared private index, or a failed write must never keep
    // the private folders closed: record a recoverable warning and carry on.
    try {
      await createTypeIndex({
        storage: indexStorage,
        features: storage.features,
        profile: owner,
      }).register(PLACE_CLASS, { container: collection }, { index: "private" });
      return undefined;
    } catch {
      // Places never makes an index. An account without one has nothing to be told about.
      if (!(await listsPrivateIndex(indexStorage))) return undefined;
      return "Places is open, but it couldn't be added to your private Type Index, so other apps may not find it.";
    }
  }
  /** Whether the profile, or its preferences, name a private Type Index. Unknown counts as yes. */
  async function listsPrivateIndex(from: StorageClient): Promise<boolean> {
    const named = async (url: string, predicate: string) => {
      const { dataset } = await from.readRdf(url.replace(/#.*$/s, ""));
      return [...dataset].flatMap(({ subject, predicate: { value }, object }) =>
        subject.value === owner && value === predicate ? [object.value] : [],
      );
    };
    try {
      if ((await named(owner, `${SOLID}privateTypeIndex`)).length) return true;
      for (const preferences of await named(owner, PREFERENCES))
        if (
          (await head(preferences)) &&
          (await named(preferences, `${SOLID}privateTypeIndex`)).length
        )
          return true;
      return false;
    } catch {
      return true;
    }
  }
  function ready() {
    if (!initialized) throw new Error("Open private Places storage first");
    requireSupported();
  }
  async function resource(url: string, verify = verifyPrivacy) {
    await verify(scope(url));
    return document(url);
  }
  /** Read one record without checking it: the caller has, or drops the result if its check fails. */
  async function document(url: string) {
    scope(url);
    const response = await storage.read(url, { accept: "text/turtle" });
    const dataset = await parseRdf(response.body ?? "", response.contentType ?? "text/turtle", {
      baseIRI: url,
      maxBytes: MAX_RESOURCE_BYTES,
      maxQuads: MAX_RESOURCE_QUADS,
    });
    return { dataset, etag: response.etag };
  }
  /**
   * Read the whole history. Every container and file is read alongside its own check, and nothing
   * found in one that fails is kept. One sweep shares the policy reads of this load only.
   */
  function readHistory(sweep: OwnerOnlySweep) {
    const stop = new AbortController();
    const pool = createPool(stop.signal);
    const verify = async (url: string) => requireOwnerOnly(scope(url), storage, sweep);
    let readCount = 0;
    const file = async (url: string, kind: RecordKind): Promise<Found> => {
      const [checked, read] = await pool(() => Promise.allSettled([verify(url), document(url)]));
      if (checked.status === "rejected" || read.status === "rejected")
        return { records: [], skipped: 1 };
      const { dataset, etag } = read.value;
      try {
        const data = entities[kind].parse(url, dataset);
        if (!data || ("endTime" in data && data.endTime < data.startTime))
          throw new Error("Invalid record");
        return { records: [{ url, etag, data }], skipped: 0 };
      } catch {
        return { records: [], skipped: 1 };
      }
    };
    const shard = async (url: string, kind: RecordKind, depth: number): Promise<Found> => {
      const [checked, found] = await Promise.allSettled([
        pool(() => verify(url)),
        walk(url, kind, depth),
      ]);
      // A shared or unrepresentable shard is skipped like a file, whatever is in it.
      if (checked.status === "rejected") return { records: [], skipped: 1 };
      if (found.status === "rejected") throw found.reason;
      return found.value;
    };
    const walk = async (url: string, kind: RecordKind, depth: number): Promise<Found> => {
      const entries: { url: string; container: boolean }[] = [];
      await pool(async () => {
        for await (const entry of storage.listAll(scope(url), { maxBytes: 4 * 1024 * 1024 })) {
          if (++readCount > MAX_RESOURCES)
            throw new RangeError("Places history is too large to open in one view");
          const container = entry.kind === "container";
          if (container ? kind === "Place" : !new URL(entry.url).pathname.endsWith(".ttl"))
            continue;
          if (container && depth >= 2) throw new RangeError("Unexpected Places shard depth");
          entries.push({ url: entry.url, container });
        }
      });
      const found = await Promise.all(
        entries.map((entry) =>
          entry.container ? shard(entry.url, kind, depth + 1) : file(entry.url, kind),
        ),
      );
      return {
        records: found.flatMap(({ records }) => records),
        skipped: found.reduce((total, { skipped }) => total + skipped, 0),
      };
    };
    const read = async (): Promise<PlacesSnapshot> => {
      const collections = [
        [folders.places, "Place"],
        [folders.visits, "Visit"],
        [folders.journeys, "Journey"],
      ] as const;
      const checks = Promise.allSettled(collections.map(([url]) => verify(url)));
      const walks = Promise.all(collections.map(([url, kind]) => walk(url, kind, 0)));
      walks.catch(() => {});
      const refusals = (await checks).flatMap((check) =>
        check.status === "rejected" ? [check.reason] : [],
      );
      if (refusals.length) {
        const answered = refusals.find(
          (error) => !(error instanceof PlacesPrivacyError && error.unanswered),
        );
        // A lost connection fails the checks and the listing alike. Only the listing says so.
        if (!answered) await walks;
        throw answered ?? refusals[0];
      }
      const [places, visits, journeys] = (await walks) as [Found, Found, Found];
      return {
        places: places.records as RecordValue<PlaceData>[],
        visits: visits.records as RecordValue<VisitData>[],
        journeys: journeys.records as RecordValue<JourneyData>[],
        skipped: places.skipped + visits.skipped + journeys.skipped,
      };
    };
    const snapshot = read();
    // Ends the rest of a failed load, and of one nobody waits for.
    snapshot.catch(() => stop.abort());
    return { snapshot, stop: () => stop.abort() };
  }
  /** What an `opening` initialize read; one load takes it, and any write ends it. */
  let opened: ReturnType<typeof readHistory> | undefined;
  function dropOpened() {
    opened?.stop();
    opened = undefined;
  }
  async function load(): Promise<PlacesSnapshot> {
    ready();
    forgetProofs();
    const history = opened ?? readHistory(createOwnerOnlySweep());
    opened = undefined;
    return history.snapshot;
  }
  async function destination(kind: "visits" | "journeys", at: Date) {
    const date = at.toISOString();
    const year = await folder(new URL(`${kind}/`, base).href, date.slice(0, 4));
    return folder(year, date.slice(5, 7));
  }
  // Records stored under a server-chosen name, per parent and kind, for the current import only.
  let renamedCache = new Map<string, Promise<{ url: string; data: AnyRecord }[]>>();
  function renamedRecords(parent: string, kind: RecordKind) {
    const key = `${kind} ${parent}`;
    let found = renamedCache.get(key);
    if (!found) {
      found = (async () => {
        const records: { url: string; data: AnyRecord }[] = [];
        for await (const entry of storage.listAll(parent, { maxBytes: 4 * 1024 * 1024 })) {
          const name = new URL(entry.url).pathname.split("/").pop() as string;
          if (entry.kind === "container" || !name.endsWith(".ttl") || DERIVED_NAME.test(name))
            continue;
          try {
            const data = entities[kind].parse(entry.url, (await resource(entry.url)).dataset);
            if (data) records.push({ url: entry.url, data });
          } catch {
            // An unreadable or shared file is not a match; load() reports it as skipped.
          }
        }
        return records;
      })();
      renamedCache.set(key, found);
    }
    return found;
  }
  async function createRecord(
    parent: string,
    id: string,
    kind: "Place" | "Visit" | "Journey",
    data:
      | Parameters<typeof entities.Place.serialize>[1]
      | Parameters<typeof entities.Visit.serialize>[1]
      | Parameters<typeof entities.Journey.serialize>[1],
    signal?: AbortSignal,
    /** Put a deleted document back under its own name, word for word where it can have it. */
    original?: { url: string; body?: string | undefined },
    /** Told the address of a record that was there already. It is left as it is. */
    found: (stored: AnyRecord) => void = () => {},
    match: (stored: AnyRecord) => boolean = (stored) => sameImportedRecord(kind, stored, data),
  ) {
    signal?.throwIfAborted();
    await verifyPrivacy(parent);
    const url = original?.url ?? new URL(`${await importId(id)}.ttl`, parent).href;
    if (await head(url)) {
      const value = await resource(url);
      const stored = entities[kind].parse(url, value.dataset);
      if (!stored) throw new Error("Import identifier conflicts with existing data");
      found(stored);
      return url;
    }
    // A server that chose its own name for an earlier import leaves nothing at the derived name.
    const renamed = await renamedRecords(parent, kind);
    const earlier = !original && renamed.find((record) => match(record.data));
    if (earlier) {
      found(earlier.data);
      return earlier.url;
    }
    const serialize = (target: string) =>
      target === original?.url && original.body !== undefined
        ? Promise.resolve(original.body)
        : kind === "Place"
          ? serializeRecord(kind, target, data as PlaceData)
          : kind === "Visit"
            ? serializeRecord(kind, target, data as Parameters<typeof entities.Visit.serialize>[1])
            : serializeRecord(
                kind,
                target,
                data as Parameters<typeof entities.Journey.serialize>[1],
              );
    const body = boundedRecord(await serialize(url));
    signal?.throwIfAborted();
    try {
      // ACP has additive inheritance and requires a readable ACR on the file
      // itself. Reserve only an empty name until that exact destination passes.
      const staged = model === "acp";
      const created = await storage.create(parent, staged ? "" : body, {
        name: new URL(url).pathname.split("/").pop()!,
        contentType: "text/turtle",
        ...(signal ? { signal } : {}),
      });
      if (!staged && created.url === url) return url;
      // The document must name the location the server assigned.
      const assigned = scope(created.url);
      if (
        assigned.endsWith("/") ||
        new URL(".", assigned).href !== parent ||
        new URL(assigned).search ||
        new URL(assigned).hash ||
        isAuxiliaryResource(assigned)
      )
        throw new Error("The pod returned an unexpected location");
      let etag = created.etag;
      if (staged) {
        if (created.etagSource !== "response" || !etag) {
          const empty = await storage.read(assigned, { maxBytes: 1 });
          if ((await empty.bytes()).length) throw new Error("New Places record is no longer empty");
          etag = empty.etag;
        }
        version(etag);
      } else etag ??= (await head(assigned))?.etag ?? null;
      try {
        const content = assigned === url ? body : boundedRecord(await serialize(assigned));
        if (staged) {
          await provisionMissing(assigned, await storage.head(assigned));
          await requireOwnerOnly(assigned);
          signal?.throwIfAborted();
        }
        await storage.write(assigned, content, {
          ifMatch: version(etag),
          contentType: "text/turtle",
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        // Remove the placeholder or misnamed document only if unchanged.
        // This allows the next import to reserve the same name again.
        if (etag)
          await storage.delete(assigned, { ifMatch: etag }).catch(() => {
            /* Best effort; the original failure is reported. */
          });
        throw error;
      }
      renamed.push({ url: assigned, data });
      return assigned;
    } catch (error) {
      if (!(error instanceof StorageError && error.code === "conflict")) throw error;
      const existing = await resource(url);
      const stored = entities[kind].parse(url, existing.dataset);
      if (!stored) throw new Error("Import identifier conflicts with existing data");
      found(stored);
      return url;
    }
  }
  /** Put a place in the lists that a file names too. Everything else about it stays. */
  async function addToLists(url: string, names: readonly string[], again = true): Promise<void> {
    const { dataset, etag } = await resource(url);
    // The import has just read it as a place.
    const data = entities.Place.parse(url, dataset) as PlaceData;
    const lists = data.lists ?? [];
    try {
      await savePlace({ url, data, etag }, { lists: [...lists, ...missingLists(lists, names)] });
    } catch (error) {
      // Changed elsewhere in that moment: this goes on top of the newer version.
      const overtaken =
        error instanceof PlacesChangedError ||
        (error instanceof StorageError && error.code === "precondition-failed");
      if (!again || !overtaken) throw error;
      await addToLists(url, names, false);
    }
  }
  async function importTimeline(
    input: TimelineImport,
    progress: (done: number, total: number) => void = () => {},
    signal?: AbortSignal,
  ) {
    ready();
    dropOpened();
    forgetProofs();
    renamedCache = new Map();
    let done = 0;
    const total = input.places.length + input.visits.length + input.journeys.length;
    const placeUrls = new Map<string, string>();
    progress(0, total);
    const checkpoint = async () => {
      progress(++done, total);
      if (done % 20 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
    };
    for (const place of input.places) {
      let missing: string[] = [];
      const url = await createRecord(
        collection,
        place.id,
        "Place",
        { ...place.data, importKey: place.id },
        signal,
        undefined,
        (stored) => {
          missing = missingLists((stored as PlaceData).lists ?? [], place.data.lists ?? []);
        },
      );
      placeUrls.set(place.id, url);
      if (missing.length) await addToLists(url, missing);
      await checkpoint();
    }
    for (const visit of input.visits) {
      signal?.throwIfAborted();
      const url = placeUrls.get(visit.placeId);
      if (!url) throw new Error("Visit refers to a missing place");
      await createRecord(
        await destination("visits", visit.data.startTime),
        visit.id,
        "Visit",
        { ...visit.data, place: entities.Place.subject(url) },
        signal,
      );
      await checkpoint();
    }
    for (const journey of input.journeys) {
      signal?.throwIfAborted();
      await createRecord(
        await destination("journeys", journey.data.startTime),
        journey.id,
        "Journey",
        journey.data,
        signal,
      );
      await checkpoint();
    }
  }
  /** Refuse a record that is not one of this kind's own files. */
  function requireOwn(kind: RecordKind, url: string) {
    const target = new URL(url);
    const folder =
      kind === "Place" ? collection : kind === "Visit" ? folders.visits : folders.journeys;
    const path = target.href.startsWith(folder) ? target.href.slice(folder.length) : "";
    if (
      target.href !== url ||
      target.search ||
      target.hash ||
      // Places sit directly in their folder; visits and journeys in a year and a month.
      !(kind === "Place" ? /^[^/]+$/ : /^(?:[^/]+\/){0,2}[^/]+$/).test(path)
    )
      throw new Error(`${kind} is outside this collection`);
  }
  /** The record as stored now, if it is still private and the version the caller saw. */
  async function requireCurrent<K extends RecordKind>(kind: K, record: RecordValue<RecordData[K]>) {
    ready();
    dropOpened();
    requireOwn(kind, record.url);
    // A save must observe the current inherited ACL even while a load or import is running.
    const current = await resource(record.url, requireOwnerOnly);
    if (current.etag !== record.etag) throw new PlacesChangedError(kind);
    return current;
  }
  async function saveRecord<K extends "Place" | "Visit">(
    kind: K,
    record: RecordValue<RecordData[K]>,
    patch: Partial<RecordData[K]>,
  ): Promise<RecordValue<RecordData[K]>> {
    const entity = entities[kind] as unknown as {
      build(url: string, data: RecordData[K]): Store;
      parse(url: string, dataset: DatasetCore): RecordData[K] | undefined;
      storeToTurtle(store: Store): Promise<string>;
    };
    const current = await requireCurrent(kind, record);
    const label = kind.toLowerCase();
    const baseline = entity.parse(record.url, current.dataset);
    if (!baseline) throw new Error(`Cannot read the ${label} to edit`);
    const data = { ...baseline, ...patch };
    // Generate the field delta, then apply it to the original graph. Other apps'
    // subjects, annotations and unedited lexical values stay byte-for-byte terms.
    const before = entity.build(record.url, baseline);
    const after = entity.build(record.url, data);
    function project(graph: Store) {
      const parsed = entity.parse(record.url, graph);
      if (!parsed) throw new TypeError(`Invalid ${label}`);
      if ("endTime" in parsed && parsed.endTime < parsed.startTime)
        throw new TypeError("End must follow start");
      return parsed;
    }
    project(after);
    const changed = [...before, ...after].filter((quad) => before.has(quad) !== after.has(quad));
    // An edited field replaces its canonical value and any generated legacy alias value.
    for (const quad of changed) {
      for (const predicate of [quad.predicate.value, ...(ALIASES.get(quad.predicate.value) ?? [])])
        for (const original of current.dataset.getQuads(quad.subject.value, predicate, null, null))
          current.dataset.delete(original);
    }
    for (const quad of after) {
      if (
        changed.some(
          (item) => item.subject.equals(quad.subject) && item.predicate.equals(quad.predicate),
        )
      )
        current.dataset.add(quad);
    }
    if (current.dataset.size > MAX_RESOURCE_QUADS)
      throw new RangeError("Places record exceeds the quad limit");
    const projected = project(current.dataset);
    const result = await storage.write(
      record.url,
      boundedRecord(await entity.storeToTurtle(current.dataset)),
      { ifMatch: version(record.etag), contentType: "text/turtle" },
    );
    if (result.etagSource !== "response") {
      const fresh = await resource(result.url, requireOwnerOnly);
      const reconciled = entity.parse(result.url, fresh.dataset);
      if (!reconciled) throw new Error(`Cannot read the saved ${label}`);
      return { url: result.url, etag: fresh.etag, data: reconciled };
    }
    return { url: result.url, etag: result.etag, data: projected };
  }
  const savePlace = (record: RecordValue<PlaceData>, patch: PlacePatch) =>
    saveRecord("Place", record, { ...patch, modified: new Date() } as Partial<PlaceData>);
  /** Correct when a visit happened, or its notes. It keeps the file it was first saved in. */
  const saveVisit = (record: RecordValue<VisitData>, patch: VisitPatch) =>
    saveRecord("Visit", record, patch as Partial<VisitData>);
  /** Create one record under a new name, then read back what the server stored. */
  async function addRecord<K extends RecordKind>(
    kind: K,
    parent: () => Promise<string>,
    data: RecordData[K],
    original?: { url: string; body?: string | undefined },
    creationKey?: string,
  ): Promise<RecordValue<RecordData[K]>> {
    const id = `added:${creationKey ?? crypto.randomUUID()}`;
    // Imports use importKey. A manual place is new unless this is a retry of that save.
    const manual =
      kind === "Place" && !original
        ? (stored: AnyRecord) =>
            creationKey !== undefined && sameAddition(stored as PlaceData, data as PlaceData)
        : undefined;
    const url = await createRecord(
      await parent(),
      id,
      kind,
      data,
      undefined,
      original,
      undefined,
      manual,
    );
    const stored = await resource(url, requireOwnerOnly);
    const parsed = entities[kind].parse(url, stored.dataset) as RecordData[K] | undefined;
    if (!parsed) throw new Error(`Cannot read the saved ${kind.toLowerCase()}`);
    if (creationKey !== undefined && !sameAddition(parsed as PlaceData, data as PlaceData))
      throw new PlacesChangedError("Place");
    return { url, etag: stored.etag, data: parsed };
  }
  function beginAdding() {
    ready();
    dropOpened();
    forgetProofs();
    renamedCache = new Map();
  }
  async function addPlace(
    data: Omit<PlaceData, "created" | "modified">,
    creation?: { key: string; created: Date },
  ) {
    beginAdding();
    const now = creation?.created ?? new Date();
    return addRecord(
      "Place",
      async () => collection,
      { ...data, created: now, modified: now },
      undefined,
      creation?.key,
    );
  }
  async function addVisit(placeUrl: string, data: Omit<VisitData, "place">) {
    beginAdding();
    requireOwn("Place", placeUrl);
    const place = await resource(placeUrl, requireOwnerOnly);
    if (!entities.Place.parse(placeUrl, place.dataset))
      throw new Error("Visit refers to a missing place");
    return addRecord("Visit", () => destination("visits", data.startTime), {
      ...data,
      place: entities.Place.subject(placeUrl),
    });
  }
  /** Delete one record, only while it is the version the caller saw. */
  async function remove<K extends RecordKind>(kind: K, record: RecordValue<RecordData[K]>) {
    const { dataset } = await requireCurrent(kind, record);
    const body = await entities[kind].storeToTurtle(dataset);
    await storage.delete(record.url, { ifMatch: version(record.etag) });
    return { kind, url: record.url, data: record.data, body } as DeletedRecord;
  }
  const removeVisit = (record: RecordValue<VisitData>) => remove("Visit", record);
  const removeJourney = (record: RecordValue<JourneyData>) => remove("Journey", record);
  /**
   * Delete a place and the visits to it. The visits go first, so an interruption leaves a place
   * with fewer visits, never a visit to a place that is gone. `removed` reports each deletion.
   */
  async function removePlace(
    record: RecordValue<PlaceData>,
    visits: readonly RecordValue<VisitData>[],
    removed: (record: DeletedRecord) => void = () => {},
  ) {
    const subject = entities.Place.subject(record.url);
    if (visits.some((visit) => visit.data.place !== subject))
      throw new Error("A visit belongs to another place");
    await requireCurrent("Place", record);
    for (const visit of visits) removed(await remove("Visit", visit));
    removed(await remove("Place", record));
  }
  /**
   * Put deleted records back, places first. Each keeps its address and everything that was in
   * its document. On a server that chooses another address, visits follow their place to it.
   */
  async function restore(
    deleted: readonly DeletedRecord[],
    restored: (record: RestoredRecord) => void = () => {},
  ) {
    beginAdding();
    const moved = new Map<string, string>();
    const places = deleted.filter(({ kind }) => kind === "Place");
    for (const item of [...places, ...deleted.filter(({ kind }) => kind !== "Place")]) {
      const { kind, url } = item;
      requireOwn(kind, url);
      const place = kind === "Visit" ? moved.get(item.data.place) : undefined;
      const record = await addRecord(
        kind,
        async () => new URL(".", url).href,
        place ? { ...item.data, place } : item.data,
        { url, body: place ? undefined : item.body },
      );
      if (kind === "Place" && record.url !== url)
        moved.set(entities.Place.subject(url), entities.Place.subject(record.url));
      restored({ kind, record } as RestoredRecord);
    }
  }
  return {
    base,
    initialize,
    load,
    importTimeline,
    savePlace,
    saveVisit,
    addPlace,
    addVisit,
    removePlace,
    removeVisit,
    removeJourney,
    restore,
  };
}
export type PlacesRepository = ReturnType<typeof createPlacesRepository>;

/** Storage discovery belongs to the caller when an account already has a client. */
export async function openPlacesRepository(
  options: PlacesAccessOptions & {
    fetch: typeof globalThis.fetch;
    storageUrl: string;
    owner: string;
    storage?: StorageClient;
  },
) {
  const storage =
    options.storage ??
    (await createPodClient({ fetch: options.fetch, storage: options.storageUrl })).storage;
  return createPlacesRepository(storage, options.fetch, options.owner, options);
}
