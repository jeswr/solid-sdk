// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Container orchestration ported from PM pod-data.ts; no app or SDK runtime imports.
import { extractMediaType, RdfFetchError, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import { TEMPLATE_CLASS } from "@jeswr/suite-templates";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore, Term } from "@rdfjs/types";
import { TermAs } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { formatDay } from "@/lib/dates";
import { inLeftOutApp } from "@/lib/left-out-apps";
import {
  classificationForType,
  classifySubject,
  hasProfileContactDetails,
  isVisit,
} from "./classify";
import { DiscoveryBudget, type DiscoveryBudgetOptions } from "./discovery-budget";
import {
  type Classification,
  classAliases,
  type DataCategory,
  DOMAINS,
  UNCATEGORISED,
} from "./domains";
import { type HomeSubject, httpUrl, inStorage, isHidden, primarySubject, subjectOf } from "./rdf";
import type { DiscoveryFailure, RegisteredLocation } from "./type-index";

export interface DomainItem extends Classification {
  /** Resource URL + subject + data type identify a card (profile details share one resource). */
  url: string;
  subject: Term;
  title: string;
  modified?: string;
  containerUrl: string;
  dataset: DatasetCore;
  etag: string | null;
}

/**
 * The lists that Contacts, Mail and Chat keep beside their records, which have no type.
 * Anything that says what it is may be another app's record, so Home shows it.
 */
const isBookkeeping = (path: string, node: HomeSubject) =>
  /^(?:contacts|mail|chat)\//.test(path) && !node.types.length;

/** Sheets registers one folder; each workbook is a folder in it, described by its index.ttl. */
const FOLDER_PER_RECORD = new Set(classAliases(`${NS.SCHEMA}SpreadsheetDigitalDocument`));

/** The document that describes a workbook, which is the folder around it. */
export const isWorkbookIndex = (item: Pick<DomainItem, "dataType" | "url">) =>
  item.dataType?.id === "spreadsheets" && item.url.endsWith("/index.ttl");

const SETTINGS_TYPES = new Set([
  `${NS.SOLID}TypeIndex`,
  `${NS.SOLID}ListedDocument`,
  `${NS.SOLID}UnlistedDocument`,
  "http://www.w3.org/ns/pim/space#ConfigurationFile",
]);

const isSettingsAddress = (url: string, storage: string) =>
  (inStorage(url, storage) && url.slice(storage.length).startsWith("settings/")) ||
  /\/(?:prefs|preferences|(?:public|private)-?type-?index)(?:\.ttl)?$/i.test(url);

/** Settings and type indexes: files that apps keep for themselves, not something a person made. */
export function isSettingsFile(item: DomainItem, storage: string): boolean {
  return (
    isSettingsAddress(item.url, storage) ||
    subjectOf(item.dataset, item.subject).types.some((type) => SETTINGS_TYPES.has(type))
  );
}

/** Whether a file at this address is one that every new account comes with. */
export function isSetUpFile(url: string, storage: string, webId: string): boolean {
  return (
    isSettingsAddress(url, storage) ||
    resourceUrl(url) === resourceUrl(webId) ||
    /^(?:README|robots|favicon)(?:\.\w+)?$/i.test(url.slice(storage.length))
  );
}

/** Something the person made or added, not what every new account comes with. */
export function isOwnItem(item: DomainItem, storage: string, webId: string): boolean {
  return !isSettingsFile(item, storage) && !isSetUpFile(item.url, storage, webId);
}

/** Multiple records can share a document; profile views can also share a subject. */
export function domainItemKey(item: DomainItem): string {
  // Blank-node labels belong to one parse, so these cards keep document/type identity.
  // Binary listing subjects may also be URL aliases for the same file.
  const subject =
    item.subject.termType === "NamedNode" && item.dataType?.id !== "files"
      ? item.subject.value
      : undefined;
  return JSON.stringify([resourceUrl(item.url), subject, item.dataType?.id]);
}

export const MAX_RECORDS_PER_DOCUMENT = 200;
export const MAX_RECORDS_PER_REFRESH = 1_000;

/** A document with more records than Home shows: the newest `shown` of `total` are cards. */
export interface RecordLimit {
  shown: number;
  total: number;
}

interface ClassifiedDocument {
  dataset: DatasetCore;
  etag: string | null;
  items: DomainItem[];
  /** Set when the document holds more records than its per-document cap. */
  limit?: RecordLimit;
}

export interface DiscoveryOptions extends DiscoveryBudgetOptions {
  fetch: typeof globalThis.fetch;
  storage: string;
  /** Materialised public + private registrations, e.g. from readTypeIndexes. */
  typeIndex?: readonly RegisteredLocation[];
  webId?: string;
  /** Allows a profile hosted outside storage without forwarding credentials there. */
  profile?: DatasetCore;
  /** Shared only within one refresh, so overlapping domain scans classify each document once. */
  documentCache?: Map<string, ClassifiedDocument>;
}

export interface DomainItems {
  items: DomainItem[];
  failures: DiscoveryFailure[];
  /** True when discovery reached its request or time budget. Failures also imply partial data. */
  truncated: boolean;
  /** Documents whose records were cut to the per-document cap, by document URL. */
  limited: Map<string, RecordLimit>;
  etags: ReadonlyMap<string, string | null>;
  /** Listing membership is independent of whether child contents were visited. */
  listings: ReadonlyMap<string, ReadonlySet<string>>;
}

/** PM's friendly URL-tail fallback, tolerant of malformed percent escapes. */
export function nameFromUrl(value: string): string {
  try {
    const url = new URL(value);
    const tail = url.pathname.split("/").filter(Boolean).at(-1);
    return tail ? decodeURIComponent(tail) : url.hostname;
  } catch {
    return value;
  }
}

const CIVIL_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const MEAL_PLAN = "https://jeswr.org/ns/recipe#MealPlan";

/** A record's own name, or what it is and its day, so a card never shows a generated file name. */
export function recordTitle(
  node: HomeSubject,
  classification: Classification,
  url: string,
): string {
  const day = (value: string) => formatDay(CIVIL_DAY.test(value) ? value : new Date(value));
  const { name } = node;
  // Recipes names a week's plan by its first day.
  if (name && CIVIL_DAY.test(name) && node.types.includes(MEAL_PLAN))
    return `Meal plan, week of ${day(name)}`;
  if (name) return name;
  if (isVisit(node)) {
    const [address] = node.texts(`${NS.SCHEMA}address`);
    const [start] = node.texts(`${NS.SCHEMA}startTime`);
    return address?.trim() || `Visit, ${day(start as string)}`;
  }
  const what = classification.dataType?.unnamed;
  if (!what) return nameFromUrl(url);
  return node.created ? `${what}, ${day(node.created)}` : what;
}

/** Date (newest first) then card identity: independent of dataset or response order. */
function newestFirst(items: readonly DomainItem[]): DomainItem[] {
  return [...items].sort(
    (a, b) =>
      (Date.parse(b.modified ?? "") || 0) - (Date.parse(a.modified ?? "") || 0) ||
      domainItemKey(a).localeCompare(domainItemKey(b)),
  );
}

/**
 * Applies the per-refresh record budget after every domain has been scanned, so it never
 * depends on which request answered first. Documents share it fairly: the largest equal
 * allowance that fits, with the remainder going to documents in URL order. A document
 * keeps its newest records, never more than the per-document cap (cards kept from an
 * earlier read can join a fresh read's). Returns the cut documents alongside the kept items.
 */
export function capRecords(
  items: readonly DomainItem[],
  limited: ReadonlyMap<string, RecordLimit> = new Map(),
  budget = MAX_RECORDS_PER_REFRESH,
): { items: DomainItem[]; limited: Map<string, RecordLimit>; cut: Set<string> } {
  const byDocument = new Map<string, DomainItem[]>();
  const rest: DomainItem[] = [];
  for (const item of items) {
    if (item.dataType?.id === "files") rest.push(item);
    else byDocument.set(item.url, [...(byDocument.get(item.url) ?? []), item]);
  }
  const out = new Map(limited);
  for (const [url, group] of byDocument) {
    if (group.length <= MAX_RECORDS_PER_DOCUMENT) continue;
    byDocument.set(url, newestFirst(group).slice(0, MAX_RECORDS_PER_DOCUMENT));
    out.set(url, {
      shown: MAX_RECORDS_PER_DOCUMENT,
      total: out.get(url)?.total ?? group.length,
    });
  }
  const urls = [...byDocument.keys()].sort();
  const total = [...byDocument.values()].reduce((sum, group) => sum + group.length, 0);
  const cut = new Set<string>();
  if (total <= budget)
    return { items: [...rest, ...byDocument.values()].flat(), limited: out, cut };
  const sizes = urls.map((url) => (byDocument.get(url) as DomainItem[]).length);
  const fits = (allowance: number) =>
    sizes.reduce((sum, size) => sum + Math.min(size, allowance), 0);
  let allowance = 0;
  while (fits(allowance + 1) <= budget) allowance++;
  let spare = budget - fits(allowance);
  const kept = [...rest];
  for (const url of urls) {
    const group = newestFirst(byDocument.get(url) as DomainItem[]);
    let take = Math.min(group.length, allowance);
    if (group.length > take && spare > 0) {
      take++;
      spare--;
    }
    kept.push(...group.slice(0, take));
    if (take < group.length) {
      cut.add(url);
      out.set(url, { shown: take, total: out.get(url)?.total ?? group.length });
    }
  }
  return { items: kept, limited: out, cut };
}

export function sortItems(items: readonly DomainItem[]): DomainItem[] {
  return [...items].sort(
    (a, b) =>
      (Date.parse(b.modified ?? "") || 0) - (Date.parse(a.modified ?? "") || 0) ||
      a.title.localeCompare(b.title),
  );
}

interface Visit {
  url: string;
  container: boolean;
  files: boolean;
  parent: string;
  /** Found in a container listing, rather than registered or expected at a known address. */
  listed?: boolean;
  /** Each record here is a folder of its own, described by its index.ttl. */
  nested?: boolean;
}

/** A readable file that isn't linked data, such as an app's JSON settings beside its records. */
function isOtherFile(url: string, error: unknown): boolean {
  // A server that mislabels a data file has hidden a record, which is worth reporting.
  if (/\.(ttl|nt|nq|trig|n3|jsonld)$/i.test(new URL(url).pathname)) return false;
  // Asked for linked data, a server refuses a drawing or a photo: 406, or Community Solid
  // Server's 501.
  // Without an extension it may be a record that the server failed to send.
  const refused = error instanceof RdfFetchError && [406, 501].includes(Number(error.status));
  if (refused && /\.[a-z\d]+$/i.test(new URL(url).pathname)) return true;
  if (!(error instanceof RdfFetchError) || error.status !== undefined || error.code) return false;
  const type = error.contentType && extractMediaType(error.contentType);
  return (
    Boolean(type) && !(SUPPORTED_RDF_MEDIA_TYPES as readonly string[]).includes(type as string)
  );
}

/** Normalize HTTP resource identities without rewriting RDF subject identifiers. */
export function resourceUrl(value: string): string {
  return (httpUrl(value)?.href ?? value).split("#")[0] as string;
}

/** Either stamp marks a record (provenance labels treat them alike); their objects are scaffolding. */
const RECORD_PROVENANCE = [`${NS.PROV}wasGeneratedBy`, `${NS.PROV}wasAttributedTo`];

/**
 * The records a document's cards show, in order: named local records stamped with
 * provenance (`prov:wasGeneratedBy` or `prov:wasAttributedTo`), then the document's own primary record unless it is one of
 * those or connector scaffolding (a provenance activity). Blank-node collections keep
 * primary-subject discovery. Deletion protection uses the same list, so a card's delete
 * never removes a sibling card's record.
 */
export function documentRecords(
  dataset: DatasetCore,
  url: string,
  webId?: string,
  limit = Number.POSITIVE_INFINITY,
): { node: ReturnType<typeof subjectOf>; classification: Classification }[] {
  const records: { node: ReturnType<typeof subjectOf>; classification: Classification }[] = [];
  const imported = new Set<string>();
  const scaffolding = new Set<string>();
  const profile = webId !== undefined && url === resourceUrl(webId);
  const stamps = RECORD_PROVENANCE.flatMap((predicate) => [
    ...dataset.match(null, DataFactory.namedNode(predicate)),
  ]);
  for (const { subject, object } of stamps) {
    scaffolding.add(object.value);
    // One past the limit lets the caller report truncation.
    if (records.length > limit) break;
    if (
      profile ||
      subject.termType !== "NamedNode" ||
      subject.value === url ||
      resourceUrl(subject.value) !== url ||
      imported.has(subject.value)
    )
      continue;
    const node = subjectOf(dataset, subject);
    const classification = classifySubject(node, webId);
    if (!classification.dataType) continue;
    imported.add(subject.value);
    records.push({ node, classification });
  }
  const primary = profile && webId ? subjectOf(dataset, webId) : primarySubject(dataset, url);
  if (primary) {
    const term = TermAs.term(primary);
    if (
      dataset.match(term).size > 0 &&
      !imported.has(term.value) &&
      !(imported.size && scaffolding.has(term.value))
    )
      records.push({ node: primary, classification: classifySubject(primary, webId) });
  }
  return records;
}

/**
 * Merge Type Index hits and suite containers, classify records, dedupe document/subject/type.
 * Known folders may not exist (404); permission, network and parse failures are retained.
 * Integrations are walked recursively; ordinary folders contribute direct non-container children.
 * Results carry validators so the later SDK adapter can cache by container ETag.
 */
export async function discoverDomainItems(
  domain: string | DataCategory,
  options: DiscoveryOptions,
): Promise<DomainItems> {
  const category =
    typeof domain === "string"
      ? domain === "all"
        ? { ...UNCATEGORISED, id: "all" }
        : [...DOMAINS, UNCATEGORISED].find((item) => item.id === domain)
      : domain;
  if (!category) throw new TypeError("Unknown Home domain");
  const { storage, fetch, webId } = options;
  if (!inStorage(storage, storage) || new URL(storage).hash)
    throw new TypeError("Expected a storage root ending in /");
  const budget = options.budget ?? new DiscoveryBudget(options);
  const documents = options.documentCache ?? new Map<string, ClassifiedDocument>();
  const listings = new Map<string, ReadonlySet<string>>();
  const result: DomainItems = {
    items: [],
    failures: [],
    truncated: false,
    limited: new Map(),
    etags: new Map(),
    listings,
  };
  const etags = new Map<string, string | null>();
  result.etags = etags;
  const queue: Visit[] = [];
  const seen = new Set<string>();
  const listedModified = new Map<string, string>();

  const addDataset = (dataset: DatasetCore, url: string, parent: string, etag: string | null) => {
    let document = documents.get(url);
    if (!document) {
      const items: DomainItem[] = [];
      const add = (node: ReturnType<typeof subjectOf>, classified: Classification) => {
        const modifiedAt = node.modified;
        const item: DomainItem = {
          ...classified,
          url,
          subject: TermAs.term(node),
          dataset,
          etag,
          containerUrl: parent,
          title: recordTitle(node, classified, url),
          ...(modifiedAt ? { modified: modifiedAt } : {}),
        };
        items.push(item);
        if (hasProfileContactDetails(node, webId))
          items.push({
            ...item,
            ...classificationForType("contact-details"),
            title: "Contact details",
          });
      };
      for (const { node, classification } of documentRecords(dataset, url, webId)) {
        if (classification.dataType || !isBookkeeping(url.slice(storage.length), node))
          add(node, classification);
      }
      document = { dataset, etag, items };
      if (items.length > MAX_RECORDS_PER_DOCUMENT) {
        // Newest first, then a stable order, so the same records are kept on every refresh.
        document.items = newestFirst(items).slice(0, MAX_RECORDS_PER_DOCUMENT);
        document.limit = { shown: MAX_RECORDS_PER_DOCUMENT, total: items.length };
      }
      documents.set(url, document);
    }
    if (document.limit) result.limited.set(url, document.limit);
    // Listing dates and parents belong to the current scan, not the shared cache.
    result.items.push(...document.items.map((item) => ({ ...item, containerUrl: parent })));
  };

  for (const location of options.typeIndex ?? []) {
    if (location.forClass === TEMPLATE_CLASS) continue;
    if (!["all", "other"].includes(category.id) && !category.classes.includes(location.forClass))
      continue;
    const files =
      classificationForType("files").dataType?.classes.includes(location.forClass) === true;
    if (location.container)
      queue.push({
        url: location.container,
        container: true,
        files,
        parent: location.container,
        nested: FOLDER_PER_RECORD.has(location.forClass),
      });
    if (location.instance)
      queue.push({
        url: location.instance,
        container: false,
        files,
        parent: inStorage(location.instance, storage)
          ? new URL(".", location.instance).href
          : storage,
      });
  }
  const known = ["all", "other"].includes(category.id)
    ? DOMAINS.flatMap((item) => item.dataTypes)
    : category.dataTypes;
  for (const type of known) {
    if (type.container)
      queue.push({
        url: new URL(type.container, storage).href,
        container: true,
        files: type.id === "files",
        parent: storage,
      });
  }
  queue.push({
    url: new URL("integrations/", storage).href,
    container: true,
    files: false,
    parent: storage,
  });
  if (["all", "personal"].includes(category.id) && webId) {
    const documentUrl = resourceUrl(webId);
    if (options.profile) {
      addDataset(options.profile, documentUrl, storage, null);
      seen.add(documentUrl);
    } else queue.push({ url: documentUrl, container: false, files: false, parent: storage });
  }

  /** An app's own dot file, or an app this build leaves out (never the profile, wherever kept). */
  const hidden = (url: string) =>
    (isHidden(url, storage) ||
      (url.startsWith(storage) && inLeftOutApp(url.slice(storage.length)))) &&
    url !== (webId && resourceUrl(webId));
  const read = budget.readAhead(fetch);
  /** What the loop below will read next, as far as the queue is known. */
  function* upcoming(from: number) {
    for (const visit of queue.slice(from)) {
      const url = resourceUrl(visit.url);
      if (seen.has(url) || !inStorage(visit.url, storage) || hidden(url)) continue;
      if (visit.container || visit.files || !documents.has(url)) yield url;
    }
  }
  for (let index = 0; index < queue.length; index++) {
    if (budget.truncated) break;
    const visit = queue[index] as Visit;
    const url = resourceUrl(visit.url);
    if (seen.has(url)) continue;
    seen.add(url);
    if (!inStorage(visit.url, storage)) {
      result.failures.push({
        url,
        error: new TypeError("Location is outside the selected storage"),
      });
      continue;
    }
    if (hidden(url)) continue;
    try {
      const cached = documents.get(url);
      if (cached && !visit.container && !visit.files) {
        etags.set(url, cached.etag);
        addDataset(cached.dataset, url, visit.parent, cached.etag);
        continue;
      }
      const resource = await read(url, () => upcoming(index + 1));
      if (!resource) break;
      const { dataset, etag } = resource;
      etags.set(url, etag);
      const node = subjectOf(dataset, url);
      const files =
        visit.files ||
        node.types.some((type) => classificationForType("files").dataType?.classes.includes(type));
      const isContainer =
        visit.container ||
        files ||
        node.types.includes(`${NS.LDP}Container`) ||
        node.types.includes(`${NS.LDP}BasicContainer`) ||
        node.contains.length > 0;
      if (isContainer) {
        listings.set(url, new Set(node.contains.map(resourceUrl)));
        for (const childUrl of node.contains) {
          if (isHidden(childUrl, storage)) continue;
          const child = subjectOf(dataset, childUrl);
          const childContainer =
            childUrl.endsWith("/") ||
            child.types.includes(`${NS.LDP}Container`) ||
            child.types.includes(`${NS.LDP}BasicContainer`);
          const recursive = new URL(url).pathname.includes("/integrations/");
          if (childContainer) {
            if (recursive)
              queue.push({ url: childUrl, container: true, files: false, parent: url });
            else if (visit.nested)
              queue.push({
                url: new URL("index.ttl", childUrl).href,
                container: false,
                files: false,
                parent: childUrl,
              });
            continue;
          }
          if (files) {
            // Binary files use the listing's metadata and are never parsed as RDF.
            const item: DomainItem = {
              ...classificationForType("files"),
              url: resourceUrl(childUrl),
              subject: TermAs.term(child),
              dataset,
              etag,
              containerUrl: url,
              title: child.name ?? nameFromUrl(childUrl),
              ...(child.modified ? { modified: child.modified } : {}),
            };
            if (inStorage(childUrl, storage)) result.items.push(item);
            else
              result.failures.push({
                url: childUrl,
                error: new TypeError("File is outside the selected storage"),
              });
          } else {
            if (child.modified) listedModified.set(resourceUrl(childUrl), child.modified);
            queue.push({
              url: childUrl,
              container: false,
              files: false,
              parent: url,
              listed: true,
            });
          }
        }
      } else addDataset(dataset, url, visit.parent, etag);
    } catch (error) {
      budget.throwIfCancelled();
      if (visit.listed && isOtherFile(url, error)) continue;
      if (!(error instanceof RdfFetchError && error.status === 404))
        result.failures.push({ url, error });
    }
  }
  result.truncated = budget.truncated;
  const unique = new Map<string, DomainItem>();
  for (const item of result.items) {
    // A direct registration may have been read before its container listing.
    const modified = item.modified ?? listedModified.get(item.url);
    if (modified) item.modified = modified;
    if (category.id === "all" || item.domain.id === category.id)
      unique.set(domainItemKey(item), item);
  }
  let fileCount = 0;
  result.items = sortItems([...unique.values()]).filter(
    (item) => item.dataType?.id !== "files" || fileCount++ < 6,
  );
  return result;
}
