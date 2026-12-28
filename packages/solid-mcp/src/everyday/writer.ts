// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * Writes made by the everyday tools. They go through the same guarded {@link PodOutput} as
 * `pod_write`, are create-only or conditional on the version just read, and only add text to a
 * place whose readers were checked first.
 */
import type { Term } from "@rdfjs/types";
import { DataFactory, type Term as N3Term, Store, termToId } from "n3";
import { parseBoundedRdf, serializeBoundedTurtle } from "../bounded-rdf.js";
import { mediaType } from "../content.js";
import { hasOwnAccess, ownerAudience, sameInheritedAccess } from "../context-access.js";
import {
  MUTATION_DISCOVERY_UNAVAILABLE,
  strongWriteEtag,
  WRITE_CONFLICT,
  WRITE_ETAG_REQUIRED,
} from "../generic-mutation.js";
import { status } from "../memory-context.js";
import { PodOutput, podOutputError } from "../output.js";
import { PERSONAL_DATA_DENIED } from "../personal-data.js";
import { withPodReadLimits } from "../pod-operation.js";
import type { PodConditions, PodPort } from "../pod-port.js";
import { EverydayToolError } from "./error.js";
import { type AppDocument, withAppReader } from "./reader.js";

export const ALLOW_SHARED =
  "Set true only after the person has said it is fine for other people to see this.";

/**
 * For adding blank nodes to a document that was read: another copy of the parser may have named
 * the ones in it with the same counter.
 */
export const FRESH: typeof DataFactory = {
  ...DataFactory,
  blankNode: (label) => DataFactory.blankNode(label ?? `n${crypto.randomUUID()}`),
};

async function audience(pod: PodPort, url: string) {
  try {
    return await withPodReadLimits(() => ownerAudience(pod, url, pod.webId));
  } catch {
    return "unverifiable" as const;
  }
}

function unconfirmed(error: unknown, listTool: string): unknown {
  return error instanceof EverydayToolError ||
    podOutputError(error).message !== "Pod operation failed"
    ? error
    : new EverydayToolError(
        `The pod did not confirm the save. Check with ${listTool} before trying again, so it is not saved twice.`,
      );
}

/** The place must be private to the owner, or shared with their consent. */
async function requireAudience(
  pod: PodPort,
  url: string,
  {
    place,
    allowShared,
    removingIn,
  }: { place: string; allowShared?: boolean | undefined; removingIn?: string | undefined },
): Promise<"private" | "shared"> {
  const before = await audience(pod, url);
  if (before === "unverifiable")
    throw new EverydayToolError(
      `This pod could not confirm who can see ${place}, so nothing was ${removingIn ? "removed" : "saved"}. The person can check its sharing in their pod, or do this in the app.`,
    );
  // Removing takes no consent to share, so asking for it would lead nowhere.
  if (before === "shared" && !allowShared && removingIn)
    throw new EverydayToolError(
      `Other people can see ${place}, so nothing was removed. Ask the person to do this in the ${removingIn} app.`,
    );
  if (before === "shared" && !allowShared)
    throw new EverydayToolError(
      `Other people can see ${place}, so nothing was saved. Ask the person whether that is fine; if it is, call again with allowShared: true.`,
    );
  return before;
}

/** A name that matched nothing may belong to a place that failed to open. */
export function maybeUnreadable(what: string, closed: string, app: string): EverydayToolError {
  return new EverydayToolError(
    `${what} was not found, but could be among what could not be read: ${closed}. Try again; if it keeps happening, ask the person to look in the ${app} app.`,
  );
}

/** For a place that is there but closed to us: never advise replacing what nobody could read. */
export function unreadablePlace(what: string, app: string): EverydayToolError {
  return new EverydayToolError(
    `${what} could not be read, so nothing was saved. Try again; if it keeps happening, ask the person to open it in the ${app} app.`,
  );
}

export interface NewItem {
  place: string;
  app: string;
  listTool: string;
  allowShared?: boolean | undefined;
  /**
   * An item whose words this one repeats and nothing more. In a place shared in just the same
   * way nobody new can see them, so that needs no further consent.
   */
  repeats?: string | undefined;
  /** This is the copy an app keeps in its Trash of an item that is being removed. */
  removing?: boolean | undefined;
}
/** A new document can be checked before retiring its source and taken back on conflict. */
export type TakeBack = (() => Promise<boolean>) & { confirmed: () => Promise<boolean> };

/** A successful DELETE may only mean that the request was queued. */
async function gone(output: PodOutput, url: string): Promise<boolean> {
  try {
    const { exists } = await output.head(url);
    if (exists !== undefined) return !exists;
    try {
      await output.read(url, { redirect: "error" });
    } catch (error) {
      return status(error) === 404;
    }
  } catch {
    // An unreadable resource may still be there.
  }
  return false;
}

async function sharedAlike(pod: PodPort, a: string, b: string): Promise<boolean> {
  try {
    return await withPodReadLimits(() => sameInheritedAccess(pod, a, b));
  } catch {
    return false;
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.byteLength === b.byteLength && a.every((value, at) => value === b[at]);

/** Discover protected paths first. Check who can read new words at the
 * actual send, then check again if the pod may have lost the reply. */
async function writeWords(
  pod: PodPort,
  output: PodOutput,
  url: string,
  body: Uint8Array,
  condition: PodConditions,
  options: Pick<NewItem, "place" | "allowShared" | "listTool" | "repeats"> & {
    removingIn?: string | undefined;
    mayHaveWritten?: (() => void) | undefined;
  },
) {
  let before: "private" | "shared" | undefined;
  try {
    const { etag } = await output.write(url, body, "text/turtle", condition, async (send) => {
      const alike = options.repeats !== undefined && (await sharedAlike(pod, options.repeats, url));
      before = await requireAudience(pod, url, {
        ...options,
        allowShared: options.allowShared || alike,
      });
      return send();
    });
    options.mayHaveWritten?.();
    return { etag, before };
  } catch (error) {
    if (
      before === undefined &&
      error instanceof Error &&
      [PERSONAL_DATA_DENIED, MUTATION_DISCOVERY_UNAVAILABLE].includes(error.message)
    )
      throw new EverydayToolError(
        `The pod could not confirm access to ${options.place}, so nothing was ${options.removingIn ? "removed" : "saved"}. Check its sharing in the app.`,
      );
    const code = status(error);
    const uncertain =
      before !== undefined &&
      !conflicted(error) &&
      (!code || code < 300 || code === 408 || code >= 500);
    if (uncertain) options.mayHaveWritten?.();
    if (uncertain && before === "private" && (await audience(pod, url)) !== "private")
      throw new EverydayToolError(
        `The pod did not confirm the save or that it stayed private. Others may have read it. Check with ${options.listTool} and check sharing before trying again.`,
      );
    throw error;
  }
}

/**
 * Create a document that must not exist yet. `place` names where it goes in words, for example
 * `the list "Shopping"`, and `app` the app that shows it.
 */
export async function createDocument(
  pod: PodPort,
  url: string,
  dataset: Store,
  options: NewItem,
): Promise<TakeBack> {
  const output = new PodOutput(pod);
  const body = new TextEncoder().encode(serializeBoundedTurtle(dataset));
  let etag: string | undefined;
  let before: "private" | "shared" | undefined;
  try {
    ({ etag, before } = await writeWords(
      pod,
      output,
      url,
      body,
      { ifNoneMatch: "*" },
      {
        ...options,
        removingIn: options.removing ? options.app : undefined,
      },
    ));
  } catch (error) {
    if (conflicted(error) || (error instanceof Error && error.message === WRITE_ETAG_REQUIRED))
      throw unreadablePlace(`${options.place.replace(/^t/, "T")} already exists but`, options.app);
    throw unconfirmed(error, options.listTool);
  }
  const readCopy = () => output.read(url, { accept: "text/turtle", redirect: "error" });
  const confirmed = async () => {
    try {
      const saved = await readCopy();
      if (saved.isContainer) return false;
      if (mediaType(saved.contentType) === "text/turtle" && sameBytes(saved.body, body))
        return true;
      // A pod may have reserialized the Turtle. Preserve every statement,
      // including details the app itself would not display.
      const text = new TextDecoder("utf-8", { fatal: true }).decode(saved.body);
      return sameStatements(
        dataset,
        await parseBoundedRdf(text, mediaType(saved.contentType), url),
      );
    } catch {
      return false;
    }
  };
  const takeBack = Object.assign(
    async () => {
      try {
        // A sync can restore identical words as a new version. A readback
        // proves the copy is there, but only the PUT receipt lets us undo it.
        if (!etag || !strongWriteEtag(etag)) return false;
        await output.delete(url, { ifMatch: etag });
        return await gone(output, url);
      } catch {
        return false;
      }
    },
    { confirmed },
  );
  if (before === "shared") return takeBack;
  // Sharing may have changed in between, or a stray access file may have been waiting for this
  // name. Take the document back rather than leave private text where others can read it.
  if ((await audience(pod, url)) === "private") return takeBack;
  throw new EverydayToolError(
    (await takeBack())
      ? `The pod could not confirm that ${options.place} is private, so the new item was removed again. Others may have read it.`
      : `The pod could not confirm that ${options.place} is private. The new item could not be removed with certainty. Others may have read it. Tell the person to check its sharing.`,
  );
}

/** Assign distinct, local labels in encounter order. Changed ordering can make
 * a lost reply inconclusive, but two unrelated blank nodes can never collapse
 * into one and falsely confirm a write. */
function sameStatements(a: Store, b: Store): boolean {
  const text = (store: Store) => {
    const labels = new Map<string, number>();
    const label = (term: N3Term) => {
      if (term.termType !== "BlankNode") return termToId(term);
      if (!labels.has(term.value)) labels.set(term.value, labels.size);
      return labels.get(term.value);
    };
    return store
      .getQuads(null, null, null, null)
      .map(({ subject, predicate, object, graph }) =>
        JSON.stringify([subject, predicate, object, graph].map(label)),
      )
      .sort()
      .join("\n");
  };
  return a.size === b.size && text(a) === text(b);
}

/**
 * Replace a document with the version worked out from it, or remove it when `next` is null.
 * Only over the version that was read. When the pod gives no clear answer, look at what is
 * there: `undone` is called only once it is certain that nothing changed.
 */
export async function replaceDocument(
  pod: PodPort,
  source: AppDocument,
  next: Store | null,
  { listTool, undone }: { listTool: string; undone?: TakeBack | undefined },
): Promise<void> {
  const nothing = async (message: string) => {
    const clean = undone ? await undone() : true;
    return new EverydayToolError(
      clean
        ? message
        : `The change was only half made. The new copy may still be there. Check with ${listTool} before trying again to avoid making another copy.`,
    );
  };
  if (!source.etag || !strongWriteEtag(source.etag)) {
    throw await nothing(WRITE_ETAG_REQUIRED);
  }
  if (undone && !(await undone.confirmed()))
    throw new EverydayToolError(
      `The pod did not confirm the new copy, so the original was left alone. Check with ${listTool} before trying again.`,
    );
  const output = new PodOutput(pod);
  try {
    if (next)
      await output.write(
        source.url,
        new TextEncoder().encode(serializeBoundedTurtle(next)),
        "text/turtle",
        { ifMatch: source.etag },
      );
    else await output.delete(source.url, { ifMatch: source.etag });
  } catch (error) {
    if (conflicted(error))
      throw await nothing(
        "Someone else changed this at the same moment, so nothing was saved. Look it up again and retry.",
      );
    let now: AppDocument | undefined;
    try {
      now = await withAppReader(pod, (reader) => reader.document(source.url));
      // A non-RDF response, a container or a withheld document also looks
      // absent to the app reader. Require independent evidence of deletion.
      const code = status(error);
      if (
        !next &&
        !now &&
        (!code || code >= 500) &&
        podOutputError(error).message === "Pod operation failed" &&
        (await output.head(source.url)).exists === false
      )
        return;
    } catch {
      throw new EverydayToolError(
        `The pod did not confirm the change. Check with ${listTool} before trying again: it may have worked, or be half done.`,
      );
    }
    if (next && now?.url === source.url && sameStatements(now.dataset, next)) return;
    if (now?.url === source.url && now.etag === source.etag) {
      // A queued request or a gateway timeout can come back before the pod
      // finishes. Removing the backup here could lose both copies.
      const code = status(error);
      if (undone && (!code || code < 300 || code === 408 || [502, 503, 504].includes(code)))
        throw new EverydayToolError(
          `The pod did not confirm the change. It may be half made, so the new copy was kept. Check with ${listTool} before trying again.`,
        );
      const refused = podOutputError(error).message;
      throw await nothing(
        refused === "Pod operation failed"
          ? "The pod did not accept the change, so nothing was saved. Try again in a moment."
          : refused,
      );
    }
    throw new EverydayToolError(
      `The pod did not confirm the change. Check with ${listTool} before trying again: it may have worked, or be half done.`,
    );
  }
  // A queued removal can still happen later. Keep the new copy in that case.
  if (!next && !(await gone(output, source.url)))
    throw new EverydayToolError(
      `The pod did not confirm the removal. Check with ${listTool} before trying again.`,
    );
}

/** Read the item to change or remove. */
export async function openItem(pod: PodPort, url: string, missing: string): Promise<AppDocument> {
  const document = await withAppReader(pod, (reader) => reader.document(url));
  if (!document) throw new EverydayToolError(missing);
  return document;
}

/**
 * The same statements under another address: what the document says about itself or its parts
 * then names the new one. Everything else in it, known here or not, is kept as it is.
 */
export function relocated(dataset: Store, from: string, to: string): Store {
  const moved = <T extends Term>(term: T): T =>
    term.termType === "NamedNode" && (term.value === from || term.value.startsWith(`${from}#`))
      ? (DataFactory.namedNode(to + term.value.slice(from.length)) as Term as T)
      : term;
  const copy = new Store();
  for (const quad of dataset)
    copy.addQuad(moved(quad.subject), quad.predicate, moved(quad.object), quad.graph);
  return copy;
}

/** These say that something else is worth a look, not that it is part of the item. */
const MENTIONS: ReadonlySet<string> = new Set([
  "http://www.w3.org/2000/01/rdf-schema#seeAlso",
  "http://purl.org/dc/terms/relation",
  "http://purl.org/dc/terms/references",
]);

/**
 * Removing an item removes its whole file, so everything in the file must be about it: the item
 * itself and what it leads to. `others` are the items it names that stand on their own.
 */
export function requireNothingElse(
  dataset: Store,
  item: string,
  { what, instead, others = [] }: { what: string; instead: string; others?: readonly string[] },
): void {
  const apart = new Set(others.map((iri) => termToId(DataFactory.namedNode(iri))));
  const own = new Set([item]);
  // A set that grows while it is walked is walked to its end.
  for (const id of own)
    for (const { predicate, object } of dataset.getQuads(id, null, null, null)) {
      if (object.termType === "Literal" || apart.has(termToId(object))) continue;
      if (object.termType === "BlankNode" || !MENTIONS.has(predicate.value))
        own.add(termToId(object));
    }
  if (dataset.getSubjects(null, null, null).every((subject) => own.has(termToId(subject)))) return;
  throw new EverydayToolError(
    `The file that holds this ${what} also holds something else, which would be lost, so nothing was removed. Tell the person, or ${instead} instead.`,
  );
}

/** Moving an item would lose sharing set on it alone, so that is left to the app. */
export async function requireNoOwnAccess(pod: PodPort, url: string, app: string): Promise<void> {
  let own: boolean | "acp" | undefined;
  try {
    own = await withPodReadLimits(() => hasOwnAccess(pod, url));
  } catch {
    // Unknown, as below.
  }
  if (typeof own !== "boolean") {
    const seenBy = await audience(pod, url);
    // Nothing is lost while the ACP rules in force name only the owner. A WAC lookup that failed
    // may have hidden rules of the item's own, so that is not enough there.
    if (own === "acp" && seenBy === "private") return;
    if (seenBy === "shared")
      throw new EverydayToolError(
        `Other people can see this, and the way it is shared could be lost. Ask the person to do this in the ${app} app.`,
      );
    own = undefined;
  }
  if (own !== false)
    throw new EverydayToolError(
      own
        ? `This has sharing settings of its own, which would be lost. Ask the person to do this in the ${app} app.`
        : `This pod could not confirm who can see this, so nothing was changed. Ask the person to do this in the ${app} app.`,
    );
}

const conflicted = (error: unknown) =>
  status(error) === 412 || (error instanceof Error && error.message === WRITE_CONFLICT);

/**
 * Change an existing document: read it, apply `change`, and save only if nobody else saved in
 * between. After one conflict the change is applied afresh to the newer version; never a third
 * time, and never over a version that was not read. New words, which `change` reports as
 * `newText`, need the same consent as a new item.
 */
export async function updateDocument<T extends { newText: boolean }>(
  pod: PodPort,
  /** A lookup can recheck app membership on each attempt, including after a conflict. */
  source: string | (() => Promise<AppDocument>),
  options: {
    listTool: string;
    missing: string;
    place: string;
    allowShared?: boolean | undefined;
    /** A second document may now refer to a new file, even if the reply was lost. */
    mayHaveWritten?: (() => void) | undefined;
  },
  change: (document: AppDocument) => T,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const document =
      typeof source === "string" ? await openItem(pod, source, options.missing) : await source();
    const result = change(document);
    if (!document.etag || !strongWriteEtag(document.etag)) throw new Error(WRITE_ETAG_REQUIRED);
    const output = new PodOutput(pod);
    const body = new TextEncoder().encode(serializeBoundedTurtle(document.dataset));
    const condition = { ifMatch: document.etag };
    let seenBy: "private" | "shared" | undefined;
    try {
      if (result.newText)
        seenBy = (await writeWords(pod, output, document.url, body, condition, options)).before;
      else await output.write(document.url, body, "text/turtle", condition);
    } catch (error) {
      if (!conflicted(error)) throw unconfirmed(error, options.listTool);
      if (attempt > 0)
        throw new EverydayToolError(
          "Someone else kept changing this at the same time, so nothing was saved. Try again in a moment.",
        );
      continue;
    }
    // Sharing may have changed in between. Unlike a new item, this one can't be taken back.
    if (seenBy === "private" && (await audience(pod, document.url)) !== "private")
      throw new EverydayToolError(
        `The change was saved in ${options.place}, but the pod could not confirm that it is private. Tell the person to check its sharing.`,
      );
    return result;
  }
}
