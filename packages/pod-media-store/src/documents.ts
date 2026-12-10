// AUTHORED-BY Codex GPT-6
import { isAuxiliaryResource } from "@jeswr/storage-client";
import { conflict, missing, ProjectDirectory, safeResource, validator } from "./document-layout.js";
import { fail, type Result, run, toError } from "./errors.js";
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
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const hash = (s: string) => sha256Hex(encoder.encode(s));

/** Structural subset accepted by the creative-assets project facade. */
export interface ProjectDescription {
  name?: string;
  hasPart?: string[];
  dateCreated?: Date;
  dateModified?: Date;
  schemaVersion?: string;
  contentUrl?: string;
  encodingFormat?: string;
}
export interface ProjectDocumentOptions
  extends Pick<
    MediaStoreOptions<unknown, unknown>,
    "storage" | "typeIndex" | "exposure" | "allowUnknownExposureFor"
  > {
  libraryUrl: string;
  serializeProjectDocument(url: string, data: ProjectDescription): Promise<string>;
  parseProjectDocumentTtl(
    url: string,
    body: string,
    type: string,
  ): Promise<ProjectDescription | undefined>;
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
  list(signal?: AbortSignal): Promise<Result<ProjectSummary[]>>;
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
async function keyOf(id: string | ProjectKey): Promise<string> {
  if (typeof id === "string" && id.length && !/[\uD800-\uDFFF]/u.test(id)) return hash(id);
  if (
    typeof id === "object" &&
    id !== null &&
    typeof id.key === "string" &&
    /^[a-f0-9]{64}$/.test(id.key)
  )
    return id.key;
  throw fail("failed", "invalid-input");
}
function version(v: ProjectVersion): ProjectVersion {
  return { descriptionEtag: validator(v.descriptionEtag), contentEtag: validator(v.contentEtag) };
}
function sameVersion(a: ProjectVersion | null, b: ProjectVersion | null) {
  return a?.descriptionEtag === b?.descriptionEtag && a?.contentEtag === b?.contentEtag;
}
function parts(root: string, iris: readonly string[]) {
  for (const iri of iris) {
    if (
      typeof iri !== "string" ||
      !safeResource(root, iri.split("#", 1)[0] as string) ||
      new URL(iri).href !== iri ||
      /[\s\p{Cc}\\]|%(?![a-f\d]{2})|#.*#/iu.test(iri)
    )
      throw fail("failed", "out-of-scope");
  }
}
function requiredFields(d: ProjectDescription) {
  if (
    !d.name?.trim() ||
    !(d.dateCreated instanceof Date) ||
    !Number.isFinite(d.dateCreated.getTime()) ||
    !(d.dateModified instanceof Date) ||
    !Number.isFinite(d.dateModified.getTime())
  )
    throw fail("failed", "description-invalid");
}

interface Intent {
  nonce: string;
  prepared: boolean;
  target: string; // SHA-256 of the requested replacement, or "delete"
  base: ProjectVersion | null;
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
    const {
      storage,
      libraryUrl: lib,
      typeIndex,
      serializeProjectDocument,
      parseProjectDocumentTtl,
    } = options;
    if (
      !safeResource(storage.root, lib) ||
      (storage.protocol === "solid" && !lib.endsWith("/")) ||
      typeof typeIndex?.register !== "function" ||
      typeof serializeProjectDocument !== "function" ||
      typeof parseProjectDocumentTtl !== "function"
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
      if (create && storage.protocol === "solid")
        await typeIndex.register(CLASS, { container: url }, { index: "private", signal });
      return new ProjectDirectory(storage, url, signal);
    }

    async function read(dir: ProjectDirectory, url: string, rdf: boolean) {
      const response = await storage.read(url, {
        signal: dir.signal,
        accept: rdf ? DESCRIPTION_ACCEPT : JSON_TYPE,
        maxBytes: rdf ? RDF_LIMIT : JSON_LIMIT,
      });
      if (storage.protocol === "lws" && response.parent !== null && response.parent !== dir.parent)
        throw fail("failed", "out-of-scope");
      const type = baseType(response.contentType ?? "");
      if (
        response.url !== url ||
        response.kind !== "resource" ||
        isAuxiliaryResource(url, response) ||
        !(rdf ? DESCRIPTION_TYPES.has(type) : type === JSON_TYPE)
      )
        throw fail("unsupported", "type-mismatch");
      return { text: decoder.decode(await response.bytes()), type, etag: validator(response.etag) };
    }

    async function description(url: string, body: string, type: string, contentUrl: string) {
      const data = await parseProjectDocumentTtl(url, body, type);
      if (!data || data.encodingFormat !== JSON_TYPE || data.contentUrl !== contentUrl)
        throw fail("failed", "description-invalid");
      requiredFields(data);
      parts(storage.root, data.hasPart ?? []);
      return data;
    }

    async function load(
      dir: ProjectDirectory,
      key: string,
      heldIntent?: string,
    ): Promise<ProjectDocument> {
      const names = namesFor(key);
      const files = await dir.entries(Object.values(names));
      if (files.get(names.intent) !== heldIntent) throw conflict();
      const descriptionUrl = files.get(names.rdf);
      if (!descriptionUrl) throw fail("not-found", "not-a-document");
      const contentUrl = files.get(names.json);
      if (!contentUrl) throw fail("failed", "description-invalid");
      const rdf = await read(dir, descriptionUrl, true);
      const data = await description(descriptionUrl, rdf.text, rdf.type, contentUrl);
      const json = await read(dir, contentUrl, false);
      const content = objectJson(json.text);
      const after = await dir.entries(Object.values(names));
      if (
        after.get(names.intent) !== heldIntent ||
        after.get(names.rdf) !== descriptionUrl ||
        after.get(names.json) !== contentUrl ||
        (await storage.head(descriptionUrl, { signal: dir.signal, revalidate: true })).etag !==
          rdf.etag
      )
        throw conflict();
      return {
        key,
        descriptionUrl,
        contentUrl,
        description: data,
        content,
        version: { descriptionEtag: rdf.etag, contentEtag: json.etag },
      };
    }

    async function readIntent(dir: ProjectDirectory, url: string) {
      const record = await read(dir, url, false);
      const data = objectJson(record.text);
      if (
        typeof data.nonce !== "string" ||
        typeof data.target !== "string" ||
        typeof data.prepared !== "boolean"
      )
        throw conflict();
      const base = data.base === null ? null : version(data.base as ProjectVersion);
      return {
        url,
        etag: record.etag,
        data: {
          nonce: data.nonce,
          prepared: data.prepared,
          target: data.target,
          base,
          contentUrl: typeof data.contentUrl === "string" ? data.contentUrl : undefined,
        },
      };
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
      if (!lock.data.prepared) {
        try {
          const files = await dir.entries(Object.values(names));
          if (base) {
            if (
              !files.has(names.rdf) ||
              !sameVersion((await load(dir, key, lock.url)).version, base)
            )
              throw conflict();
          } else if (files.has(names.json) || files.has(names.rdf)) throw conflict();
        } catch (cause) {
          await drop(dir, names.intent, lock.url, lock.etag);
          throw cause;
        }
      }
      // A resumer takes a new validator so an older worker cannot clear its journal.
      const next = { ...lock.data, nonce: crypto.randomUUID(), prepared: true };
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
          const parsed = await parseProjectDocumentTtl(url, current.text, current.type);
          if (parsed && (await serializeProjectDocument(url, parsed)) === target) return { url };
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
      const { localId, json, name, dateCreated, dateModified, schemaVersion, signal } = input;
      if (typeof localId !== "string" || typeof json !== "string")
        throw fail("failed", "invalid-input");
      if (json.length > JSON_LIMIT || encoder.encode(json).length > JSON_LIMIT)
        throw fail("too-large", "bytes-too-large");
      if (/[\uD800-\uDFFF]/u.test(json)) throw fail("failed", "invalid-input");
      objectJson(json);
      if (!Array.isArray(input.hasPart)) throw fail("failed", "invalid-input");
      const members = [...input.hasPart];
      parts(storage.root, members);
      const data = {
        name,
        hasPart: members,
        dateCreated: new Date(dateCreated.getTime()),
        dateModified: new Date(dateModified.getTime()),
        schemaVersion,
        encodingFormat: JSON_TYPE,
      };
      requiredFields(data);
      const base = input.ifMatch === undefined ? null : version(input.ifMatch);
      const key = await keyOf(localId);
      const target = await hash(JSON.stringify([data, json]));
      const names = namesFor(key);
      // Validate the model and its size before the first pod mutation, including on LWS.
      const build = async (url: string, contentUrl: string) =>
        normaliseDescription(
          await serializeProjectDocument(url, { ...data, contentUrl }),
          RDF_LIMIT,
        ).body;
      await build(storage.root, storage.root);
      const dir = await directory(true, base === null, signal);
      if (!dir) throw conflict();
      const pending = await intent(dir, key);
      const lock = await acquire(dir, key, target, base, pending);
      let content: Awaited<ReturnType<typeof writePart>> | undefined;
      let descriptionUrl: string;
      try {
        content = await writePart(dir, lock, names.json, json, base?.contentEtag);
        const url = content.url;
        descriptionUrl = (
          await writePart(dir, lock, names.rdf, (doc) => build(doc, url), base?.descriptionEtag)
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
      const result = await description(descriptionUrl, rdf.text, rdf.type, contentUrl);
      const body = await read(dir, contentUrl, false);
      if (
        body.text !== json ||
        (await serializeProjectDocument(descriptionUrl, result)) !==
          (await build(descriptionUrl, contentUrl))
      )
        throw conflict();
      await drop(dir, names.intent, lock.url, lock.etag);
      return {
        key,
        descriptionUrl,
        contentUrl,
        description: result,
        version: { descriptionEtag: rdf.etag, contentEtag: body.etag },
      };
    }

    async function remove(
      id: string | ProjectKey,
      expected: ProjectVersion | undefined,
      signal?: AbortSignal,
    ) {
      const key = await keyOf(id);
      const base = expected === undefined ? undefined : version(expected);
      const dir = await directory(true, false, signal);
      if (!dir) return;
      const names = namesFor(key);
      const pending = await intent(dir, key);
      let before: Pick<Intent, "target" | "base" | "contentUrl"> | undefined = pending?.data;
      if (!before) {
        if (!(await dir.lookup(names.rdf))) return;
        const current = await load(dir, key);
        before = {
          target: "delete",
          base: current.version,
          contentUrl: current.contentUrl,
        };
      }
      if (before.target !== "delete" || !before.base || (base && !sameVersion(base, before.base)))
        throw conflict();
      if (
        !before.contentUrl ||
        !safeResource(storage.root, before.contentUrl) ||
        (storage.protocol === "solid" && before.contentUrl !== dir.parent + names.json)
      )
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

    return {
      ok: true,
      value: {
        put: (input) => run(input?.signal, () => put(input)),
        get: (id, signal) =>
          run(signal, async () => {
            const key = await keyOf(id);
            const dir = await directory(false, false, signal);
            if (!dir) throw fail("not-found", "not-a-document");
            return load(dir, key);
          }),
        list: (signal) =>
          run(signal, async () => {
            const dir = await directory(false, false, signal);
            const projects: ProjectSummary[] = [];
            if (dir) {
              for (const name of (await dir.entries()).keys()) {
                if (!/^[a-f0-9]{64}\.ttl$/.test(name)) continue;
                const { content: _, ...summary } = await load(dir, name.slice(0, -4));
                projects.push(summary);
              }
            }
            return projects;
          }),
        delete: (id, opts) => run(opts?.signal, () => remove(id, opts?.ifMatch, opts?.signal)),
      },
    };
  } catch (cause) {
    return { ok: false, error: toError(cause, undefined) };
  }
}
