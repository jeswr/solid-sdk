// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { extractMediaType, fetchRdf, parseRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  createPodScopedFetch,
  normalizePodBase,
  readBoundedText,
  refuseRedirects,
} from "@jeswr/guarded-fetch";
import {
  checkOwnerOnly,
  createOwnerOnlyDestinationChecks,
  createOwnerOnlySweep,
} from "@jeswr/pod-access";
import { ensurePrivateContainerAccess } from "@jeswr/pod-access/roles";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { StorageError } from "@jeswr/storage-client";
import { canonicalize, NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { containerExists } from "@/lib/existing-container";
import { mapConcurrent } from "@/lib/parallel";
import { completedPut, PutCompletedAfterSignOut } from "@/lib/session/account-fetch";
import { gpxToWorkout } from "./gpx.js";
import {
  addMeasurement,
  Details,
  type Measurement,
  type MetricKind,
  measurements,
  monthKey,
  monthKeys,
  type Range,
  validateMeasurement,
} from "./metrics.js";
import { HealthDocument } from "./model.js";
import { createPrivateWriteConfirmer, HealthPrivacyError, healthStorageOpener } from "./privacy.js";
import { addRecord, type RecordInput, type RecordKind, records } from "./records.js";
import { toTurtle } from "./serialise.js";
import { WorkoutFile, type WorkoutSummary, workouts } from "./workouts.js";

export type Precondition = { etag: string } | { create: true };
/**
 * `confirm: false` is only for a caller that confirms the write itself straight away with
 * the store's `confirm` (the diary, which must finish an unconfirmed move first).
 */
export interface WriteOptions {
  readonly confirm?: boolean;
  /** Last synchronous check after serialization and privacy checks, just before the PUT. */
  readonly onAttempt?: (() => void) | undefined;
  /** The pod acknowledged this PUT, even if the original session now rejects its reply. */
  readonly onAccepted?: () => void;
  /** Only a PUT that might have landed despite the error needs an Undo receipt. */
  readonly onUnconfirmed?: (() => void) | undefined;
}
export class HealthIoError extends Error {
  constructor(
    readonly status: number,
    readonly operation: string,
  ) {
    super(`Health ${operation} failed (${status})`);
    this.name = "HealthIoError";
  }
}
export function emptyHealthDocument(): HealthDocument {
  return new HealthDocument(new Store(), DataFactory);
}
export async function parseHealth(source: string, url: string): Promise<HealthDocument> {
  return new HealthDocument(await parseRdf(source, "text/turtle", { baseIRI: url }), DataFactory);
}
function precondition(value: Precondition): Record<string, string> {
  if ("create" in value) return { "if-none-match": "*" };
  if (!/^"[^"\r\n]*"$/.test(value.etag)) throw new TypeError("A strong ETag is required");
  return { "if-match": value.etag };
}
function checked(response: Response, operation: string): Response {
  if (!response.ok) throw new HealthIoError(response.status, operation);
  return response;
}
function id(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value))
    throw new TypeError("Invalid health resource ID");
  return value;
}
/** Inline contexts are safe; remote contexts and imports would use the parser's global fetch. */
function assertInlineContexts(value: unknown, context = false): void {
  if (context && typeof value === "string")
    throw new TypeError("External JSON-LD contexts are not allowed");
  if (Array.isArray(value)) {
    for (const entry of value) assertInlineContexts(entry, context);
  } else if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value))
      assertInlineContexts(entry, key === "@context" || key === "@import");
  }
}
/** The folders Health makes inside its own folder; nothing else is Health's own when unsealed. */
const HEALTH_FOLDERS = [
  "observations/",
  "records/",
  "conditions/",
  "medications/",
  "immunisations/",
  "workouts/",
  "diary/",
  "doses/",
] as const;
/**
 * What Health found when its folder is not confirmed owner-only. `repairable` means the folder
 * has no access document of its own (it only inherits) and holds nothing, or only Health's own
 * empty folders: the state a first run leaves when it made the folder and setup then failed.
 */
export type HealthFolderState =
  | { state: "private" }
  | { state: "repairable" }
  | { state: "not-repairable"; reason: "own-policy" | "contents" | "unknown" };
/** The suite's RDF parse cap: a Health document or GPX route is never buffered beyond it. */
const READ_CONCURRENCY = 12;
export const MAX_HEALTH_BODY_BYTES = 16 * 1024 * 1024;
export interface HealthStoreOptions {
  /**
   * Only for filling the demo pod in the browser, which nobody else can reach, with its sample.
   * Folders are set up once instead of before every save, and a stored document isn't checked a
   * second time. Its folder is still checked to be owner-only before it is written.
   */
  demoSample?: boolean;
}
/** Explicit pod scope + injected authenticated fetch; never uses a global transport. */
export function createHealthStore(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: string,
  { demoSample = false }: HealthStoreOptions = {},
) {
  if (safeHttpIri(owner) !== owner) throw new TypeError("Invalid owner IRI");
  const base = assertWithinPodScope(normalizePodBase(storage), "health/");
  const storageFetch = refuseRedirects(fetch);
  const transport = createPodScopedFetch(base, { fetch: storageFetch });
  const resolve = (path: string) => assertWithinPodScope(base, path);
  const rdfTransport: typeof globalThis.fetch = async (input, init) => {
    const response = await transport(input, init);
    if (
      !response.ok ||
      extractMediaType(response.headers.get("content-type")) !== "application/ld+json"
    )
      return response;
    // Count bytes while streaming: `response.json()` would buffer the whole body first.
    const json: unknown = JSON.parse(await readBoundedText(response, MAX_HEALTH_BODY_BYTES));
    assertInlineContexts(json);
    // Parse exactly the validated object, including when the input had duplicate JSON keys.
    return new Response(JSON.stringify(json), {
      status: response.status,
      headers: response.headers,
    });
  };
  const readRdf = (url: string) => fetchRdf(url, { fetch: rdfTransport });
  const readRaw = (path: string) => readRdf(resolve(path));
  async function read(path: string) {
    const result = await readRaw(path);
    return {
      document: new HealthDocument(result.dataset, DataFactory),
      etag: result.etag,
      url: result.url,
    };
  }
  // Owner-only checks come from @jeswr/pod-access: the effective WAC/ACP policy, read fail
  // closed, before every write, and the after-write contract on every stored document.
  const openStorage = healthStorageOpener(storageFetch, storage);
  const destination = createOwnerOnlyDestinationChecks({
    podRoot: storage,
    ownerWebId: owner,
    openStorage,
    // A document's ACL may exist before the document does and govern it once written: refuse
    // such a pre-set policy that admits anyone but the owner before writing (sst-88cf).
    checkPresetAccess: true,
  });
  const confirmWrite = createPrivateWriteConfirmer(transport, storage, owner, openStorage);
  /** Containers this store created whose owner-only setup has not yet succeeded. */
  const unprovisioned = new Set<string>();
  const accessSession = { fetch: storageFetch, storageUrl: storage, webId: owner, mode: "solid" };
  /** Any uncertainty (discovery, transport, an unreadable policy) is a refusal. */
  async function refuseUnlessPrivate(check: () => Promise<boolean>) {
    let verified = false;
    try {
      verified = await check();
    } catch {
      // Refused below.
    }
    if (!verified) throw new HealthPrivacyError(false, true);
  }
  /** Before a write: the destination's container, and any stored resource, are owner-only. */
  async function verifyDestination(url: string) {
    await refuseUnlessPrivate(async () =>
      url.endsWith("/")
        ? // A new container inherits its parent's policy, so that policy is the one checked.
          (
            await checkOwnerOnly({
              storage: await openStorage(),
              url: new URL("../", url).href,
              ownerWebId: owner,
            })
          ).private
        : destination.verifyPrivateDestination(url),
    );
  }
  /** Containers' own policies are checked when they are made and before each write into them. */
  async function confirm(url: string, written: Response | undefined) {
    if (!demoSample && !url.endsWith("/")) await confirmWrite(url, written);
  }
  async function put(
    path: string,
    body: string,
    contentType: string,
    condition: Precondition,
    options: WriteOptions = {},
  ) {
    precondition(condition);
    const url = resolve(path);
    await verifyDestination(url);
    options.onAttempt?.();
    try {
      const written = checked(
        await transport(url, {
          method: "PUT",
          headers: { "content-type": contentType, ...precondition(condition) },
          body,
        }),
        "write",
      );
      if (completedPut(written)) options.onAccepted?.();
      if (options.confirm !== false) await confirm(url, written);
      return written;
    } catch (error) {
      if (error instanceof PutCompletedAfterSignOut) options.onAccepted?.();
      if (
        !(error instanceof HealthIoError && error.status < 500) &&
        !(error instanceof HealthPrivacyError && error.removed)
      )
        options.onUnconfirmed?.();
      throw error;
    }
  }
  async function write(
    path: string,
    document: DatasetCore,
    condition: Precondition,
    options?: WriteOptions,
  ) {
    // Validate concurrency before expensive serialization.
    precondition(condition);
    return put(path, await toTurtle(document), "text/turtle", condition, options);
  }
  async function createContainer(path: string) {
    const url = resolve(path);
    const response = await transport(url, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        "if-none-match": "*",
        link: `<${NS.LDP}BasicContainer>; rel="type"`,
      },
      body: "",
    });
    if (!containerExists(response)) checked(response, "create container");
    // Only a container this store created gets owner-only grants. An existing one is verified
    // and never rewritten, so a folder the owner shared on purpose keeps its collaborators.
    // A container created here whose setup was refused stays eligible for setup until it
    // succeeds: nothing is ever written into it before then.
    const created = response.ok || unprovisioned.has(url);
    unprovisioned.delete(url);
    try {
      await refuseUnlessPrivate(
        async () =>
          (
            await ensurePrivateContainerAccess(accessSession, url, {
              created,
              storage: await openStorage(),
            })
          ).private,
      );
    } catch (error) {
      if (created) unprovisioned.add(url);
      throw error;
    }
  }
  /**
   * Whether every Health folder is already there and owner-only: the same verdict
   * `createContainer` ends with for a folder it finds. Writes still verify their own destination.
   */
  async function foldersReady(): Promise<boolean> {
    // A folder this store made but could not seal has to go through setup again.
    if (unprovisioned.size) return false;
    try {
      const storage = await openStorage();
      const sweep = createOwnerOnlySweep();
      const checks = await Promise.all(
        [base, ...HEALTH_FOLDERS.slice(0, 6).map((path) => resolve(path))].map((url) =>
          checkOwnerOnly({
            storage,
            url,
            ownerWebId: owner,
            acpDialect: "css",
            sweep,
          }),
        ),
      );
      return checks.every((check) => check.private);
    } catch {
      return false;
    }
  }
  /** Makes one of Health's folders the first time something is stored in it, owner-only. */
  async function ensureFolder(folder: (typeof HEALTH_FOLDERS)[number]) {
    await createContainer(folder);
  }
  /** Deletes a document unless it changed since it was read. An already missing one is done. */
  async function remove(path: string, etag: string) {
    const url = resolve(path);
    const response = await transport(url, {
      method: "DELETE",
      headers: precondition({ etag }),
    });
    if (response.status === 404) return;
    // If-Match also fails when the document is already gone, as after a lost response.
    if (response.status === 412 && (await transport(url, { method: "HEAD" })).status === 404)
      return;
    checked(response, "delete");
  }
  async function setUpFolders() {
    if (await foldersReady()) return;
    await createContainer(base);
    // Each is made, sealed and checked on its own below a folder that is already sealed.
    const made = await Promise.allSettled(
      HEALTH_FOLDERS.slice(0, 6).map((path) => createContainer(path)),
    );
    for (const result of made) if (result.status === "rejected") throw result.reason;
  }
  let once: Promise<void> | undefined;
  async function initialize() {
    if (!demoSample) return setUpFolders();
    once ??= setUpFolders();
    try {
      await once;
    } catch (error) {
      once = undefined;
      throw error;
    }
  }
  /**
   * Why the Health folder failed its owner-only check, read fail closed. Only the Health folder's
   * own access document is examined. Sealing does not reach a subfolder that has an access
   * document of its own: an empty one with a wider policy stays wide, and every write into it is
   * refused because each write still verifies its destination. Any uncertainty is `unknown`, never `repairable`.
   */
  async function inspectFolder(): Promise<HealthFolderState> {
    try {
      const storage = await openStorage();
      if ((await checkOwnerOnly({ storage, url: base, ownerWebId: owner })).private)
        return { state: "private" };
      // A folder with an access document of its own was set up by someone: never rewritten.
      const link = (await storage.head(base)).links.get("acl")?.[0]?.target;
      if (link === undefined) return { state: "not-repairable", reason: "unknown" };
      const policy = assertWithinPodScope(storage.root, new URL(link, base).href);
      try {
        await storage.head(policy);
        return { state: "not-repairable", reason: "own-policy" };
      } catch (error) {
        if (!(error instanceof StorageError && error.code === "not-found")) throw error;
      }
      for (const child of await listing(base)) {
        const name = child.slice(base.length);
        if (!HEALTH_FOLDERS.some((folder) => folder === name) || (await listing(name)).length)
          return { state: "not-repairable", reason: "contents" };
      }
      return { state: "repairable" };
    } catch {
      return { state: "not-repairable", reason: "unknown" };
    }
  }
  /**
   * Seals a Health folder left without an access document of its own (a first run made it and
   * its owner-only setup failed before the tab closed). Call it only after the owner confirmed
   * it. It inspects the folder again first and refuses anything but `repairable`, so a folder
   * someone shared on purpose, or one holding data Health did not put there, is never rewritten.
   * Resolves once the folder is confirmed owner-only; throws HealthPrivacyError otherwise.
   */
  async function sealFolder() {
    if ((await inspectFolder()).state !== "repairable") throw new HealthPrivacyError(false, true);
    // As for a folder this store just created: nothing of Health's is in it yet.
    await refuseUnlessPrivate(
      async () =>
        (
          await ensurePrivateContainerAccess(accessSession, base, {
            created: true,
            storage: await openStorage(),
          })
        ).private,
    );
  }
  /** The addresses in one of Health's folders; none when the folder isn't there. */
  async function listing(path: string): Promise<string[]> {
    try {
      const result = await readRaw(path);
      const container = new Container(resolve(path), result.dataset, DataFactory);
      return [...container.contains].map((resource) => assertWithinPodScope(base, resource.value));
    } catch (error) {
      if (error instanceof RdfFetchError && error.status === 404) return [];
      throw error;
    }
  }
  async function addObservation(key: string, input: Omit<Measurement, "iri">) {
    const path = `observations/${monthKey(input.at)}.ttl`;
    const iri = `${resolve(path)}#${id(key)}`;
    validateMeasurement({ ...input, iri });
    let document: HealthDocument;
    let condition: Precondition;
    try {
      const result = await read(path);
      document = result.document;
      if (result.etag === null) throw new TypeError("A strong ETag is required");
      condition = { etag: result.etag };
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      document = emptyHealthDocument();
      condition = { create: true };
    }
    await initialize();
    addMeasurement(document, { ...input, iri });
    document.observation(iri).patient = owner;
    await write(path, document, condition);
    return iri;
  }
  async function metric(kind: MetricKind, range: Range, foreign?: (iri: string, at: Date) => void) {
    const months = await mapConcurrent(
      monthKeys(range),
      async (key) => {
        try {
          const { document } = await read(`observations/${key}.ttl`);
          return measurements(document, kind, range, foreign);
        } catch (error) {
          if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
          return [];
        }
      },
      READ_CONCURRENCY,
    );
    return months
      .flat()
      .sort((a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri));
  }
  async function saveRecord(key: string, input: Omit<RecordInput, "iri">, condition: Precondition) {
    const path = `${input.kind}/${id(key)}.ttl`;
    precondition(condition);
    const document = "create" in condition ? emptyHealthDocument() : (await read(path)).document;
    const iri = `${resolve(path)}#it`;
    addRecord(document, { ...input, iri });
    await initialize();
    await write(path, document, condition);
    return iri;
  }
  /** Each stored document of a kind, in listing order, with the records it describes. */
  async function loadRecordDocuments(kind: RecordKind) {
    return mapConcurrent(
      await listing(`${kind}/`),
      async (url) => {
        const { document, etag } = await read(url);
        return { url, document, etag, records: records(document, kind) };
      },
      READ_CONCURRENCY,
    );
  }
  async function loadRecords(kind: RecordKind) {
    return (await loadRecordDocuments(kind)).flatMap((entry) => entry.records);
  }
  /** A private route file, independent of where the workout's description is kept. */
  async function readRoute(key: string) {
    const response = await transport(resolve(`workouts/${id(key)}/route.gpx`));
    if (response.status === 404) return null;
    checked(response, "read GPX");
    return {
      xml: await readBoundedText(response, MAX_HEALTH_BODY_BYTES),
      etag: response.headers.get("etag"),
    };
  }
  /** The caller initialises Health once for its batch. Check every route's own folder and file. */
  async function saveRoute(key: string, xml: string, onUnconfirmed?: () => void) {
    const path = `workouts/${id(key)}/`;
    await verifyDestination(resolve(path));
    await createContainer(path);
    try {
      await put(
        `${path}route.gpx`,
        xml,
        "application/gpx+xml",
        { create: true },
        { onUnconfirmed },
      );
      return "created" as const;
    } catch (error) {
      if (!(error instanceof HealthIoError && error.operation === "write" && error.status === 412))
        throw error;
      // Resume only an identical upload, with the same privacy check as a new one.
      if ((await readRoute(key))?.xml !== xml) throw error;
      await confirm(resolve(`${path}route.gpx`), undefined);
      return "reused" as const;
    }
  }
  /** Saves a route and its entry, which is made from the route unless there is one to put back. */
  async function importGpx(
    key: string,
    xml: string,
    onRouteSaved?: () => void,
    entry?: HealthDocument,
  ) {
    const path = `workouts/${id(key)}/`;
    const iri = `${resolve(path)}index.ttl#it`;
    const { document, workout } = gpxToWorkout(xml, { workoutIri: iri, patient: owner });
    const file = new WorkoutFile(iri, document, DataFactory);
    file.gpx = resolve(`${path}route.gpx`);
    file.format = "application/gpx+xml";
    new Details(iri, document, DataFactory).source = "GPX";
    await initialize();
    await saveRoute(key, xml);
    onRouteSaved?.();
    await write(`${path}index.ttl`, entry ?? document, { create: true });
    return workout;
  }
  async function loadWorkouts(
    connectorPaths: readonly string[] = ["workouts.ttl", "activities.ttl"],
  ) {
    const result = new Map<string, WorkoutSummary>();
    const paths = new Map<string, boolean>();
    for (const url of await listing("workouts/")) {
      // These folders contain only the route. The yearly document is their index.
      if (/^apple-[a-f0-9]{64}\/$/.test(url.slice(resolve("workouts/").length))) continue;
      const path = url.endsWith("/") ? `${url}index.ttl` : url;
      paths.set(path, url.endsWith("/"));
    }
    for (const path of connectorPaths) paths.set(resolve(path), true);
    const loaded = await mapConcurrent(
      [...paths],
      async ([path, optional]) => {
        try {
          return workouts((await read(path)).document);
        } catch (error) {
          // Connector files and indexes of interrupted imports may not exist yet.
          if (!(optional && error instanceof RdfFetchError && error.status === 404)) throw error;
          return [];
        }
      },
      READ_CONCURRENCY,
    );
    for (const workout of loaded.flat()) {
      if (!result.has(workout.iri)) result.set(workout.iri, workout);
    }
    return [...result.values()];
  }
  /** Explicit one-shot persistence. Canonical documents cause no PUT on repeat. */
  async function migrate(path: string): Promise<boolean> {
    const result = await readRaw(path);
    const changed = [...result.dataset].some(
      (quad) =>
        canonicalize(quad.predicate.value) !== quad.predicate.value ||
        (quad.predicate.value === `${NS.RDF}type` &&
          quad.object.termType === "NamedNode" &&
          canonicalize(quad.object.value) !== quad.object.value),
    );
    if (!changed) return false;
    if (result.etag === null) throw new TypeError("A strong ETag is required");
    await write(path, new HealthDocument(result.dataset, DataFactory), { etag: result.etag });
    return true;
  }
  return {
    base,
    read,
    write,
    confirm,
    remove,
    listing,
    ensureFolder,
    initialize,
    inspectFolder,
    sealFolder,
    addObservation,
    metric,
    saveRecord,
    loadRecords,
    loadRecordDocuments,
    importGpx,
    readRoute,
    saveRoute,
    loadWorkouts,
    migrate,
  };
}
