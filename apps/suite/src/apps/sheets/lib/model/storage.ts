// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import { serialize } from "@jeswr/rdf-serialize";
import {
  httpIri,
  parseDescriptor,
  parseWorkbook,
  SCHEMA,
  type SheetDescriptor,
  SheetResource,
  SOLID,
  SPREADSHEET_CLASS,
  serializeDescriptor,
  serializeWorkbook,
  sheetRegistrations,
  type WorkbookMetadata,
  workbookLayout,
} from "@jeswr/solid-sheets";
import { wacAllowOf } from "@jeswr/storage-client";
import { ContainerDataset } from "@solid/object";
import { DataFactory } from "n3";
import { validateCommentSnapshot } from "../comments/anchors";
import { readCappedText } from "../versions/capped";
import { type Column, csvToGrid, type Grid, gridToCsv } from "./grid";
import { assertSnapshot, type Snapshot, serializeSnapshot } from "./snapshot";

export type Precondition =
  | { ifMatch: string; ifNoneMatch?: never }
  | { ifNoneMatch: "*"; ifMatch?: never };
export interface Stored<T> {
  value: T;
  etag: string | null;
  readOnly?: boolean;
}

export class SheetStorageError extends Error {
  constructor(
    public readonly status: number,
    public readonly etag: string | null,
  ) {
    super(`Spreadsheet resource request failed (${status})`);
    this.name = "SheetStorageError";
  }
}

function preconditionHeaders(condition: Precondition): Record<string, string> {
  if (condition.ifNoneMatch === "*" && condition.ifMatch === undefined)
    return { "If-None-Match": "*" };
  if (
    condition.ifNoneMatch === undefined &&
    typeof condition.ifMatch === "string" &&
    /^"[^"\r\n]*"$/.test(condition.ifMatch)
  ) {
    return { "If-Match": condition.ifMatch };
  }
  throw new TypeError("A create-only or strong ETag precondition is required");
}

/**
 * Resource-level I/O only. The later hook owns save scheduling, container creation,
 * multi-resource partial-save recovery, Type Index discovery and conflict resolution.
 */
export function createSheetStorage(
  fetch: typeof globalThis.fetch,
  podRoot: string,
  /** The largest answer to read, for a pod whose owner is not the reader. */
  maxBytes = Number.POSITIVE_INFINITY,
) {
  const scopedFetch = createPodScopedFetch(httpIri(podRoot), { fetch: refuseRedirects(fetch) });
  async function read(url: string, accept: string): Promise<Stored<string>> {
    const response = await scopedFetch(url, { headers: { Accept: accept }, cache: "no-store" });
    if (!response.ok) throw new SheetStorageError(response.status, response.headers.get("etag"));
    const allow = wacAllowOf(response.headers);
    return {
      value:
        maxBytes === Number.POSITIVE_INFINITY
          ? await response.text()
          : await readCappedText(response, maxBytes),
      etag: response.headers.get("etag"),
      ...(allow && !allow.write ? { readOnly: true } : {}),
    };
  }
  async function write(
    url: string,
    body: string,
    contentType: string,
    condition?: Precondition,
  ): Promise<string | null> {
    const headers = {
      "Content-Type": contentType,
      ...(condition === undefined ? {} : preconditionHeaders(condition)),
    };
    const response = await scopedFetch(url, { method: "PUT", headers, body });
    if (!response.ok) throw new SheetStorageError(response.status, response.headers.get("etag"));
    return response.headers.get("etag");
  }
  return {
    async listContainer(url: string) {
      const result = await read(url, "text/turtle");
      const dataset = await parseRdf(result.value, "text/turtle", { baseIRI: url });
      return [...(new ContainerDataset(dataset, DataFactory).container?.contains ?? [])];
    },
    async deleteResource(url: string, condition?: Precondition): Promise<void> {
      const response = await scopedFetch(url, {
        method: "DELETE",
        headers: condition === undefined ? {} : preconditionHeaders(condition),
      });
      if (!response.ok && response.status !== 404)
        throw new SheetStorageError(response.status, response.headers.get("etag"));
    },
    async loadEtag(url: string): Promise<string | null> {
      return (await read(url, "*/*")).etag;
    },
    async headEtag(url: string): Promise<string | null> {
      const response = await scopedFetch(url, { method: "HEAD", cache: "no-store" });
      if (!response.ok) throw new SheetStorageError(response.status, response.headers.get("etag"));
      return response.headers.get("etag");
    },
    async loadIndex(container: string): Promise<Stored<WorkbookMetadata>> {
      const result = await read(workbookLayout(container).index, "text/turtle");
      return { ...result, value: await parseWorkbook(container, result.value) };
    },
    async saveIndex(container: string, metadata: WorkbookMetadata, condition: Precondition) {
      return write(
        workbookLayout(container).index,
        await serializeWorkbook(container, metadata),
        "text/turtle",
        condition,
      );
    },
    async loadCsv(container: string, number: number, columns?: Column[]): Promise<Stored<Grid>> {
      const result = await read(workbookLayout(container).sheet(number).csv, "text/csv");
      return { ...result, value: csvToGrid(result.value, columns) };
    },
    async saveCsv(
      container: string,
      number: number,
      grid: Grid | string,
      condition?: Precondition,
    ) {
      return write(
        workbookLayout(container).sheet(number).csv,
        typeof grid === "string" ? grid : gridToCsv(grid),
        "text/csv",
        condition,
      );
    },
    async loadDescriptor(container: string, number: number): Promise<Stored<SheetDescriptor>> {
      const result = await read(
        workbookLayout(container).sheet(number).descriptor,
        "application/ld+json",
      );
      return { ...result, value: await parseDescriptor(container, number, result.value) };
    },
    async saveDescriptor(
      container: string,
      number: number,
      descriptor: SheetDescriptor,
      condition?: Precondition,
    ) {
      return write(
        workbookLayout(container).sheet(number).descriptor,
        await serializeDescriptor(container, number, descriptor),
        "application/ld+json",
        condition,
      );
    },
    async loadSnapshot(container: string): Promise<Stored<Snapshot>> {
      const result = await read(workbookLayout(container).snapshot, "application/json");
      let snapshot: Snapshot = JSON.parse(result.value);
      if (snapshot !== null && typeof snapshot === "object" && !Array.isArray(snapshot))
        snapshot = validateCommentSnapshot(snapshot);
      // Optional chart metadata is untrusted independently of the workbook's cells.
      // Sanitize it before strict JSON validation, which rejects overflowing numbers.
      const value =
        snapshot !== null &&
        typeof snapshot === "object" &&
        !Array.isArray(snapshot) &&
        snapshot.charts !== undefined
          ? (await import("../charts/spec")).validateChartSnapshot(snapshot)
          : snapshot;
      assertSnapshot(value);
      return { ...result, value };
    },
    async saveSnapshot(container: string, snapshot: Snapshot, condition: Precondition) {
      snapshot = validateCommentSnapshot(snapshot);
      if (snapshot.charts !== undefined)
        snapshot = (await import("../charts/spec")).validateChartSnapshot(snapshot);
      return write(
        workbookLayout(container).snapshot,
        serializeSnapshot(snapshot),
        "application/json",
        condition,
      );
    },
    /** Register the workbook's RDF subject in an existing caller-selected index (PM pattern). */
    async registerSpreadsheet(
      indexUrl: string,
      container: string,
    ): Promise<{ added: boolean; etag: string | null }> {
      const index = httpIri(indexUrl);
      if (new URL(index).hash) throw new TypeError("Type Index URL must identify a document");
      const subject = workbookLayout(container).subject;
      // Scope-check the workbook even though this operation only fetches the index.
      const root = workbookLayout(container).container;
      // Validate through the shared pod guard without making a request.
      assertWithinPodScope(podRoot, root);
      const result = await read(index, "text/turtle");
      const dataset = await parseRdf(result.value, "text/turtle", { baseIRI: index });
      for (const registration of sheetRegistrations(dataset)) {
        if (
          registration.iri(`${SOLID}forClass`) === SPREADSHEET_CLASS &&
          registration.iri(`${SOLID}instance`) === subject &&
          registration.iri(`${SOLID}instanceContainer`) === undefined
        ) {
          return { added: false, etag: result.etag };
        }
      }
      if (result.etag === null) throw new TypeError("Type Index has no strong ETag");
      const base = `${index}#sheets-${encodeURIComponent(subject)}`;
      let registrationIri = base;
      for (
        let suffix = 1;
        dataset.match(DataFactory.namedNode(registrationIri), null, null).size > 0;
        suffix++
      ) {
        registrationIri = `${base}-${suffix}`;
      }
      const registration = new SheetResource(registrationIri, dataset, DataFactory);
      registration.types.add(`${SOLID}TypeRegistration`);
      registration.setIri(`${SOLID}forClass`, SPREADSHEET_CLASS);
      registration.setIri(`${SOLID}instance`, subject);
      const etag = await write(
        index,
        await serialize([...dataset], { prefixes: { solid: SOLID, schema: SCHEMA } }),
        "text/turtle",
        { ifMatch: result.etag },
      );
      return { added: true, etag };
    },
  };
}
