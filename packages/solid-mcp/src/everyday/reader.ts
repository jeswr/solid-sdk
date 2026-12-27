// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * One bounded, read-only look at the documents the Suite's apps keep in a pod. Every document
 * goes through {@link PodOutput} (scope, memory, audit, health and profile exclusions) and the owner's
 * registered shared context is withheld, exactly as for `pod_read` and `search`.
 */
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { termsEqual } from "@jeswr/suite-vocab";
import { DataFactory, type Store } from "n3";
import { podScopedUrlOrUndefined } from "../auth.js";
import { parseBoundedRdf } from "../bounded-rdf.js";
import { mediaType, RDF_MEDIA_TYPES } from "../content.js";
import { MemoryNode, status } from "../memory-context.js";
import { PodOutput, podOutputError, withheldPlaces } from "../output.js";
import { requireRegisteredReadAccess, type WithheldPlaces } from "../personal-data.js";
import {
  POD_READ_TIMEOUT_MS,
  POD_WRITE_TIMEOUT_MS,
  withPodDataAccess,
  withPodFetchLimits,
} from "../pod-operation.js";
import { configurePodSearchLimits, type PodPort, podSearchLimits } from "../pod-port.js";
import { SearchBudget, searchLimit } from "../search-budget.js";
import { EverydayToolError } from "./error.js";
import { quoted } from "./result.js";

const SOLID = "http://www.w3.org/ns/solid/terms#";
const PREFERENCES = "http://www.w3.org/ns/pim/space#preferencesFile";
const RDF_ACCEPT = "text/turtle, application/ld+json;q=0.9";
/** A personal pod's everyday items; an operator's searchLimits.maxResources takes precedence. */
const MAX_RESOURCES = 2000;
const CONCURRENCY = 12;
/** A longer address could not be passed back as an id, and would only fill the answer. */
const MAX_URL = 2000;

export interface AppDocument {
  /** The document's own URL after any redirect, which its subjects are named from. */
  url: string;
  dataset: Store;
  etag?: string | undefined;
}
export interface Registration {
  instance?: string;
  container?: string;
}

class ReadBudgetSpent extends Error {
  constructor() {
    super("Search resource/time budget exhausted.");
  }
}

function documentUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.href;
}
const missing = (error: unknown) => [404, 410].includes(status(error) ?? 0);

export class AppReader {
  /** Reading stopped at the time limit, or at the most items one call may read. */
  private timedOut = false;
  private full = false;
  private remark: string | undefined;
  /** When items carry dates, the most recently changed are read first. */
  private newestFirst = false;
  /** Items that are there but could not be read. */
  private unreadable = 0;
  /** Folders, calendars and lists that could not be read, so that nothing in them was seen. */
  private readonly unopened = new Set<string>();
  private readonly changed = new Map<string, string>();
  private reads = 0;
  private failure: unknown;
  /** The private Type Indexes, and those with the public one, read at most once each. */
  private readonly typeIndexes: (Promise<Store[]> | undefined)[] = [];
  private readonly output: PodOutput;

  constructor(
    private readonly pod: PodPort,
    private readonly budget: SearchBudget,
    private readonly expired: Promise<never>,
    private readonly withheld: WithheldPlaces,
  ) {
    this.output = new PodOutput(pod);
  }

  /** Scope and exclusion filtering, without reading. */
  allowed(url: string): string | undefined {
    const target = url.length <= MAX_URL ? this.output.candidate(url) : undefined;
    if (!target) return undefined;
    try {
      requireRegisteredReadAccess(target, this.withheld);
      return target;
    } catch {
      return undefined;
    }
  }

  get active(): boolean {
    return this.budget.active;
  }

  /** Reading stopped early, so something may be left out. */
  get incomplete(): boolean {
    return this.timedOut || this.full || this.remark !== undefined;
  }

  /** Something is missing from the answer, for whatever reason. */
  get partial(): boolean {
    return this.incomplete || this.unreadable > 0 || this.unopened.size > 0;
  }

  /** The folders, calendars and lists that could not be read, in words; undefined when all were. */
  get closed(): string | undefined {
    const names = [...this.unopened].map(quoted);
    if (!names.length) return undefined;
    return names.length > 5
      ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more`
      : names.join(", ");
  }

  /** The answer was cut short outside this class: by the time, or as `remark` explains. */
  stop(remark?: string): void {
    if (this.budget.active && remark) this.remark = remark;
    else this.timedOut = true;
  }

  private async bounded<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.budget.active) throw new ReadBudgetSpent();
    // A port that ignores the abort signal must not hold the call open.
    return Promise.race([operation(), this.expired]);
  }

  /**
   * Count what could not be read instead of failing the whole call. `place` is the address of a
   * folder, calendar or list, without which everything in it goes unseen.
   */
  note(error: unknown, place?: string): void {
    if (error instanceof ReadBudgetSpent || this.budget.spent) {
      if (this.budget.full) this.full = true;
      else this.timedOut = true;
      return;
    }
    if (place) this.unopened.add(itemId(this.pod, place));
    else this.unreadable += 1;
    this.failure ??= error;
  }

  /** When nothing at all could be read, an empty answer would be wrong: report why. */
  requireSomeAccess(
    otherwise = "The pod could not be read, so nothing is known about what is there. Do not say that there is nothing. Try again in a moment.",
  ): void {
    if (this.reads > 0 || this.failure === undefined) return;
    throw isUnknown(this.failure) ? new EverydayToolError(otherwise) : this.failure;
  }

  /** A selected id must still name that file, including on a retry. Listings
   * can discover canonical ids, but cannot silently redirect an edit. */
  async document(
    url: string,
    redirect: "error" | "follow" = "error",
  ): Promise<AppDocument | undefined> {
    const target = this.allowed(url);
    if (!target) return undefined;
    let read: Awaited<ReturnType<PodOutput["read"]>>;
    try {
      read = await this.bounded(() => this.output.read(target, { accept: RDF_ACCEPT, redirect }));
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
    this.reads += 1;
    const final = this.allowed(read.url ?? target);
    if (!final || read.isContainer || !RDF_MEDIA_TYPES.has(mediaType(read.contentType)))
      return undefined;
    return {
      url: documentUrl(final),
      dataset: await parseBoundedRdf(
        new TextDecoder("utf-8", { fatal: true }).decode(read.body),
        mediaType(read.contentType),
        documentUrl(final),
      ),
      etag: read.etag,
    };
  }

  /** The files directly inside a folder; a folder that does not exist yet has none. */
  async files(container: string): Promise<string[]> {
    const target = this.allowed(container);
    if (!target?.endsWith("/")) return [];
    try {
      const entries = await this.bounded(() => this.output.candidates(target));
      this.reads += 1;
      const files = entries.filter(
        (entry) =>
          !entry.isContainer &&
          isDirectChild(entry.url, target) &&
          !/\.(?:acl|acr|meta)$/i.test(new URL(entry.url).pathname),
      );
      for (const { url, modified } of files) if (modified) this.changed.set(url, modified);
      return files.map((entry) => entry.url);
    } catch (error) {
      if (!missing(error)) this.note(error, target);
      return [];
    }
  }

  /**
   * Read many documents at once, keeping what `use` returns in the order given. Those changed
   * most recently are read first, in case not all can be. Set `places` when each document stands
   * for a calendar or list.
   */
  async each<T>(
    urls: Iterable<string>,
    use: (document: AppDocument) => T | undefined | Promise<T | undefined>,
    { places = false } = {},
  ): Promise<T[]> {
    const queue = [...new Set(urls)];
    const recent = (at: number) => this.changed.get(queue[at] as string) ?? "";
    const order = queue
      .map((_, at) => at)
      .sort((a, b) => (recent(a) < recent(b) ? 1 : recent(a) > recent(b) ? -1 : a - b));
    if (queue.length && queue.every((url) => this.changed.has(url))) this.newestFirst = true;
    const found = new Array<T | undefined>(queue.length);
    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const at = order[next++] as number;
        if (!this.budget.active) {
          this.timedOut = true;
          return;
        }
        try {
          const document = await this.document(queue[at] as string, "follow");
          if (document) found[at] = await use(document);
        } catch (error) {
          this.note(error, places ? queue[at] : undefined);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    return found.filter((value) => value !== undefined) as T[];
  }

  private async readTypeIndexes(publicToo: boolean): Promise<Store[]> {
    if (!this.pod.webId) return [];
    const read = async (url: string): Promise<Store | undefined> => {
      try {
        const raw = await this.bounded(() =>
          withPodDataAccess(this.pod, "profile-discovery", () =>
            this.pod.read(url, { accept: RDF_ACCEPT }),
          ),
        );
        return await parseBoundedRdf(
          new TextDecoder("utf-8", { fatal: true }).decode(raw.body),
          mediaType(raw.contentType || "text/turtle"),
          raw.url ?? url,
        );
      } catch {
        return undefined;
      }
    };
    const inPod = (url: string) => podScopedUrlOrUndefined({ podRoot: this.pod.root }, url);
    const profileUrl = documentUrl(this.pod.webId);
    const profile = await read(inPod(profileUrl) ? profileUrl : this.pod.webId);
    if (!profile) return [];
    const named = (dataset: Store, predicate: string) =>
      [...new MemoryNode(this.pod.webId, dataset, DataFactory).terms(predicate)].flatMap((term) => {
        const url = term.termType === "NamedNode" ? inPod(term.value) : undefined;
        return url ? [documentUrl(url)] : [];
      });
    const indexes = new Set(named(profile, `${SOLID}privateTypeIndex`));
    for (const url of new Set(named(profile, PREFERENCES))) {
      const preferences = await read(url);
      if (preferences)
        for (const index of named(preferences, `${SOLID}privateTypeIndex`)) indexes.add(index);
    }
    if (publicToo) for (const url of named(profile, `${SOLID}publicTypeIndex`)) indexes.add(url);
    return (await Promise.all([...indexes].map(read))).filter((index) => index !== undefined);
  }

  /**
   * In-pod places the owner's Type Indexes register for a class. Discovery only adds places:
   * a profile, preferences or index that cannot be read leaves the Suite's usual folders.
   */
  async registrations(forClass: string, publicToo = false): Promise<Registration[]> {
    this.typeIndexes[publicToo ? 1 : 0] ??= this.readTypeIndexes(publicToo);
    const found: Registration[] = [];
    for (const dataset of (await this.typeIndexes[publicToo ? 1 : 0]) ?? []) {
      for (const subject of dataset.getSubjects(
        DataFactory.namedNode(`${SOLID}forClass`),
        null,
        null,
      )) {
        const entry = new MemoryNode(subject, dataset, DataFactory);
        if (![...entry.terms(`${SOLID}forClass`)].some((term) => termsEqual(term.value, forClass)))
          continue;
        for (const [predicate, kind] of [
          [`${SOLID}instance`, "instance"],
          [`${SOLID}instanceContainer`, "container"],
        ] as const)
          for (const term of entry.terms(predicate)) {
            const url = term.termType === "NamedNode" ? this.allowed(term.value) : undefined;
            if (url) found.push({ [kind]: documentUrl(url) });
          }
      }
    }
    return found;
  }

  /** The advice that goes with a partial answer. */
  hints(): string[] {
    return [
      ...(this.timedOut
        ? ["Reading stopped at the time limit, so some items may be missing."]
        : []),
      ...(this.remark ? [this.remark] : []),
      ...(this.full
        ? [
            `There are more items than one call can read (${this.budget.most}), so ${this.newestFirst ? "those changed longest ago are missing" : "some are missing"}.`,
          ]
        : []),
      ...(this.closed
        ? [`${this.closed} could not be read, so everything in it is missing from this answer.`]
        : []),
      ...(this.unreadable
        ? [
            `${this.unreadable} ${this.unreadable === 1 ? "item" : "items"} could not be read and ${this.unreadable === 1 ? "is" : "are"} not included.`,
          ]
        : []),
    ];
  }
}

function readBudget(source: PodPort, defaultTimeout = POD_READ_TIMEOUT_MS) {
  const limits = podSearchLimits(source);
  const timeout = searchLimit(limits?.maxTimeMs ?? defaultTimeout, "maxTimeMs");
  const budget = new SearchBudget(
    searchLimit(limits?.maxResources ?? MAX_RESOURCES, "maxResources"),
    timeout,
  );
  if (limits?.maxResources === 0 || limits?.maxTimeMs === 0)
    throw new EverydayToolError("Reading is turned off by this server's search limits.");
  return { budget, timeout };
}

function exhausted(budget: SearchBudget) {
  return new EverydayToolError(
    budget.full
      ? `The pod holds more items than one call can read (${budget.most}). Try something narrower.`
      : "The pod took too long to answer. Try again, or ask for a narrower range.",
  );
}

/** A change may need several fresh reads, e.g. on a conflict or to find a
 * previous completion. Keep one outer cap across those reads and the access
 * checks made by the writer. Never let a late read start another mutation. */
export function limitChange<Input, Result>(
  source: PodPort,
  listTool: string,
  change: (pod: PodPort, input: Input) => Promise<Result>,
) {
  return async (input: Input): Promise<Result> => {
    // A recurring task needs a verified completion copy and a second write.
    // Keep individual searches bounded and respect any explicit whole-call
    // deadline. By default distinguish steady progress from a stalled step.
    const { budget, timeout } = readBudget(source, POD_WRITE_TIMEOUT_MS);
    let stall: ReturnType<typeof setTimeout> | undefined;
    let mayHaveWritten = false;
    const run = async <T>(url: string, action: () => Promise<T>, writing = false) => {
      if (budget.spent || !budget.claim(url)) throw new ReadBudgetSpent();
      const previous = mayHaveWritten;
      if (writing) mayHaveWritten = true;
      try {
        return await withPodFetchLimits((fetcher) => budget.wrap(fetcher), action);
      } catch (error) {
        if (writing && status(error) === 412) mayHaveWritten = previous;
        throw error;
      } finally {
        if (!budget.spent) stall?.refresh();
      }
    };
    const { head, audience } = source;
    const pod: PodPort = {
      root: source.root,
      webId: source.webId,
      read: (url, options) => run(url, () => source.read(url, options)),
      list: (url) => run(url, () => source.list(url)),
      write: (url, bytes, type, condition) =>
        run(url, () => source.write(url, bytes, type, condition), true),
      delete: (url, condition) => run(url, () => source.delete(url, condition), true),
      ...(head ? { head: (url: string) => run(url, () => head.call(source, url)) } : {}),
      ...(audience
        ? {
            audience: (url: string, owner: string) =>
              run(url, () => audience.call(source, url, owner)),
          }
        : {}),
    };
    configurePodSearchLimits(pod, podSearchLimits(source));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      const expire = () => {
        budget.stop();
        reject(new ReadBudgetSpent());
      };
      timer = setTimeout(expire, timeout);
      if (podSearchLimits(source)?.maxTimeMs === undefined)
        stall = setTimeout(expire, POD_READ_TIMEOUT_MS);
    });
    try {
      return await Promise.race([change(pod, input), deadline]);
    } catch (error) {
      if (!budget.spent) throw error;
      if (!mayHaveWritten) throw exhausted(budget);
      throw new EverydayToolError(
        `The pod did not confirm the whole change before the limit. It may already be saved. Check with ${listTool} and check sharing before trying again.`,
      );
    } finally {
      clearTimeout(timer);
      clearTimeout(stall);
      budget.stop();
    }
  };
}

/** Run one tool call's reads under a single deadline and resource limit. */
export async function withAppReader<T>(
  source: PodPort,
  operation: (reader: AppReader) => Promise<T>,
): Promise<T> {
  const { budget, timeout } = readBudget(source);
  const claim = (url: string) => {
    if (!budget.claim(url)) throw new ReadBudgetSpent();
  };
  const head = source.head;
  const pod: PodPort = {
    root: source.root,
    webId: source.webId,
    write: async () => {
      throw new Error("write disabled: a read cannot write");
    },
    delete: async () => {
      throw new Error("write disabled: a read cannot write");
    },
    async read(url, options) {
      claim(url);
      return source.read(url, options);
    },
    async list(url) {
      claim(url);
      return source.list(url);
    },
    ...(head
      ? {
          async head(url: string) {
            claim(url);
            return head.call(source, url);
          },
        }
      : {}),
  };
  let expire: () => void = () => {};
  const expired = new Promise<never>((_resolve, reject) => {
    expire = () => reject(new ReadBudgetSpent());
  });
  // Nothing may be waiting for it when the time runs out.
  expired.catch(() => {});
  const timer = setTimeout(() => {
    budget.stop();
    expire();
  }, timeout);
  try {
    return await withPodFetchLimits(
      (fetcher) => budget.wrap(fetcher),
      async () => {
        const places = await Promise.race([withheldPlaces(pod, source), expired]).catch((error) => {
          // Discovery hides its reasons; running out of budget is one to give.
          throw budget.spent ? new ReadBudgetSpent() : error;
        });
        return operation(new AppReader(pod, budget, expired, places));
      },
    );
  } catch (error) {
    if (error instanceof ReadBudgetSpent || (budget.spent && isUnknown(error)))
      throw exhausted(budget);
    throw error;
  } finally {
    clearTimeout(timer);
    budget.stop();
  }
}

function isUnknown(error: unknown): boolean {
  return (
    !(error instanceof EverydayToolError) &&
    podOutputError(error).message === "Pod operation failed"
  );
}

/** A short, stable name for an item: its path inside the pod. */
export function itemId(pod: PodPort, url: string): string {
  return url.slice(pod.root.length);
}

/** The id of another item that a file names, when it is one that could be in this pod. */
export function linkedId(pod: PodPort, iri: string): string | undefined {
  try {
    const url = podScopedUrlOrUndefined({ podRoot: pod.root }, iri);
    return url && url.length <= MAX_URL ? itemId(pod, documentUrl(url)) || undefined : undefined;
  } catch {
    return undefined;
  }
}

/** Accept the id a tool returned, or the item's full address. */
export function itemUrl(pod: PodPort, id: string, listTool: string): string {
  let url: string | undefined;
  try {
    const parsed = new URL(id, pod.root);
    if (!parsed.search && !parsed.username && !parsed.password) {
      parsed.hash = "";
      url = podScopedUrlOrUndefined({ podRoot: pod.root }, parsed.href);
    }
  } catch {
    // Not an address.
  }
  if (!url || url.endsWith("/"))
    throw new EverydayToolError(`That id is not an item in this pod. Use an id from ${listTool}.`);
  return url;
}
