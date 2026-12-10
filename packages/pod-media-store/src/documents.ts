// AUTHORED-BY GPT 6.2 Astra (Codex)
import {
  type ProjectDocumentData,
  parseProjectDocumentTtl,
  serializeProjectDocument,
} from "@jeswr/solid-creative-assets";
import { isAuxiliaryResource, type ReadResult } from "@jeswr/storage-client";
import { conflict, missing, ProjectDirectory, safeResource, validator } from "./document-layout.js";
import { fail, MediaFailure, type Result, run, toError } from "./errors.js";
import { createExposureGate } from "./exposure-gate.js";
import {
  baseType,
  DESCRIPTION_ACCEPT,
  DESCRIPTION_TYPES,
  normaliseDescription,
  sha256Hex,
} from "./io.js";
import type { MediaStoreOptions } from "./types.js";

const JSON_TYPE = "application/json";
const CLASS = "https://schema.org/CreativeWork";
const JSON_LIMIT = 2 * 1024 * 1024;
const RDF_LIMIT = 1024 * 1024;
// JSON escaping a saved pair costs at most six bytes per original byte.
const JOURNAL_LIMIT = 6 * (JSON_LIMIT + RDF_LIMIT) + 4096;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const hash = (s: string) => sha256Hex(encoder.encode(s));

export type ProjectDescription = ProjectDocumentData;
export interface ProjectDocumentOptions
  extends Pick<
    MediaStoreOptions<unknown, unknown>,
    "storage" | "typeIndex" | "exposure" | "allowUnknownExposureFor"
  > {
  libraryUrl: string;
}
export interface ProjectVersion {
  descriptionEtag: string;
  contentEtag: string;
}
export interface ProjectKey {
  readonly key: string;
}
export interface ProjectSummary extends ProjectKey {
  descriptionUrl: string;
  contentUrl: string;
  description: ProjectDescription;
  version: ProjectVersion;
}
export type ProjectListItem =
  | ({ state: "ok" } & ProjectSummary)
  | { state: "pending" | "damaged"; key: string };

export interface ProjectDocument extends ProjectSummary {
  content: Record<string, unknown>;
}
export interface PutProjectDocument {
  localId: string;
  name: string;
  hasPart: readonly string[];
  dateCreated: Date;
  dateModified: Date;
  schemaVersion?: string;
  /** UTF-8 JSON object text, preserved verbatim. */
  json: string;
  /** Absent for create. Pass both validators from the last read for a replacement. */
  ifMatch?: ProjectVersion;
  signal?: AbortSignal;
}
export interface ProjectDocumentStore {
  put(input: PutProjectDocument): Promise<Result<ProjectSummary>>;
  get(id: string | ProjectKey, signal?: AbortSignal): Promise<Result<ProjectDocument>>;
  list(signal?: AbortSignal): Promise<Result<ProjectListItem[]>>;
  recover(id: string | ProjectKey, signal?: AbortSignal): Promise<Result<void>>;
  /** Alias for recover when abandoning the previous operation. */
  abandon: ProjectDocumentStore["recover"];
  delete(
    id: string | ProjectKey,
    options?: { ifMatch?: ProjectVersion; signal?: AbortSignal },
  ): Promise<Result<void>>;
}

function objectJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    /* Invalid JSON and non-objects have the same public result. */
  }
  throw fail("failed", "invalid-input");
}
async function keyOf(root: string, id: string | ProjectKey): Promise<string> {
  if (typeof id === "string" && id.length && !/[\uD800-\uDFFF]/u.test(id))
    return hash(JSON.stringify([root, id]));
  if (
    typeof id === "object" &&
    id !== null &&
    typeof id.key === "string" &&
    /^[a-f0-9]{64}$/.test(id.key)
  )
    return id.key;
  throw fail("failed", "invalid-input");
}
function version(v: unknown): ProjectVersion {
  if (!v || typeof v !== "object" || !("descriptionEtag" in v) || !("contentEtag" in v))
    throw fail("failed", "invalid-input");
  return { descriptionEtag: validator(v.descriptionEtag), contentEtag: validator(v.contentEtag) };
}
function sameVersion(a: ProjectVersion | null, b: ProjectVersion | null) {
  return a?.descriptionEtag === b?.descriptionEtag && a?.contentEtag === b?.contentEtag;
}
function parts(
  root: string,
  iris: readonly string[],
  reason: "out-of-scope" | "description-invalid",
) {
  for (const iri of iris) {
    if (
      typeof iri !== "string" ||
      !safeResource(root, iri.split("#", 1)[0] as string) ||
      new URL(iri).href !== iri ||
      /[\s\p{Cc}\\]|%(?![a-f\d]{2})|#.*#/iu.test(iri)
    )
      throw fail("failed", reason);
  }
}
function requiredFields(d: ProjectDescription, reason: "invalid-input" | "description-invalid") {
  if (
    typeof d.name !== "string" ||
    !d.name.trim() ||
    (d.schemaVersion !== undefined && typeof d.schemaVersion !== "string") ||
    !(d.dateCreated instanceof Date) ||
    !Number.isFinite(d.dateCreated.getTime()) ||
    !(d.dateModified instanceof Date) ||
    !Number.isFinite(d.dateModified.getTime())
  )
    throw fail("failed", reason);
}

// Save only the approved model, at a neutral subject, plus the exact JSON bytes.
interface Snapshot {
  rdf: string;
  json: string;
}
function modelValues(data: ProjectDocumentData) {
  return JSON.stringify([
    data.name,
    data.dateCreated,
    data.dateModified,
    data.schemaVersion,
    data.contentUrl,
    data.encodingFormat,
    data.creator,
    data.additionalType,
    [...(data.hasPart ?? [])].sort(),
  ]);
}
async function matchesBuilt(url: string, actual: ProjectDocumentData, turtle: string) {
  // The expected Turtle was just built by the approved model (including its text normalisation).
  const expected = (await parseProjectDocumentTtl(url, turtle)) as ProjectDocumentData;
  return modelValues(actual) === modelValues(expected);
}
interface Intent {
  nonce: string;
  prepared: boolean;
  target: string; // SHA-256 of the requested replacement, or "delete"
  base: ProjectVersion | null;
  snapshot?: Snapshot;
  contentUrl?: string;
}
const namesFor = (key: string) => ({
  rdf: `${key}.ttl`,
  json: `${key}.json`,
  intent: `${key}.txn`,
});

/** Open over the library URL returned by the caller's media store. Opening performs no I/O. */
export function openProjectDocumentStore(
  options: ProjectDocumentOptions,
): Result<ProjectDocumentStore> {
  try {
    const { storage, libraryUrl: lib, typeIndex } = options;
    if (
      !safeResource(storage.root, lib) ||
      (storage.protocol === "solid" && !lib.endsWith("/")) ||
      typeof typeIndex?.register !== "function" ||
      typeof typeIndex.findAll !== "function"
    )
      throw fail("failed", "invalid-input");
    const { requireNotExposed } = createExposureGate({ ...options, exposureTtlMs: 0 });
    async function directory(write: boolean, create: boolean, signal?: AbortSignal) {
      const library = new ProjectDirectory(storage, lib, signal);
      if (write) await requireNotExposed(lib, signal);
      let url = await library.lookup("projects");
      if (!url && create) {
        const hint =
          storage.protocol === "lws"
            ? await typeIndex.register(CLASS, { container: lib }, { index: "private", signal })
            : undefined;
        try {
          url = await library.create("projects", null, { kind: "container", links: hint?.links });
        } catch (cause) {
          const error = toError(cause, signal);
          if (error.kind !== "conflict" || error.orphans) throw cause;
          url = await library.lookup("projects");
          if (!url) throw cause;
        }
      }
      if (!url) return undefined;
      if (write) await requireNotExposed(url, signal);
      if (create && storage.protocol === "solid") {
        const locations = await typeIndex.findAll([CLASS], { sources: ["private"], signal });
        if (!locations.get(CLASS)?.includes(url))
          await typeIndex.register(CLASS, { container: url }, { index: "private", signal });
      }
      return new ProjectDirectory(storage, url, signal);
    }

    function checkResource(dir: ProjectDirectory, url: string, response: ReadResult) {
      if (storage.protocol === "lws" && response.parent !== null && response.parent !== dir.parent)
        throw fail("failed", "out-of-scope");
      if (
        response.url !== url ||
        response.kind !== "resource" ||
        isAuxiliaryResource(url, response)
      )
        throw fail("failed", "out-of-scope");
    }

    function checkType(response: ReadResult, rdf: boolean) {
      const type = baseType(response.contentType ?? "");
      if (!(rdf ? DESCRIPTION_TYPES.has(type) : type === JSON_TYPE))
        throw fail("unsupported", "type-mismatch");
      return type;
    }

    async function read(
      dir: ProjectDirectory,
      url: string,
      rdf: boolean,
      maxBytes = rdf ? RDF_LIMIT : JSON_LIMIT,
    ) {
      const response = await storage.read(url, {
        signal: dir.signal,
        // JSON and journal HEADs use the server's default representation too.
        accept: rdf ? DESCRIPTION_ACCEPT : "*/*",
        maxBytes,
      });
      checkResource(dir, url, response);
      const type = checkType(response, rdf);
      const bytes = await response.bytes();
      let text: string;
      try {
        text = decoder.decode(bytes);
      } catch {
        throw fail("failed", "invalid-input");
      }
      return { text, type, etag: validator(response.etag) };
    }

    async function description(url: string, body: string, type: string, contentUrl: string) {
      const data = await parseProjectDocumentTtl(url, body, type).catch(() => undefined);
      if (!data || data.encodingFormat !== JSON_TYPE || data.contentUrl !== contentUrl)
        throw fail("failed", "description-invalid");
      requiredFields(data, "description-invalid");
      parts(storage.root, data.hasPart ?? [], "description-invalid");
      if (data.hasPart) data.hasPart.sort();
      return data;
    }

    async function build(url: string, data: ProjectDocumentData, contentUrl: string) {
      return normaliseDescription(
        await serializeProjectDocument(url, { ...data, contentUrl }),
        RDF_LIMIT,
      ).body;
    }

    async function readDescription(dir: ProjectDirectory, url: string, contentUrl: string) {
      const rdf = await read(dir, url, true);
      return {
        description: await description(url, rdf.text, rdf.type, contentUrl),
        descriptionEtag: rdf.etag,
      };
    }

    async function summary(dir: ProjectDirectory, key: string, files: Map<string, string>) {
      const names = namesFor(key);
      const descriptionUrl = files.get(names.rdf);
      if (!descriptionUrl) throw fail("not-found", "not-a-document");
      const contentUrl = files.get(names.json);
      if (!contentUrl) throw fail("failed", "description-invalid");
      return {
        key,
        descriptionUrl,
        contentUrl,
        ...(await readDescription(dir, descriptionUrl, contentUrl)),
      };
    }

    async function load(
      dir: ProjectDirectory,
      key: string,
      files: Map<string, string>,
      heldIntent?: string,
    ) {
      const names = namesFor(key);
      if (files.get(names.intent) !== heldIntent) throw fail("conflict", "description-pending");
      const { descriptionEtag, ...item } = await summary(dir, key, files);
      const json = await read(dir, item.contentUrl, false);
      const content = objectJson(json.text);
      const after = await dir.entries(Object.values(names));
      if (after.get(names.intent) !== heldIntent) throw fail("conflict", "description-pending");
      if (after.get(names.rdf) !== item.descriptionUrl || after.get(names.json) !== item.contentUrl)
        throw conflict();
      const check = await storage.read(item.descriptionUrl, {
        accept: DESCRIPTION_ACCEPT,
        ifNoneMatch: descriptionEtag,
        signal: dir.signal,
        maxBytes: RDF_LIMIT,
      });
      await check.body?.cancel();
      if (check.status !== 304 && check.etag !== descriptionEtag) throw conflict();
      return {
        document: { ...item, content, version: { descriptionEtag, contentEtag: json.etag } },
        json: json.text,
      };
    }

    function parseIntent(text: string): Intent {
      const data = objectJson(text);
      if (
        typeof data.nonce !== "string" ||
        typeof data.target !== "string" ||
        typeof data.prepared !== "boolean"
      )
        throw fail("failed", "invalid-input");
      let base: ProjectVersion | null;
      try {
        base = data.base === null ? null : version(data.base);
      } catch {
        throw fail("failed", "invalid-input");
      }
      if (data.target === "delete" && !base) throw fail("failed", "invalid-input");
      let snapshot: Snapshot | undefined;
      if (data.snapshot !== undefined) {
        const saved = data.snapshot;
        if (
          !base ||
          !saved ||
          typeof saved !== "object" ||
          !("rdf" in saved) ||
          typeof saved.rdf !== "string" ||
          !("json" in saved) ||
          typeof saved.json !== "string" ||
          encoder.encode(saved.rdf).length > RDF_LIMIT ||
          encoder.encode(saved.json).length > JSON_LIMIT
        )
          throw fail("failed", "invalid-input");
        snapshot = { rdf: saved.rdf, json: saved.json };
      }
      return {
        nonce: data.nonce,
        prepared: data.prepared,
        target: data.target,
        base,
        snapshot,
        contentUrl: typeof data.contentUrl === "string" ? data.contentUrl : undefined,
      };
    }
    async function backupAllowed(dir: ProjectDirectory) {
      try {
        await requireNotExposed(lib, dir.signal);
        await requireNotExposed(dir.parent, dir.signal);
        return true;
      } catch (cause) {
        if (toError(cause, dir.signal).kind === "exposed") return false;
        throw cause;
      }
    }

    async function readIntent(dir: ProjectDirectory, url: string) {
      const record = await read(dir, url, false, JOURNAL_LIMIT);
      return { url, etag: record.etag, data: parseIntent(record.text) };
    }
    async function intent(dir: ProjectDirectory, key: string) {
      const url = await dir.lookup(namesFor(key).intent);
      return url ? readIntent(dir, url) : undefined;
    }

    // A fresh reservation must pass the preconditions *under* the lock. The separate prepared
    // phase lets a client resume after a crash without mistaking an unchecked reservation
    // for permission to adopt an occupied name or to overwrite either half of a newer pair.
    async function acquire(
      dir: ProjectDirectory,
      key: string,
      target: string,
      base: ProjectVersion | null,
      existing: Awaited<ReturnType<typeof intent>>,
      contentUrl?: string,
    ) {
      const names = namesFor(key);
      let lock = existing;
      if (!lock) {
        const record: Intent = {
          nonce: crypto.randomUUID(),
          prepared: false,
          target,
          base,
          contentUrl,
        };
        const url = await dir.create(names.intent, JSON.stringify(record), {
          contentType: JSON_TYPE,
        });
        lock = await readIntent(dir, url);
        if (lock.data.nonce !== record.nonce) throw conflict();
      }
      if (lock.data.target !== target || !sameVersion(lock.data.base, base)) throw conflict();
      // Delete stays available after exposure changes. Never copy a private payload
      // into a new journal when the write gate would refuse that container.
      const backup = target !== "delete" || (await backupAllowed(dir));
      let snapshot = backup ? lock.data.snapshot : undefined;
      if (!lock.data.prepared) {
        try {
          const files = await dir.entries(Object.values(names));
          if (base) {
            if (!files.has(names.rdf)) throw conflict();
            const current = await load(dir, key, files, lock.url);
            if (!sameVersion(current.document.version, base)) throw conflict();
            if (backup)
              snapshot = {
                json: current.json,
                rdf: await build(storage.root, current.document.description, storage.root),
              };
          } else if (files.has(names.json) || files.has(names.rdf)) throw conflict();
        } catch (cause) {
          await drop(dir, names.intent, lock.url, lock.etag);
          throw cause;
        }
      }
      return claim(dir, lock, { ...lock.data, snapshot });
    }

    async function claim(dir: ProjectDirectory, lock: { url: string; etag: string }, data: Intent) {
      const next = { ...data, nonce: crypto.randomUUID(), prepared: true };
      await replace(dir, lock.url, JSON.stringify(next), JSON_TYPE, lock.etag);
      const prepared = await readIntent(dir, lock.url);
      if (!prepared.data.prepared || prepared.data.nonce !== next.nonce) throw conflict();
      return prepared;
    }

    async function drop(dir: ProjectDirectory, name: string, url: string, etag: string) {
      await missing(storage.delete(url, { ifMatch: etag, signal: dir.signal }));
      await dir.unlink(name, url);
    }

    async function replace(
      dir: ProjectDirectory,
      url: string,
      body: string,
      contentType: string,
      ifMatch: string,
    ) {
      const written = await storage.write(url, body, { contentType, ifMatch, signal: dir.signal });
      if (written.created) {
        if (written.etagSource === "response" && written.etag !== null) {
          await storage.delete(url, { ifMatch: validator(written.etag), signal: dir.signal });
        }
        throw conflict();
      }
      return written;
    }

    // An identical call can be resuming this operation on another device. In particular a
    // late retry of a create must not re-create a resource after a completed delete.
    async function requireIntent(dir: ProjectDirectory, lock: { url: string; etag: string }) {
      const current = await missing(
        storage.head(lock.url, { signal: dir.signal, revalidate: true }),
      );
      if (current?.etag !== lock.etag) throw conflict();
    }

    async function writePart(
      dir: ProjectDirectory,
      lock: { url: string; etag: string },
      name: string,
      body: string | ((url: string) => Promise<string>),
      etag: string | undefined,
    ): Promise<{ url: string; previous?: { body: string; writtenEtag: string | null } }> {
      const rdf = typeof body === "function";
      const type = rdf ? "text/turtle" : JSON_TYPE;
      const url = await dir.lookup(name);
      if (!url) {
        if (etag !== undefined) throw conflict();
        await requireIntent(dir, lock);
        return { url: await dir.create(name, body, { contentType: type }) };
      }
      const current = await read(dir, url, rdf);
      const target = rdf ? await body(url) : body;
      if (current.text === target) return { url }; // acknowledgement lost, or an unchanged half
      if (etag !== current.etag) {
        if (rdf) {
          const parsed = await parseProjectDocumentTtl(url, current.text, current.type).catch(
            () => undefined,
          );
          if (parsed && (await matchesBuilt(url, parsed, target))) return { url };
        }
        throw conflict();
      }
      await requireIntent(dir, lock);
      const written = await replace(dir, url, target, type, etag);
      return {
        url,
        previous: {
          body: current.text,
          writtenEtag: written.etagSource === "response" ? written.etag : null,
        },
      };
    }

    async function put(input: PutProjectDocument): Promise<ProjectSummary> {
      if (!input) throw fail("failed", "invalid-input");
      const { localId, json, name, dateCreated, dateModified, schemaVersion, signal } = input;
      if (typeof localId !== "string" || typeof json !== "string")
        throw fail("failed", "invalid-input");
      if (json.length > JSON_LIMIT || encoder.encode(json).length > JSON_LIMIT)
        throw fail("too-large", "bytes-too-large");
      if (/[\uD800-\uDFFF]/u.test(json)) throw fail("failed", "invalid-input");
      objectJson(json);
      if (!Array.isArray(input.hasPart)) throw fail("failed", "invalid-input");
      parts(storage.root, input.hasPart, "out-of-scope");
      const members = [...new Set<string>(input.hasPart)].sort();
      requiredFields({ name, dateCreated, dateModified, schemaVersion }, "invalid-input");
      const data = {
        name,
        hasPart: members,
        dateCreated: new Date(dateCreated.getTime()),
        dateModified: new Date(dateModified.getTime()),
        schemaVersion,
        encodingFormat: JSON_TYPE,
      };
      const base = input.ifMatch === undefined ? null : version(input.ifMatch);
      const key = await keyOf(storage.root, localId);
      const names = namesFor(key);
      // Validate the model and its size before the first pod mutation, including on LWS.
      let normalized: ProjectDescription;
      try {
        const turtle = await build(storage.root, data, storage.root);
        normalized = await description(storage.root, turtle, "text/turtle", storage.root);
      } catch (cause) {
        if (cause instanceof MediaFailure && cause.error.kind === "too-large") throw cause;
        throw fail("failed", "invalid-input");
      }
      const target = await hash(JSON.stringify([modelValues(normalized), json]));
      const dir = await directory(true, base === null, signal);
      if (!dir) throw conflict();
      const pending = await intent(dir, key);
      const lock = await acquire(dir, key, target, base, pending);
      const previous = lock.data.snapshot && (await savedDescription(lock.data.snapshot));
      const merged = {
        ...previous,
        ...normalized,
        schemaVersion: normalized.schemaVersion,
        hasPart: normalized.hasPart,
      };
      let content: Awaited<ReturnType<typeof writePart>> | undefined;
      let descriptionUrl: string;
      try {
        content = await writePart(dir, lock, names.json, json, base?.contentEtag);
        const url = content.url;
        descriptionUrl = (
          await writePart(
            dir,
            lock,
            names.rdf,
            (doc) => build(doc, merged, url),
            base?.descriptionEtag,
          )
        ).url;
      } catch (cause) {
        // A definitive rejection of a fresh update leaves the competing version intact. Undo
        // our first write only under its own response ETag. Ambiguous outcomes remain resumable.
        const { kind } = toError(cause, signal);
        if (base && !pending && (kind === "conflict" || kind === "forbidden")) {
          await requireIntent(dir, lock);
          if (content?.previous) {
            if (
              content.previous.writtenEtag === null ||
              (await dir.lookup(names.json)) !== content.url
            )
              throw cause;
            await replace(
              dir,
              content.url,
              content.previous.body,
              JSON_TYPE,
              validator(content.previous.writtenEtag),
            );
          }
          await drop(dir, names.intent, lock.url, lock.etag);
        }
        throw cause;
      }
      const contentUrl = content.url;
      const rdf = await read(dir, descriptionUrl, true);
      const result = await description(descriptionUrl, rdf.text, rdf.type, contentUrl).catch(() => {
        throw fail("conflict", "verification-failed");
      });
      const body = await read(dir, contentUrl, false);
      if (body.text !== json || modelValues(result) !== modelValues({ ...merged, contentUrl }))
        throw fail("conflict", "verification-failed");
      await drop(dir, names.intent, lock.url, lock.etag);
      return {
        key,
        descriptionUrl,
        contentUrl,
        description: result,
        version: { descriptionEtag: rdf.etag, contentEtag: body.etag },
      };
    }

    async function savedDescription(snapshot: Snapshot) {
      objectJson(snapshot.json);
      return description(storage.root, snapshot.rdf, "text/turtle", storage.root);
    }

    async function removeOrphan(dir: ProjectDirectory, key: string, files: Map<string, string>) {
      const names = namesFor(key);
      const url = files.get(names.json);
      if (!url || files.has(names.rdf)) return;
      // Reserve the name before removing a sole JSON file. Another create or recovery
      // may have completed since the listing, including on an LWS with new bindings.
      const record: Intent = {
        target: "orphan",
        nonce: crypto.randomUUID(),
        prepared: true,
        base: null,
      };
      const journal = await dir.create(names.intent, JSON.stringify(record), {
        contentType: JSON_TYPE,
      });
      const lock = await readIntent(dir, journal);
      if (lock.data.nonce !== record.nonce) throw conflict();
      await cleanOrphan(dir, key, url, lock);
    }

    async function cleanOrphan(
      dir: ProjectDirectory,
      key: string,
      url: string | undefined,
      lock: { url: string; etag: string },
    ) {
      const names = namesFor(key);
      const current = await dir.entries(Object.values(names));
      if (url && current.get(names.json) === url && !current.has(names.rdf)) {
        const head = await storage.head(url, { signal: dir.signal, revalidate: true });
        checkResource(dir, url, head);
        await requireIntent(dir, lock);
        await drop(dir, names.json, url, validator(head.etag));
      }
      await drop(dir, names.intent, lock.url, lock.etag);
    }

    async function observed(dir: ProjectDirectory, url: string | undefined, rdf: boolean) {
      if (!url) return undefined;
      const response = rdf
        ? await storage.read(url, { signal: dir.signal, accept: DESCRIPTION_ACCEPT })
        : await storage.head(url, { signal: dir.signal, revalidate: true });
      await response.body?.cancel();
      checkResource(dir, url, response);
      return { url, etag: validator(response.etag) };
    }

    async function recover(id: string | ProjectKey, signal?: AbortSignal) {
      const key = await keyOf(storage.root, id);
      const names = namesFor(key);
      const dir = await directory(false, false, signal);
      if (!dir) return;
      const files = await dir.entries(Object.values(names));
      const url = files.get(names.intent);
      if (!url) return removeOrphan(dir, key, files);

      // An unreadable reservation authorizes no data edits. Discard only that revision.
      const head = await storage.head(url, { signal, revalidate: true });
      checkResource(dir, url, head);
      let pending: Awaited<ReturnType<typeof readIntent>>;
      try {
        pending = await readIntent(dir, url);
      } catch (cause) {
        const { reason } = toError(cause, signal);
        if (
          !["type-mismatch", "invalid-input", "no-validator", "payload-too-large"].includes(reason)
        )
          throw cause;
        await drop(dir, names.intent, url, validator(head.etag));
        return;
      }
      if (!pending.data.prepared) return drop(dir, names.intent, url, pending.etag);
      // Validate a purported backup before using it to repair either file. An
      // untrusted or older journal without a usable preimage can only be released.
      let baseModel: ProjectDocumentData | undefined;
      if (pending.data.snapshot) {
        try {
          baseModel = await savedDescription(pending.data.snapshot);
        } catch {
          return drop(dir, names.intent, url, pending.etag);
        }
      }
      if (baseModel) {
        await requireNotExposed(lib, signal);
        await requireNotExposed(dir.parent, signal);
      }
      return recoverPrepared(dir, key, pending, baseModel);
    }

    async function inspectForRecovery<T>(
      op: Promise<T>,
      signal?: AbortSignal,
    ): Promise<T | undefined> {
      try {
        return await op;
      } catch (cause) {
        const { reason } = toError(cause, signal);
        if (
          ["description-invalid", "invalid-input", "type-mismatch", "payload-too-large"].includes(
            reason,
          )
        )
          return undefined;
        throw cause;
      }
    }

    async function recoverPrepared(
      dir: ProjectDirectory,
      key: string,
      pending: Awaited<ReturnType<typeof readIntent>>,
      baseModel?: ProjectDocumentData,
    ) {
      const names = namesFor(key);
      let lock = await claim(dir, pending, pending.data);
      const current = await dir.entries(Object.values(names));
      // Pin the repair preconditions before inspecting the pair.
      const json = await observed(dir, current.get(names.json), false);
      const rdf = await observed(dir, current.get(names.rdf), true);

      async function guardMember(name: string, member?: { url: string }) {
        if ((await dir.lookup(name)) !== member?.url) throw conflict();
        await requireIntent(dir, lock);
      }
      const pair =
        json && rdf && (await inspectForRecovery(load(dir, key, current, lock.url), dir.signal));
      // A rollback resumes only if its JSON reached the base but the RDF still
      // needs restoring. Otherwise respect a valid pair left by another editor.
      const needsRdf =
        lock.data.target === "rollback" &&
        pair &&
        pair.json === lock.data.snapshot?.json &&
        modelValues(pair.document.description) !==
          modelValues({ ...baseModel, contentUrl: pair.document.contentUrl });
      const consistent = pair && !needsRdf;
      if (!consistent && !(lock.data.target === "delete" && !json && !rdf)) {
        const snapshot = lock.data.snapshot;
        if (baseModel && snapshot) {
          // Persist the rollback decision: restoring JSON can temporarily make the
          // damaged pair parse, even though its description still belongs to the update.
          lock = await claim(dir, lock, { ...lock.data, target: "rollback" });
          const data = baseModel;
          await guardMember(names.json, json);
          let contentUrl: string;
          if (json) {
            await replace(dir, json.url, snapshot.json, JSON_TYPE, json.etag);
            contentUrl = json.url;
          } else
            contentUrl = await dir.create(names.json, snapshot.json, { contentType: JSON_TYPE });
          await guardMember(names.rdf, rdf);
          if (rdf) {
            await replace(
              dir,
              rdf.url,
              await build(rdf.url, data, contentUrl),
              "text/turtle",
              rdf.etag,
            );
          } else
            await dir.create(names.rdf, (doc) => build(doc, data, contentUrl), {
              contentType: "text/turtle",
            });
          const restored = await load(dir, key, await dir.entries(Object.values(names)), lock.url);
          if (
            restored.json !== snapshot.json ||
            modelValues(restored.document.description) !== modelValues({ ...data, contentUrl })
          )
            throw fail("conflict", "verification-failed");
        } else if (lock.data.target === "delete" && !json && rdf) {
          // A delete in an exposed container saved no payload. Finish it only
          // when the remaining description is still the revision and sibling
          // the original delete validated. A forged or stale intent just expires.
          const pointer = lock.data.contentUrl;
          if (
            validDeletePointer(dir, names.json, pointer) &&
            rdf.etag === lock.data.base?.descriptionEtag
          ) {
            const remaining = await inspectForRecovery(
              readDescription(dir, rdf.url, pointer),
              dir.signal,
            );
            if (remaining?.descriptionEtag === rdf.etag) {
              await guardMember(names.rdf, rdf);
              await drop(dir, names.rdf, rdf.url, rdf.etag);
            }
          }
        } else if (!lock.data.base) {
          if (json) {
            await guardMember(names.json, json);
            await drop(dir, names.json, json.url, json.etag);
          }
          if (rdf) {
            await guardMember(names.rdf, rdf);
            await drop(dir, names.rdf, rdf.url, rdf.etag);
          }
        }
      }
      await drop(dir, names.intent, lock.url, lock.etag);
    }

    function validDeletePointer(dir: ProjectDirectory, name: string, url?: string): url is string {
      return (
        !!url &&
        safeResource(storage.root, url) &&
        (storage.protocol !== "solid" || url === dir.parent + name)
      );
    }

    async function remove(
      id: string | ProjectKey,
      expected: ProjectVersion | undefined,
      signal?: AbortSignal,
    ) {
      const key = await keyOf(storage.root, id);
      const base = expected === undefined ? undefined : version(expected);
      const dir = await directory(false, false, signal);
      if (!dir) return;
      const names = namesFor(key);
      const initial = await dir.entries(Object.values(names));
      const journal = initial.get(names.intent);
      const pending = journal ? await readIntent(dir, journal) : undefined;
      if (pending?.data.target === "orphan" && !initial.has(names.rdf) && !base) {
        const held = await claim(dir, pending, pending.data);
        await cleanOrphan(dir, key, initial.get(names.json), held);
        return;
      }
      let before: Pick<Intent, "target" | "base" | "contentUrl"> | undefined = pending?.data;
      if (!before) {
        if (!initial.has(names.rdf)) {
          if (initial.has(names.json) && base) throw conflict();
          await removeOrphan(dir, key, initial);
          return;
        }
        const { document: current } = await load(dir, key, initial);
        before = {
          target: "delete",
          base: current.version,
          contentUrl: current.contentUrl,
        };
      }
      if (before.target !== "delete" || !before.base || (base && !sameVersion(base, before.base)))
        throw conflict();
      if (!validDeletePointer(dir, names.json, before.contentUrl))
        throw fail("failed", "out-of-scope");
      const lock = await acquire(dir, key, "delete", before.base, pending, before.contentUrl);
      const deletion = before.base;
      const files = await dir.entries(Object.values(names));
      const contentUrl = files.get(names.json);
      const descriptionUrl = files.get(names.rdf);
      if (contentUrl && (!descriptionUrl || contentUrl !== lock.data.contentUrl)) throw conflict();
      if (descriptionUrl) {
        const rdf = await read(dir, descriptionUrl, true);
        if (rdf.etag !== deletion.descriptionEtag || !lock.data.contentUrl) throw conflict();
        await description(descriptionUrl, rdf.text, rdf.type, lock.data.contentUrl);
        if (contentUrl) {
          const json = await read(dir, contentUrl, false);
          if (json.etag !== deletion.contentEtag) throw conflict();
          objectJson(json.text);
          await requireIntent(dir, lock);
          await drop(dir, names.json, contentUrl, json.etag);
        }
        await requireIntent(dir, lock);
        await drop(dir, names.rdf, descriptionUrl, rdf.etag);
      }
      await drop(dir, names.intent, lock.url, lock.etag);
    }

    const recoverResult: ProjectDocumentStore["recover"] = (id, signal) =>
      run(signal, () => recover(id, signal));

    return {
      ok: true,
      value: {
        put: (input) => run(input?.signal, () => put(input)),
        get: (id, signal) =>
          run(signal, async () => {
            const key = await keyOf(storage.root, id);
            const dir = await directory(false, false, signal);
            if (!dir) throw fail("not-found", "not-a-document");
            return (await load(dir, key, await dir.entries(Object.values(namesFor(key))))).document;
          }),
        list: (signal) =>
          run(signal, async () => {
            const dir = await directory(false, false, signal);
            if (!dir) return [];
            const damaged = new Set<string>();
            const files = await dir.entries(undefined, damaged);
            const keys = new Set<string>();
            for (const name of [...files.keys(), ...damaged]) {
              const match = /^([a-f0-9]{64})\.(?:ttl|json|txn)$/.exec(name);
              if (match) keys.add(match[1] as string);
            }
            const items: ProjectListItem[] = [];
            for (const key of keys) {
              if (Object.values(namesFor(key)).some((name) => damaged.has(name))) {
                items.push({ state: "damaged", key });
                continue;
              }
              if (files.has(namesFor(key).intent)) {
                items.push({ state: "pending", key });
                continue;
              }
              try {
                const { descriptionEtag, ...item } = await summary(dir, key, files);
                const head = await storage.head(item.contentUrl, { signal, revalidate: true });
                checkResource(dir, item.contentUrl, head);
                checkType(head, false);
                if (head.contentLength != null && head.contentLength > JSON_LIMIT)
                  throw fail("too-large", "bytes-too-large");
                items.push({
                  state: "ok",
                  ...item,
                  version: { descriptionEtag, contentEtag: validator(head.etag) },
                });
              } catch (cause) {
                const error = toError(cause, signal);
                if (error.reason === "aborted" || error.kind === "offline") throw cause;
                items.push({ state: "damaged", key });
              }
            }
            return items;
          }),
        recover: recoverResult,
        abandon: recoverResult,
        delete: (id, opts) => run(opts?.signal, () => remove(id, opts?.ifMatch, opts?.signal)),
      },
    };
  } catch (cause) {
    return { ok: false, error: toError(cause, undefined) };
  }
}
