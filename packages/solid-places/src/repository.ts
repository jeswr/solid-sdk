// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { ACP, type AcpDialect, checkOwnerOnly, detectAccessControl } from "@jeswr/pod-access";
import { readAccessModes, setGrants } from "@jeswr/pod-access/roles";
import { createTypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  isAuxiliaryResource,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import placesModel from "./generated/model.js";
import {
  entities,
  type JourneyData,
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
const DERIVED_NAME = /^[0-9a-f]{64}\.ttl$/;
const time = (value: Date) => value.getTime();
/** Whether a stored record is the same imported item as `next`, by the fields its timeline import
 * key is built from. Used only for records a server stored under a name of its own choosing. */
export function sameImportedRecord(kind: RecordKind, stored: AnyRecord, next: AnyRecord): boolean {
  if (kind === "Place") {
    const [a, b] = [stored as PlaceData, next as PlaceData];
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
/** Generated legacy read aliases per canonical Place predicate. Edits clear them. */
const PLACE_ALIASES = new Map(
  // The generated Place entity is flat; its manifest entry carries the field aliases.
  (
    placesModel.manifest.entities.find((entity) => entity.name === "Place") as {
      fields: { predicate: string; aliasPredicates?: string[] }[];
    }
  ).fields.flatMap((field) =>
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

export class PlacesPrivacyError extends Error {
  constructor() {
    super("Cannot confirm owner-only Places storage");
    this.name = "PlacesPrivacyError";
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
}

/** Unsupported or ambiguous access models refuse before history is written. */
export function createPlacesRepository(
  client: StorageClient,
  fetch: typeof globalThis.fetch,
  owner: string,
  { acpDialect }: PlacesAccessOptions = {},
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
  const collection = new URL("places/", base).href;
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
  async function requireOwnerOnly(url: string, accessStorage = storage) {
    requireSupported();
    if (
      !(await checkOwnerOnly({ storage: accessStorage, url, ownerWebId: owner, acpDialect }))
        .private
    )
      throw new PlacesPrivacyError();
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
  // This only creates absent access documents. A concurrent winner must never
  // be replaced by ownOnly, even if it appeared before setGrants' first read.
  async function provisionMissing(url: string, existing: Head) {
    const { links, kind } = existing;
    if (existing.url !== url || (kind === "container") !== url.endsWith("/"))
      throw new PlacesPrivacyError();
    if (model === "wac" && links.has(acpRel)) throw new PlacesPrivacyError();
    const targets = new Set(
      [...(links.get("acl") ?? []), ...(links.get(acpRel) ?? [])].map((link) => link.target),
    );
    const [target] = targets;
    if (!target || targets.size !== 1) throw new Error("Cannot find unambiguous access rules");
    const endpoint = scope(target);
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
  async function folder(parent: string, name: string) {
    const url = scope(new URL(`${name}/`, parent).href);
    if (verified.has(url)) return url;
    let existing = await head(url);
    if (model === "wac" && parent === storage.root) {
      const evidence = await detectAccessControl({ storage, url: parent });
      if (
        evidence.model === "acp" ||
        (evidence.model === "undecided" &&
          ["mixed-models", "ambiguous-link", "ambiguous-dialect"].includes(evidence.reason))
      )
        throw new PlacesPrivacyError();
    }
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
  /** Set when the last `initialize()` could not register Places in the private Type Index. The
   * data is still readable and writable; only discovery by other apps is affected. */
  let registrationWarning: string | undefined;
  async function initialize(): Promise<{ registrationWarning?: string }> {
    initialized = false;
    registrationWarning = undefined;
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
    await folder(storage.root, "places");
    await folder(base, "places");
    await folder(base, "visits");
    await folder(base, "journeys");
    // A private Type Index is merely unlisted. Guard every index/preferences write,
    // including bootstrap destinations, rather than assuming that it is private.
    const profile = owner.split("#")[0];
    const indexStorage = new Proxy(storage, {
      get(target, key) {
        if (key === "readRdf")
          return async (...args: Parameters<StorageClient["readRdf"]>) => {
            if (args[0] !== profile) await verifyPrivacy(args[0]);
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
    } catch {
      registrationWarning =
        "Places is open, but it couldn't be added to your private Type Index, so other apps may not find it.";
    }
    initialized = true;
    return registrationWarning ? { registrationWarning } : {};
  }
  function ready() {
    if (!initialized) throw new Error("Open private Places storage first");
    requireSupported();
  }
  async function resource(url: string, verify = verifyPrivacy) {
    await verify(scope(url));
    const response = await storage.read(url, { accept: "text/turtle" });
    const dataset = await parseRdf(response.body ?? "", response.contentType ?? "text/turtle", {
      baseIRI: url,
      maxBytes: MAX_RESOURCE_BYTES,
      maxQuads: MAX_RESOURCE_QUADS,
    });
    return { dataset, etag: response.etag };
  }
  async function load(): Promise<PlacesSnapshot> {
    ready();
    forgetProofs();
    const snapshot: PlacesSnapshot = { places: [], visits: [], journeys: [], skipped: 0 };
    let readCount = 0;
    let skipped = 0;
    // `url` is already verified private. Listed shards are checked before their listing.
    const walk = async (
      url: string,
      kind: "Place" | "Visit" | "Journey",
      depth: number,
    ): Promise<void> => {
      for await (const entry of storage.listAll(url, { maxBytes: 4 * 1024 * 1024 })) {
        if (++readCount > MAX_RESOURCES)
          throw new RangeError("Places history is too large to open in one view");
        if (entry.kind === "container") {
          if (kind === "Place") continue;
          if (depth >= 2) throw new RangeError("Unexpected Places shard depth");
          try {
            await verifyPrivacy(entry.url);
          } catch {
            // A shared or unrepresentable shard is skipped like a file; nothing is read.
            skipped++;
            continue;
          }
          await walk(entry.url, kind, depth + 1);
          continue;
        }
        if (!new URL(entry.url).pathname.endsWith(".ttl")) continue;
        try {
          const { dataset, etag } = await resource(entry.url);
          if (kind === "Place") {
            const data = entities.Place.parse(entry.url, dataset);
            if (!data) throw new Error("Invalid place");
            snapshot.places.push({ url: entry.url, etag, data });
          } else if (kind === "Visit") {
            const data = entities.Visit.parse(entry.url, dataset);
            if (!data || data.endTime < data.startTime) throw new Error("Invalid visit");
            snapshot.visits.push({ url: entry.url, etag, data });
          } else {
            const data = entities.Journey.parse(entry.url, dataset);
            if (!data || data.endTime < data.startTime) throw new Error("Invalid journey");
            snapshot.journeys.push({ url: entry.url, etag, data });
          }
        } catch {
          skipped++;
        }
      }
    };
    for (const [url, kind] of [
      [collection, "Place"],
      [new URL("visits/", base).href, "Visit"],
      [new URL("journeys/", base).href, "Journey"],
    ] as const) {
      await verifyPrivacy(url);
      await walk(url, kind, 0);
    }
    snapshot.skipped = skipped;
    return snapshot;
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
  ) {
    signal?.throwIfAborted();
    await verifyPrivacy(parent);
    const url = new URL(`${await importId(id)}.ttl`, parent).href;
    if (await head(url)) {
      const value = await resource(url);
      if (!entities[kind].parse(url, value.dataset))
        throw new Error("Import identifier conflicts with existing data");
      return url;
    }
    // A server that chose its own name for an earlier import leaves nothing at the derived name.
    const renamed = await renamedRecords(parent, kind);
    const earlier = renamed.find((record) => sameImportedRecord(kind, record.data, data));
    if (earlier) return earlier.url;
    const serialize = (target: string) =>
      kind === "Place"
        ? serializeRecord(kind, target, data as PlaceData)
        : kind === "Visit"
          ? serializeRecord(kind, target, data as Parameters<typeof entities.Visit.serialize>[1])
          : serializeRecord(kind, target, data as Parameters<typeof entities.Journey.serialize>[1]);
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
      if (!entities[kind].parse(url, existing.dataset))
        throw new Error("Import identifier conflicts with existing data");
      return url;
    }
  }
  async function importTimeline(
    input: TimelineImport,
    progress: (done: number, total: number) => void = () => {},
    signal?: AbortSignal,
  ) {
    ready();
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
      placeUrls.set(
        place.id,
        await createRecord(collection, place.id, "Place", place.data, signal),
      );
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
  async function savePlace(
    record: RecordValue<PlaceData>,
    patch: Partial<Pick<PlaceData, "name" | "category" | "notes" | "saved">>,
  ) {
    ready();
    const target = new URL(record.url);
    if (
      target.href !== record.url ||
      new URL(".", target).href !== collection ||
      target.search ||
      target.hash
    )
      throw new Error("Place is outside this collection");
    // A save must observe the current inherited ACL even while a load or import is running.
    const current = await resource(record.url, requireOwnerOnly);
    if (current.etag !== record.etag)
      throw new Error("This place changed elsewhere. Reload before editing.");
    const baseline = entities.Place.parse(record.url, current.dataset);
    if (!baseline) throw new Error("Cannot read the place to edit");
    const data = { ...baseline, ...patch, modified: new Date() };
    // Generate the field delta, then apply it to the original graph. Other apps'
    // subjects, annotations and unedited lexical values stay byte-for-byte terms.
    const before = entities.Place.build(record.url, baseline);
    const after = entities.Place.build(record.url, data);
    function project(graph: typeof after) {
      const parsed = entities.Place.parse(record.url, graph);
      if (!parsed) throw new TypeError("Invalid place");
      return parsed;
    }
    project(after);
    const changed = [...before, ...after].filter((quad) => before.has(quad) !== after.has(quad));
    // An edited field replaces its canonical value and any generated legacy alias value.
    for (const quad of changed) {
      for (const predicate of [
        quad.predicate.value,
        ...(PLACE_ALIASES.get(quad.predicate.value) ?? []),
      ])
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
      boundedRecord(await entities.Place.storeToTurtle(current.dataset)),
      { ifMatch: version(record.etag), contentType: "text/turtle" },
    );
    if (result.etagSource !== "response") {
      const fresh = await resource(result.url, requireOwnerOnly);
      const reconciled = entities.Place.parse(result.url, fresh.dataset);
      if (!reconciled) throw new Error("Cannot read the saved place");
      return { url: result.url, etag: fresh.etag, data: reconciled };
    }
    return { url: result.url, etag: result.etag, data: projected };
  }
  return { base, initialize, load, importTimeline, savePlace };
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
