// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import {
  build,
  compileForm,
  formToShapes,
  parse,
  serialize,
  validate as validateShape,
} from "@jeswr/shacl-forms";
import { isAuxiliaryResource, type StorageClient, StorageError } from "@jeswr/storage-client";
import { Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { mapConcurrent } from "@/lib/parallel";
import type { Answer } from "../answers";
import { fileName, MAX_FILE_BYTES, pictureType } from "../files";
import { answersFolder, fileOwner, PICTURE_NAME, picturesFolder, pictureUrl } from "../form-url";
import {
  atAddress,
  type FormModel,
  type FormValues,
  formFrom,
  otherField,
  picturesOf,
  rightAnswers,
  shapeOf,
  storable,
  withRight,
} from "../questions";
import { recordSingles } from "../seen";
import { addEnvelope, addFileName, readEnvelope, readFileName } from "./envelope";
import { addExtras, addRightAnswers, readRightAnswers } from "./extras";
import { preserveProperties } from "./retained";

export const validate = (form: FormModel, values: FormValues) =>
  validateShape(shapeOf(form), values);

/** The whole document a form is kept in. */
function documentOf(form: FormModel): Store {
  const whole = storable(form);
  const graph = formToShapes(shapeOf(whole));
  addExtras(graph, whole);
  return graph;
}

export interface StoredForm {
  /** The document the form is kept in. */
  url: string;
  etag: string | null;
  modified: Date | null;
  model: FormModel;
  /** The admitted document as read, before adding any private quiz answers. */
  source?: { dataset: DatasetCore; model: FormModel };
  /** The file at a removed picture's address belonged to a different version. */
  keptPicture?: true;
  /** The form is reserved for permanent deletion. Only finishing it is safe. */
  erasing?: true;
  /**
   * A quiz has its right answers in a document of their own, which only the author can open. This
   * is that document as it was read.
   */
  key?: { etag: string | null; graph: DatasetCore };
}
export interface ReceivedAnswers {
  answers: Answer[];
  /** Versions belonging to this view, including its unreadable items and named uploads. */
  versions?: ReadonlyMap<string, string | null>;
  /** The store's exact retry keys in answer order, for readers joining several pages. */
  retryKeys?: readonly string[];
  /** Documents that hold no answer to this form that can be read. */
  unreadable: string[];
  /** A previously listed answer disappeared during this read. Exports can ask for a retry. */
  vanished?: boolean;
  /** Which part of everything received this is, newest first, starting at 0. */
  page: number;
  pages: number;
  /** When the newest document arrived, whether or not it can be read. */
  newest: Date | undefined;
  /** Count for callers that have just one number for the notice. */
  newestCount?: number;
  /** First arrivals at this time, including comparisons made only in Forms. */
  newestDistinct?: number;
  /** Files at that same time, including copies seen in this listing. */
  newestFiles?: number;
  /** How many answers there are on all pages, before any is read. */
  total: number;
}

/** So much was sent to this form that its answers folder can't be listed. */
export class TooManyAnswersError extends Error {
  constructor(options?: ErrorOptions) {
    super("Too much was sent to this form to list it.", options);
    this.name = "TooManyAnswersError";
  }
}

/** Another tab or app saved this form since it was read. `latest` is what it saved. */
export class FormChangedError extends Error {
  constructor(readonly latest: StoredForm) {
    super("This form was changed somewhere else.");
    this.name = "FormChangedError";
  }
}

/** The file was left alone because this tab could not keep it for Undo. */
export class PictureKeptError extends Error {}

/** Anyone can write to an open form's answers folder, so everything read from it has a limit. */
export const MAX_ANSWER_BYTES = 128 * 1024;
export const ANSWERS_PER_PAGE = 500;
const MAX_LISTED = 50_000;
/** Files are sent before the answer they belong to, so one without an answer may still get it. */
const FILE_WAITS_MS = 86_400_000;
export const MAX_LISTING_BYTES = 8 * 1024 * 1024;
export const MAX_FORM_BYTES = 1024 * 1024;
/** Browsers refuse a request that outlives its page when its body is larger than this. */
const MAX_KEEPALIVE_BYTES = 60 * 1024;

/** Two writes met: the document is not, or no longer, what the writer took it for. */
const clash = (error: unknown) =>
  error instanceof StorageError &&
  (error.code === "precondition-failed" || error.code === "conflict");
const missing = (error: unknown) => error instanceof StorageError && error.code === "not-found";
/** Remove a demo document. One that is already gone is fine. */
export async function discard(storage: StorageClient, url: string) {
  try {
    const { etag } = await storage.head(url, { revalidate: true });
    await storage.delete(url, { recursive: false, ...(etag ? { ifMatch: etag } : {}) });
  } catch (error) {
    if (!missing(error)) throw error;
  }
}
/** Unknown settings can still name a file. These values may prevent a deletion,
 * but can never supply an address to read, share or delete. */
function referencedPictures(model: FormModel, dataset?: DatasetCore) {
  const names = picturesOf(model);
  for (const { object } of dataset ?? []) {
    const name = object.value.slice(object.value.lastIndexOf("/") + 1);
    if (PICTURE_NAME.test(name)) names.add(name);
  }
  return names;
}

/** Only a file of the expected picture type can be shared or taken away with a form. */
export function isPictureFile(name: string, contentType: string | null) {
  return PICTURE_NAME.test(name) && contentType?.split(";")[0] === pictureType(name);
}

// An empty record is distinct from an older form with no record. Never
// write a deletion that the next read would reject as too large.
const EMPTY_RECEIPT = "# forms-files-v1 \n";
function fittingReceipt(turtle: string, receipt: string) {
  if (!receipt) return "";
  const room = MAX_FORM_BYTES - new TextEncoder().encode(turtle).byteLength;
  if (room < EMPTY_RECEIPT.length)
    throw new Error("This form is too large to record the deletion.");
  return receipt.length <= room ? receipt : EMPTY_RECEIPT;
}

export const strongVersion = (etag: string | null): etag is string =>
  !!etag && /^"[^"\r\n]*"$/.test(etag);
async function fileStamp(form: string, url: string, etag: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([form, url, etag]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function deleteVersion(storage: StorageClient, url: string, etag: string) {
  try {
    await storage.delete(url, { ifMatch: etag });
  } catch (error) {
    if (clash(error)) return false;
    if (!missing(error)) throw error;
  }
  return true;
}
async function sameBytes(a: Blob, b: Blob) {
  const chosen = new Uint8Array(await a.arrayBuffer());
  const existing = new Uint8Array(await b.arrayBuffer());
  return chosen.length === existing.length && chosen.every((byte, i) => byte === existing[i]);
}

export async function exists(storage: StorageClient, url: string): Promise<boolean> {
  try {
    await storage.head(url, { revalidate: true });
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}
/** Make a folder unless it is there. A new one is as private as the folder it is in. */
export async function makeFolder(storage: StorageClient, url: string): Promise<void> {
  if (await exists(storage, url)) return;
  const parent = new URL("..", url).href;
  const name = decodeURIComponent(url.slice(parent.length, -1));
  await storage.create(parent, null, { kind: "container", name });
}
/** A failure of the connection or the sign-in, not of the one document that was asked for. */
const interrupted = (error: unknown) =>
  error instanceof StorageError &&
  ["network", "unauthenticated", "server", "rate-limited"].includes(error.code);

/** The name of a document in the answers folder. Anyone chose it, so it may not even decode. */
function nameOf(url: string): string {
  const name = url.slice(url.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * The form as it reads answers. A choice reworded, or a limit tightened, after people answered must
 * not make their answers disappear, so only each question's kind of value is held to.
 */
export function readingModel(form: FormModel) {
  const shape = shapeOf(form);
  const loose = {
    ...shape,
    fields: shape.fields
      .filter((field) => field.kind !== "node")
      .map((field) => {
        const {
          options,
          minInclusive: _low,
          maxInclusive: _high,
          minLength: _short,
          maxCount: _most,
          pattern: _pattern,
          singleLine: _line,
          ...kept
        } = field;
        const texts = field.kind === "choice" && options?.every((o) => o.termType === "Literal");
        return field.kind !== "choice"
          ? { ...kept, minCount: 0 }
          : texts && field.datatype?.endsWith("#string")
            ? { ...kept, minCount: 0, kind: "text" as const }
            : { ...kept, minCount: 0, ...(options && { options }) };
      }),
  };
  return compileForm(formToShapes(loose), form.shape);
}

/**
 * What else to read: words written beside "Other" while a question offered that, which it no longer
 * does. Apart from the form, so that a long form stays within what one shape can hold.
 */
function onceOther(form: FormModel) {
  const taken = new Set(form.fields.map(({ path }) => path));
  const fields = form.fields
    .filter(({ kind, other }) => !other && ["choice", "text", "multiline"].includes(kind))
    .map(otherField)
    .filter(({ path }) => !taken.has(path));
  if (!fields.length) return undefined;
  return compileForm(formToShapes({ ...shapeOf(form), fields }), form.shape);
}

/** The same identity in Answers, the forms list and notifications. A sender
 * cannot suppress another answer just by giving theirs the same name. */
function answerReader(form: FormModel) {
  const model = readingModel(form);
  const once = onceOther(form);
  return (dataset: DatasetCore) => {
    const { subject, sender } = readEnvelope(dataset, form.shape);
    const values = {
      ...(once && parse(once, subject, dataset)),
      ...parse(model, subject, dataset),
    };
    // Fields are read in model order, but the RDF values of one field are
    // unordered. Keep the supplied order for display. Sort only the comparison.
    const fields = Object.entries(values).map(([key, value]) => [
      key,
      [value]
        .flat()
        .map((item) => JSON.stringify(item))
        .sort(),
    ]);
    const id = JSON.stringify([subject, sender, fields]);
    return { subject, sender, values, id };
  };
}

/** Compare bounded reads without retaining everyone’s words in the listing. */
async function comparisonKey(id: string) {
  const key = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  return String.fromCharCode(...new Uint8Array(key));
}

/** Put one answer into words the author's app can read back, addressed to one form. */
export async function writeAnswer(
  form: FormModel,
  subject: string,
  values: FormValues,
  sender?: string,
  files: ReadonlyMap<string, string> = new Map(),
): Promise<{ graph: Store; body: string }> {
  const graph = build(shapeOf(form), subject, values);
  addEnvelope(graph, subject, { form: form.shape, sender });
  for (const [url, name] of files) addFileName(graph, url, name);
  return { graph, body: await serialize(graph) };
}

export interface FormsStore {
  readonly formsFolder: string;
  /** `pictured`: the forms with a folder for pictures, whether or not they show any now. */
  list(): Promise<{ forms: StoredForm[]; skipped: string[]; pictured: ReadonlySet<string> }>;
  read(url: string): Promise<StoredForm>;
  /** `pictures` are the ones the draft shows, when they are not in the new form's folder yet. */
  create(
    draft: FormModel,
    name?: string,
    pictures?: ReadonlyMap<string, Blob>,
    onKept?: (urls: string[]) => void,
  ): Promise<StoredForm>;
  /**
   * Save over what was read. A picture that is no longer shown is deleted with it, and one that is
   * shown again is put back.
   */
  save(stored: StoredForm, model: FormModel, keepalive?: boolean): Promise<StoredForm>;
  /**
   * What time the storage says it is: the form is written again as it is, and the storage notes
   * when. Null when it doesn't say.
   */
  storageTime(stored: StoredForm): Promise<Date | null>;
  /** A picture of the form, from the form's own folder. */
  picture(form: Pick<FormModel, "shape">, name: string): Promise<Blob>;
  /** Every picture the form shows, by name, except one that is gone. */
  pictures(form: FormModel): Promise<Map<string, Blob>>;
  /** Keep a picture beside the form. Its folder has to be ready (`FormAccessControl.pictures`). */
  addPicture(form: Pick<FormModel, "shape">, name: string, picture: Blob): Promise<void>;
  /** Delete pictures that were left behind when a page closed before the form named them. */
  tidyPictures(stored: StoredForm): Promise<void>;
  /** Deletes the form and every answer to it. Close it first. */
  remove(stored: StoredForm, onKept?: (urls: string[]) => void, reason?: "expiry"): Promise<void>;
  /** How many answers are in the folder, counting a retried answer once. */
  count(form: FormModel): Promise<number>;
  /** When each answer first arrived, newest first. */
  arrivals(form: FormModel): Promise<(Date | undefined)[]>;
  /** Include the listing when comparing with this device's last visit. */
  arrivalSummary(form: FormModel): Promise<{
    times: (Date | undefined)[];
    listed: (Date | undefined)[];
  }>;
  /** One page of answers, newest first. A page past the end gives the last one. */
  answers(form: FormModel, page?: number): Promise<ReceivedAnswers>;
  /** Bind the selection before asking for confirmation. Confirming returns the addresses kept. */
  prepareAnswerDeletion(
    urls: readonly string[],
    form: FormModel,
    selection: ReceivedAnswers,
  ): Promise<() => Promise<string[]>>;
  /** A file that came with an answer. It can be anything, whatever its name says. */
  file(url: string, form: FormModel, options?: { maxBytes?: number }): Promise<Blob>;
  /** Keep the person's own copy of an answer they sent, in a folder only they can open. */
  keepCopy(form: FormModel, values: FormValues): Promise<void>;
}

/** Session-scoped comparison keys, never answer text or an RDF dataset. */
export type AnswerChecks = Map<
  string,
  { stamp: string; schema: string } & ({ key: string } | { retryAt: number })
>;

export function createFormsStore(options: {
  checks?: AnswerChecks;
  storage: StorageClient;
  /** Atomic folder versions supplied by the transport for pending child deletions. */
  parentVersions?: Map<string, string | undefined>;
  formsFolder: string;
  /** Resolves with the person's own folder for copies once it is known to be theirs alone. */
  copiesFolder: () => Promise<string>;
  /** The same for the right answers to their quizzes. */
  keysFolder: () => Promise<string>;
}): FormsStore {
  const { storage, formsFolder } = options;
  /** The last thing this tab tried to save, to recognise its own save after a lost reply. */
  const attempts = new Map<string, Store>();
  /** A cached answer and its version must always come from the same read. */
  const read = new Map<string, CheckedAnswer>();
  const arrivalSummary = async (form: FormModel, dates = true) => {
    const listing = await listedArrivals(storage, form.shape, dates, read, options.checks);
    return { times: await listing.distinct(form), listed: listing.times };
  };
  /** Pictures that were shown or added in this tab, so that Undo can put a deleted one back. */
  const held = new Map<string, { blob: Blob; etag: string | null }>();
  const uploads = new Map<string, { etag: string; blob: Blob }>();
  const removed = new Set<string>();
  const readPicture = async (url: string, name: string) => {
    const file = await storage.read(url, { maxBytes: MAX_FILE_BYTES, revalidate: true });
    const bytes = await file.bytes();
    if (file.status !== 200 || !bytes.length || !isPictureFile(name, file.contentType))
      throw new Error("This file could not be read as a picture.");
    return {
      blob: new Blob([new Uint8Array(bytes)], { type: pictureType(name) as string }),
      etag: file.etag,
    };
  };
  const picture = async ({ shape }: Pick<FormModel, "shape">, name: string) => {
    const url = pictureUrl(shape, name);
    const found = held.get(url) ?? (await readPicture(url, name));
    held.set(url, found);
    return found.blob;
  };
  const addPicture = async ({ shape }: Pick<FormModel, "shape">, name: string, blob: Blob) => {
    const url = pictureUrl(shape, name);
    if (blob.type !== pictureType(name) || !blob.size || blob.size > MAX_FILE_BYTES)
      throw new Error("Choose a picture under 10 MB.");
    let etag: string | null;
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const added = await storage.create(picturesFolder(shape), bytes, {
        name,
        contentType: blob.type,
      });
      etag = added.etagSource === "response" ? added.etag : null;
      if (strongVersion(added.etag)) uploads.set(url, { etag: added.etag, blob });
    } catch (error) {
      if (!clash(error)) throw error;
      // A lost reply is only a success if these exact bytes were stored.
      const file = await readPicture(url, name);
      if (!(await sameBytes(blob, file.blob))) throw error;
      etag = file.etag;
    }
    held.set(url, { blob, etag });
  };
  // A tag returned by a follow-up HEAD may already be another writer's.
  async function verifiedUpload(url: string) {
    const upload = uploads.get(url);
    if (!upload) return null;
    const copy = await readPicture(url, url.slice(url.lastIndexOf("/") + 1));
    return copy.etag === upload.etag && (await sameBytes(copy.blob, upload.blob))
      ? upload.etag
      : null;
  }
  // Bind retries to the file present when this draft first tried to remove it.
  const versions = new WeakMap<StoredForm, Map<string, string | false>>();
  const forUndo = async (stored: StoredForm, name: string): Promise<string | false | undefined> => {
    const url = pictureUrl(stored.model.shape, name);
    const expected = versions.get(stored) ?? new Map<string, string | false>();
    versions.set(stored, expected);
    let listed = false;
    try {
      const { etag, contentType } = await storage.head(url, { revalidate: true });
      listed = true;
      if (!isPictureFile(name, contentType)) {
        expected.set(url, false);
        return false;
      }
      if (!strongVersion(etag))
        throw new PictureKeptError("This picture has no version to delete.");
      if (expected.has(url) && expected.get(url) !== etag) return false;
      expected.set(url, etag);
      const previous = held.get(url);
      if (previous?.etag !== etag) {
        const file = await readPicture(url, name);
        if (file.etag !== etag || (previous && !(await sameBytes(file.blob, previous.blob))))
          return false;
        held.set(url, file);
      }
      return etag;
    } catch (error) {
      if (!expected.has(url) && !held.has(url)) expected.set(url, false);
      if (missing(error) && !listed) return;
      if (error instanceof PictureKeptError) throw error;
      throw new PictureKeptError("The picture could not be kept for Undo.");
    }
  };
  const same = (graph: Store, dataset: DatasetCore) => isomorphic([...graph], [...dataset]);

  /** Where a quiz keeps its right answers: the same name, in a folder that is never opened. */
  const keyUrl = (url: string) =>
    new URL(`marks/${url.slice(formsFolder.length)}`, formsFolder).href;
  const readKey = async (url: string): Promise<StoredForm["key"] | "unread"> => {
    try {
      const { etag, dataset } = await storage.readRdf(keyUrl(url), {
        maxBytes: MAX_FORM_BYTES,
        revalidate: true,
      });
      return { etag, graph: dataset };
    } catch (error) {
      // Right answers that can't be read must not take the form away with them.
      if (interrupted(error)) throw error;
      return missing(error) ? undefined : "unread";
    }
  };
  const readForm = async (url: string) => {
    const result = await storage.readRdf(url, { maxBytes: MAX_FORM_BYTES, revalidate: true });
    const shape = `${url}#form`;
    let model: FormModel;
    let erasing = false;
    try {
      model = formFrom(result.dataset, shape);
    } catch (error) {
      const claim = formFrom(result.dataset, `${url}#deleting`);
      if (!claim.deleted) throw error;
      model = { ...claim, shape };
      erasing = true;
    }
    const found = model.quiz && (await readKey(url));
    // A form that shows people their marks holds the right answers itself.
    if (model.quiz && found === "unread" && !model.fields.some((one) => rightAnswers(one).length))
      model.quiz = { ...model.quiz, unread: true };
    const key = found === "unread" ? undefined : found;
    const right =
      key &&
      readRightAnswers(
        key.graph,
        keyUrl(url),
        model.fields.map(({ path }) => path),
      );
    const stored: StoredForm & { source: NonNullable<StoredForm["source"]> } = {
      url,
      etag: result.etag,
      source: { dataset: result.dataset, model },
      ...(erasing && { erasing: true as const }),
      modified: null,
      model: right
        ? { ...model, fields: model.fields.map((one) => withRight(one, right.get(one.path))) }
        : model,
      // Only a document with answers for this quiz may go with it on deletion.
      ...(key && right?.size ? { key } : {}),
    };
    return { stored, dataset: result.dataset };
  };
  // For older Trash entries, only readable answers and the uploads they
  // name, dated no later than the deletion, can be identified independently.
  const parts = async (form: StoredForm, older?: Date) => {
    const { model } = form;
    const files = new Map<string, string | null>();
    if (model.quiz) {
      const key = keyUrl(form.url);
      if (await exists(storage, key)) files.set(key, older ? null : (form.key?.etag ?? null));
    }
    let answers: string;
    try {
      answers = answersFolder(model.shape);
    } catch {
      return files;
    }
    const pictures = picturesFolder(model.shape);
    const shown = picturesOf(model);
    const readOlder = (older || form.erasing) && answerReader(model);
    const unverified = (folder: string, modified?: Date | null) =>
      older && (folder !== answers || !modified || modified > older);
    for (const folder of [answers, pictures]) {
      try {
        const before = await storage.head(folder, { revalidate: true });
        const children: string[] = [];
        for await (const child of storage.listAll(folder, {
          revalidate: true,
          maxBytes: MAX_LISTING_BYTES,
        })) {
          const { url } = child;
          if (!url.startsWith(folder) || isAuxiliaryResource(url)) continue;
          const name = url.slice(folder.length);
          if (
            child.kind !== "resource" ||
            !/^[^/?#]+$/.test(name) ||
            unverified(folder, child.modified) ||
            (folder === pictures && !shown.has(name))
          ) {
            files.set(url, null);
          } else children.push(url);
        }
        // The folder can also hold a person's own documents. A media type or
        // an upload-shaped name alone cannot identify an answer or its files.
        const uploads = Map.groupBy(children, fileOwner);
        const claimed = new Set<string>();
        await mapConcurrent(children, async (url) => {
          try {
            // A listing can predate a correction. Date the version itself.
            const checked = older && (await storage.head(url, { revalidate: true }));
            if (unverified(folder, checked?.lastModified)) {
              files.set(url, null);
              return;
            }
            if (folder === pictures || fileOwner(url)) {
              const { contentType, etag } =
                checked ?? (await storage.head(url, { revalidate: true }));
              files.set(
                url,
                folder === answers || isPictureFile(url.slice(folder.length), contentType)
                  ? etag
                  : null,
              );
              return;
            }
            const { dataset, etag } = await storage.readRdf(url, {
              maxBytes: MAX_ANSWER_BYTES,
              revalidate: true,
            });
            if (checked && (etag !== checked.etag || !strongVersion(etag))) {
              files.set(url, null);
              return;
            }
            const { subject } = readOlder ? readOlder(dataset) : readEnvelope(dataset, model.shape);
            const id =
              subject.startsWith(answers) &&
              /^([\w-]+)\.ttl#response$/.exec(subject.slice(answers.length))?.[1];
            if (id)
              for (const file of uploads.get(id) ?? [])
                if (readFileName(dataset, file)) claimed.add(file);
            files.set(url, id || (readOlder && subject.startsWith(`${url}#`)) ? etag : null);
          } catch (error) {
            if (missing(error)) return;
            if (folder === pictures || interrupted(error)) throw error;
            files.set(url, null);
          }
        });
        for (const url of children) if (fileOwner(url) && !claimed.has(url)) files.set(url, null);
        files.set(folder, unverified(folder, before.lastModified) ? null : before.etag);
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
    return files;
  };
  async function receiptOf(form: StoredForm) {
    const file = await storage.read(form.url, { revalidate: true, maxBytes: MAX_FORM_BYTES });
    if (file.etag !== form.etag) throw new FormChangedError((await readForm(form.url)).stored);
    const text = await file.text();
    // A damaged or newer record grants no permission to infer one.
    return (
      /^# forms-files-v1 [\da-f ]*\n/.exec(text)?.[0] ??
      (/^# forms-files-/m.test(text) ? EMPTY_RECEIPT : "")
    );
  }
  async function recordParts(form: StoredForm, files: Map<string, string | null>) {
    const tags = await mapConcurrent([...files], async ([url, etag]) =>
      strongVersion(etag) ? fileStamp(form.url, url, etag) : "",
    );
    return `# forms-files-v1 ${tags.join(" ")}\n`;
  }
  async function deleteParts(files: Map<string, string | null>, kept: string[]) {
    for (const [url, etag] of files) {
      const folder = new URL(".", url).href;
      if (!strongVersion(etag) || (url === folder && kept.some((at) => at.startsWith(folder)))) {
        kept.push(url);
        continue;
      }
      // Only a version delivered with the child deletion itself can advance
      // a recorded folder version. A fresh HEAD might name a replacement.
      const tracked = files.get(folder);
      if (tracked) options.parentVersions?.set(url, undefined);
      try {
        if (!(await deleteVersion(storage, url, etag))) kept.push(url);
        const next = options.parentVersions?.get(url);
        if (tracked && next) files.set(folder, next);
      } finally {
        options.parentVersions?.delete(url);
      }
    }
  }
  const put = async (url: string, etag: string | null, body: string, keepalive: boolean) => {
    if (!etag) throw new Error("This form has no version to save over");
    await storage.write(url, body, {
      contentType: "text/turtle",
      ifMatch: etag,
      keepalive: keepalive && new TextEncoder().encode(body).byteLength <= MAX_KEEPALIVE_BYTES,
    });
  };
  /**
   * Write over what was read, unless somebody else has changed it since. Resolves with whether it
   * was written or was there already.
   */
  const putOver = async (
    url: string,
    etag: string | null,
    graph: Store,
    keepalive: boolean,
    retry = true,
    receipt = "",
  ) => {
    const turtle = await serialize(graph);
    const body = fittingReceipt(turtle, receipt) + turtle;
    // Only the tab that actually restored this version may undo its previous access change.
    const previous = attempts.get(url);
    if (retry) attempts.set(url, graph);
    try {
      await put(url, etag, body, keepalive);
    } catch (error) {
      if (!clash(error)) throw error;
      if (!retry) return false;
      const latest = await storage.readRdf(url, { maxBytes: MAX_FORM_BYTES, revalidate: true });
      if (same(graph, latest.dataset)) return true;
      // Only this tab's own earlier save, whose reply was lost, may be written over.
      if (!previous || !same(previous, latest.dataset)) return false;
      await put(url, latest.etag, body, keepalive);
    }
    return true;
  };
  /** Save a quiz's right answers beside the form, and take them away with the quiz. */
  const saveKey = async (
    { url, key, model: before }: Pick<StoredForm, "url" | "key"> & Partial<StoredForm>,
    model: FormModel,
    keepalive = false,
  ): Promise<boolean> => {
    const at = keyUrl(url);
    if (model.quiz?.unread) return true;
    if (!model.quiz) {
      // Only the version seen before the author turned off marking. An unreadable
      // key stays private until the author sets up a new one.
      if (key) {
        try {
          await storage.delete(at, { ifMatch: key.etag as string });
        } catch (error) {
          if (clash(error)) return false;
          if (!missing(error)) throw error;
        }
      }
      return true;
    }
    const graph = new Store();
    addRightAnswers(graph, at, storable(model));
    if (key && before) {
      const original = new Store();
      addRightAnswers(original, at, storable(before));
      preserveProperties(key.graph, original, graph);
    }
    if (key ? same(graph, key.graph) : !graph.size) return true;
    if (key) return putOver(at, key.etag, graph, keepalive);
    const folder = await options.keysFolder();
    const body = await serialize(graph);
    const previous = attempts.get(at);
    const create = async () => {
      await storage.create(folder, body, {
        name: at.slice(folder.length),
        contentType: "text/turtle",
        keepalive,
      });
      attempts.set(at, graph);
      return true;
    };
    try {
      return await create();
    } catch (error) {
      if (!clash(error)) throw error;
      // Its own, from a save whose reply was lost or from before the quiz was turned off.
      const left = await readKey(url);
      if (left === "unread") {
        // A form that showed marks still has a complete copy. Repair only the
        // same damaged file, never a refused read or a concurrent replacement.
        if (!before?.quiz?.shown) return false;
        const { etag } = await storage.head(at, { revalidate: true });
        try {
          await storage.readRdf(at, { maxBytes: MAX_FORM_BYTES, revalidate: true });
          return false;
        } catch (cause) {
          if (!(cause instanceof StorageError && cause.code === "not-rdf")) throw cause;
        }
        return putOver(at, etag, graph, keepalive, false);
      }
      if (!left) return false;
      if (same(graph, left.graph)) return true;
      const original = new Store();
      if (before) addRightAnswers(original, at, storable(before));
      if (
        !before?.quiz?.unread &&
        !same(original, left.graph) &&
        !(previous && same(previous, left.graph))
      )
        return false;
      return putOver(at, left.etag, graph, keepalive);
    }
  };

  return {
    formsFolder,
    async list() {
      const entries = [];
      const pictured = new Set<string>();
      for await (const entry of storage.listAll(formsFolder, { revalidate: true }))
        if (entry.kind !== "resource") {
          const form = entry.url.replace(/-pictures\/$/, ".ttl");
          if (form !== entry.url) pictured.add(form);
        } else if (!isAuxiliaryResource(entry.url)) entries.push(entry);
      const skipped: string[] = [];
      const forms = await mapConcurrent(entries, async ({ url, modified }) => {
        try {
          return { ...(await readForm(url)).stored, modified };
        } catch (error) {
          if (interrupted(error)) throw error;
          skipped.push(url);
          return undefined;
        }
      });
      return { forms: forms.filter((form) => form !== undefined), skipped, pictured };
    },
    read: async (url) => (await readForm(url)).stored,
    async create(draft, name = crypto.randomUUID(), pictures = new Map(), onKept) {
      let url = new URL(`${name}.ttl`, formsFolder).href;
      const shape = `${url}#form`;
      if (draft.quiz && storage.protocol === "solid" && (await exists(storage, keyUrl(url))))
        throw new Error("Another quiz already uses these answers.");
      let folderTag: string | null = null;
      const cleanCopy = async () => {
        const files = new Map<string, string | null>();
        for (const name of pictures.keys()) {
          const address = pictureUrl(shape, name);
          if (uploads.has(address)) files.set(address, await verifiedUpload(address));
        }
        files.set(picturesFolder(shape), folderTag);
        const kept: string[] = [];
        await deleteParts(files, kept);
        return kept;
      };
      const giveUp = async (error: unknown): Promise<never> => {
        if (folderTag) {
          const kept = await cleanCopy().catch(() => [picturesFolder(shape)]);
          if (kept.length) onKept?.(kept);
        }
        throw error;
      };
      if (pictures.size)
        // Before the form, which is private when it is made and so are they.
        try {
          // Reserve a new folder. A name collision must never borrow another form's
          // permissions or remove its pictures when a copy fails.
          const folder = picturesFolder(shape);
          if (await exists(storage, new URL(`${name}.ttl`, formsFolder).href))
            throw new Error("This form already exists.");
          const made = await storage.create(formsFolder, null, {
            name: `${name}-pictures`,
            kind: "container",
          });
          if (made.url !== folder) throw new Error("The picture folder has a different address.");
          folderTag = made.etag;
          for (const [name, blob] of pictures) await addPicture({ shape }, name, blob);
        } catch (error) {
          await giveUp(error);
        }
      const graphAt = (address: string) => documentOf(atAddress(draft, `${address}#form`));
      let graph = graphAt(url);
      if (storage.protocol === "solid") {
        try {
          await storage.create(formsFolder, await serialize(graph), {
            name: `${name}.ttl`,
            contentType: "text/turtle",
          });
        } catch (error) {
          // The reply may have been lost after the form was saved. The read below decides.
          if (!interrupted(error)) await giveUp(error);
        }
      } else {
        // This kind of storage chooses the address, which the form then has to name.
        const reserved = await storage.create(formsFolder, null, { contentType: "text/turtle" });
        url = reserved.url;
        graph = graphAt(url);
        await put(url, reserved.etag, await serialize(graph), false);
      }
      if (!(await saveKey({ url }, draft)))
        throw new FormChangedError((await readForm(url)).stored);
      const { stored, dataset } = await readForm(url);
      if (!same(graph, dataset)) throw new Error("The form was not saved as it was written");
      attempts.delete(keyUrl(url));
      return { ...stored, modified: new Date() };
    },
    async save(stored, model, keepalive = false) {
      const { url } = stored;
      if (stored.erasing) throw new FormChangedError(stored);
      // A caller may only have the model. Reacquire the graph of that exact version.
      let source = stored.source;
      if (!source) {
        const current = (await readForm(url)).stored;
        if (current.etag !== stored.etag || current.erasing) throw new FormChangedError(current);
        source = current.source;
      }
      // The form can still have the same bytes while the key has changed.
      // Check it before disabling marking or disclosing answers in the form.
      let keyGone = false;
      if ((stored.key && !model.quiz) || (model.quiz?.shown && !stored.model.quiz?.shown)) {
        const latest = await readKey(url);
        if (
          latest === "unread" ||
          (latest && (!latest.etag || latest.etag !== stored.key?.etag)) ||
          (!latest && stored.key && model.quiz)
        )
          throw new FormChangedError((await readForm(url)).stored);
        keyGone = !latest && !model.quiz;
      }
      const graph = documentOf(model);
      preserveProperties(source.dataset, documentOf(source.model), graph);
      compileForm(graph, model.shape);
      const used = referencedPictures(model, graph);
      const takingOut = [...picturesOf(stored.model)].filter((name) => !used.has(name));
      // Start with the version at removal, even on page hide. The form may be
      // saved in parallel, but no file goes until we have its bytes for Undo.
      const copies = mapConcurrent(takingOut, async (name) => ({
        name,
        version: await forUndo(stored, name).catch((error: PictureKeptError) => error),
      }));
      const back = (async () => {
        const before = picturesOf(stored.model);
        for (const name of picturesOf(model)) {
          const address = pictureUrl(model.shape, name);
          const file = held.get(address);
          // A delete can succeed even when its reply or a later deletion fails.
          if (
            file &&
            (removed.has(address) || !before.has(name)) &&
            (!(await exists(storage, address)) || removed.has(address))
          )
            await addPicture(model, name, file.blob);
          removed.delete(address);
        }
      })();
      // Nobody should see the form before its pictures, but the last words can't wait for them.
      back.catch(() => {});
      if (!keepalive) await back;
      const form = putOver(
        url,
        stored.etag,
        graph,
        keepalive,
        stored.model.deleted === model.deleted,
        model.deleted
          ? stored.model.deleted
            ? await receiptOf(stored)
            : await recordParts(stored, await parts(stored))
          : "",
      );
      // On the way out there is no time to wait for one save before the other.
      // Deleting a key always waits for the change to the form to arrive first.
      const key = keepalive && model.quiz ? saveKey(stored, model, true) : undefined;
      key?.catch(() => {});
      if (!(await form) || (!keyGone && !(await (key ?? saveKey(stored, model, keepalive)))))
        throw new FormChangedError((await readForm(url)).stored);
      const { stored: saved, dataset } = await readForm(url);
      if (!same(graph, dataset)) throw new FormChangedError(saved);
      await back;
      for (const name of picturesOf(model)) uploads.delete(pictureUrl(model.shape, name));
      // Until the backup is complete this save can be retried. Only delete
      // the recorded version, even if another file now has the same name.
      for (const { name, version } of await copies) {
        if ((await storage.head(url, { revalidate: true })).etag !== saved.etag)
          throw new FormChangedError((await readForm(url)).stored);
        if (version instanceof PictureKeptError) throw version;
        if (version === undefined) continue;
        const address = pictureUrl(model.shape, name);
        removed.add(address);
        if (!version || !(await deleteVersion(storage, address, version))) saved.keptPicture = true;
      }
      // This save is known to have arrived. A later clash is with somebody else.
      attempts.delete(url);
      attempts.delete(keyUrl(url));
      return { ...saved, modified: new Date() };
    },
    async storageTime({ url, etag }) {
      // Keep any fields added by another version of Forms byte for byte.
      const file = await storage.read(url, { maxBytes: MAX_FORM_BYTES, revalidate: true });
      await put(url, etag, await file.text(), false);
      let time: Date | null = null;
      for await (const entry of storage.listAll(formsFolder, { revalidate: true }))
        if (entry.url === url) time = entry.modified;
      return time;
    },
    picture,
    addPicture,
    async pictures(form) {
      const found = new Map<string, Blob>();
      for (const name of picturesOf(form))
        try {
          found.set(name, await picture(form, name));
        } catch (error) {
          if (!missing(error)) throw error;
        }
      return found;
    },
    async tidyPictures(stored) {
      const { url, model } = stored;
      const left: string[] = [];
      const waited = Date.now() - FILE_WAITS_MS;
      const folder = picturesFolder(model.shape);
      for await (const entry of storage.listAll(folder, { revalidate: true }))
        if (
          entry.kind === "resource" &&
          entry.url.startsWith(folder) &&
          PICTURE_NAME.test(entry.url.slice(folder.length)) &&
          entry.modified &&
          Number(entry.modified) < waited
        )
          left.push(entry.url);
      const loose = (form: StoredForm) => {
        const used = referencedPictures(form.model, form.source?.dataset);
        return left.filter((address) => !used.has(address.slice(folder.length)));
      };
      if (!loose(stored).length) return;
      // The form as it is now decides: it may have changed since it was listed.
      for (const address of loose((await readForm(url)).stored)) {
        // A file name and age alone do not establish who uploaded a picture.
        const version = await verifiedUpload(address);
        if (version) await deleteVersion(storage, address, version);
      }
    },
    async remove(form, onKept, reason) {
      const { url, model, erasing } = form;
      let { etag } = form;
      let receipt = model.deleted ? await receiptOf(form) : "";
      // Only a fresh Delete forever can record an older entry's answers.
      // Expiry and Finish deleting always use the record already on file.
      const older =
        model.deleted && !receipt && !erasing && reason !== "expiry"
          ? new Date(model.deleted)
          : undefined;
      const partsNow = await parts(form, older);
      if (model.deleted) {
        // Claim the exact deletion before touching its files. A retry uses
        // the same receipt even after the original tab closes.
        if (!erasing) {
          const turtle = await serialize(documentOf({ ...model, shape: `${url}#deleting` }));
          receipt = fittingReceipt(turtle, older ? await recordParts(form, partsNow) : receipt);
          await put(url, etag, receipt + turtle, false);
        }
        const known = new Set(receipt.trimEnd().split(" "));
        await mapConcurrent([...partsNow], async ([address, version]) => {
          if (!strongVersion(version) || !known.has(await fileStamp(url, address, version)))
            partsNow.set(address, null);
        });
        const { stored } = await readForm(url);
        if (
          !stored.erasing ||
          stored.model.deleted !== model.deleted ||
          !strongVersion(stored.etag) ||
          (erasing && stored.etag !== etag)
        )
          throw new FormChangedError(stored);
        etag = stored.etag;
      }
      const kept: string[] = [];
      await deleteParts(partsNow, kept);
      if (kept.length) onKept?.(kept);
      if (model.deleted) await storage.delete(url, { ifMatch: etag as string });
      else await discard(storage, url);
    },
    count: async (form) => (await arrivalSummary(form, false)).times.length,
    arrivals: async (form) => (await arrivalSummary(form)).times,
    arrivalSummary,
    async answers(form, asked = 0) {
      const { answers: listed, files } = await listAnswers(storage, form);
      const schema = await comparisonKey(JSON.stringify(form.fields));
      const filesOf = Map.groupBy(files, ({ url }) => fileOwner(url));
      const readAnswer = answerReader(form);
      const observed = new Map<string, string | null>();
      const tooLarge = ({ size }: { size: number }) => size > MAX_ANSWER_BYTES;
      // Things too large to be answers are known without reading them, and take no answer's place.
      const unreadable = listed.filter(tooLarge).map(({ url }) => url);
      const owners = new Set(listed.map(({ url }) => nameOf(url)));
      const waited = Date.now() - FILE_WAITS_MS;
      for (const { url, sent } of files)
        if (!owners.has(fileOwner(url) as string) && Number(sent) < waited) unreadable.push(url);
      const possible = listed.filter((entry) => !tooLarge(entry));
      // Group the whole listing before choosing a page. Off the requested
      // page keep just a comparison key and the version that supplied it.
      const start = asked * ANSWERS_PER_PAGE;
      const shown = new Set(possible.slice(start, start + ANSWERS_PER_PAGE));
      const vanished = new Set<string>();
      const inspect = async ({ url, stamp }: (typeof possible)[number], display: boolean) => {
        const known = read.get(url);
        if (stamp && known?.stamp === stamp && known.form === form && (!display || known.answer))
          return known;
        let etag: string | null = null;
        try {
          const file = await storage.readRdf(url, { maxBytes: MAX_ANSWER_BYTES, revalidate: true });
          etag = file.etag;
          const answer = readAnswer(file.dataset);
          const item = {
            form,
            stamp,
            etag,
            key: await comparisonKey(answer.id),
            ...(display && { answer: { ...answer, dataset: file.dataset } }),
          };
          if (stamp) {
            read.set(url, item);
            options.checks?.set(url, { stamp, schema, key: item.key });
          }
          return item;
        } catch (error) {
          const server = error instanceof StorageError && error.code === "server";
          if (interrupted(error) && !server) throw error;
          if (missing(error)) vanished.add(url);
          else if (etag) observed.set(url, etag);
          return undefined;
        }
      };
      const checked = await mapConcurrent(possible, async (entry) => ({
        entry,
        item: await inspect(entry, shown.has(entry)),
      }));
      const groups = [...Map.groupBy(checked, ({ item, entry }) => item?.key ?? entry).values()];
      const pages = Math.max(1, Math.ceil(groups.length / ANSWERS_PER_PAGE));
      const page = Math.min(asked, pages - 1);
      const results = await mapConcurrent(
        groups.slice(page * ANSWERS_PER_PAGE, (page + 1) * ANSWERS_PER_PAGE),
        async (group) => {
          const first = group[0] as (typeof checked)[number];
          const { url, sent } = first.entry;
          if (!first.item) {
            if (!vanished.has(url)) unreadable.push(url);
            return;
          }
          // A group can move onto the requested page when retries collapse.
          const current = first.item.answer ? first.item : await inspect(first.entry, true);
          if (!current?.answer || current.key !== first.item.key)
            throw new Error("The answers changed during the read.");
          const { subject, sender, values, id, dataset } = current.answer;
          const own = filesOf.get(nameOf(subject.split("#")[0] as string));
          const urls = group.map(({ entry, item }) => {
            observed.set(
              entry.url,
              entry === first.entry ? current.etag : (item as NonNullable<typeof item>).etag,
            );
            return entry.url;
          });
          const answer = {
            urls,
            sent,
            sender,
            values,
            ...(own && {
              files: new Map(
                own.map(({ url }) => {
                  const name = readFileName(dataset, url);
                  if (name) observed.set(url, null);
                  return [url, fileName(name ?? "")];
                }),
              ),
            }),
          };
          return { id, answer };
        },
      );
      const found = results.filter((item) => item !== undefined);
      // Keep the version of each unreadable item before showing it.
      await mapConcurrent(unreadable, async (url) => {
        if (observed.has(url)) return;
        const head = await storage.head(url, { revalidate: true }).catch(() => undefined);
        if (!head?.etag) return;
        if (!fileOwner(url) && (head.contentLength ?? 0) <= MAX_ANSWER_BYTES) {
          // A failed GET gave us no version. The HEAD could already be for
          // a readable replacement, so check again with the same byte limit.
          const invalid = await storage
            .readRdf(url, { maxBytes: MAX_ANSWER_BYTES, revalidate: true })
            .then(
              () => false,
              (error: unknown) =>
                error instanceof StorageError &&
                ["not-rdf", "payload-too-large"].includes(error.code),
            );
          if (!invalid) return;
        }
        observed.set(url, head.etag);
      });
      const newest = listed[0]?.sent;
      const atNewest = ({ sent }: (typeof listed)[number]) => sent?.getTime() === newest?.getTime();
      const newestFiles = listed.filter(atNewest).length;
      // Only the oldest file in each group is a first arrival. A notice
      // cannot compare unsized or non-Turtle files, even in a mixed listing.
      const firstArrivals = (notice: boolean) =>
        groups.reduce((count, group) => {
          const compared = notice
            ? group.filter(({ entry }) => entry.possibleAnswer && entry.size > 0)
            : group;
          return count - compared.slice(0, -1).filter(({ entry }) => atNewest(entry)).length;
        }, newestFiles);
      return {
        answers: found.map(({ answer }) => answer),
        versions: observed,
        retryKeys: found.map(({ id }) => id),
        ...(vanished.size ? { vanished: true } : {}),
        unreadable,
        page,
        pages,
        total: groups.length,
        newest,
        newestCount: firstArrivals(true),
        newestDistinct: firstArrivals(false),
        newestFiles,
      };
    },
    async prepareAnswerDeletion(urls, form, selection) {
      const folder = answersFolder(form.shape);
      if (!urls.every((url) => url.startsWith(folder)))
        throw new Error("Not an answer to this form");
      const selected = new Set(urls);
      const versions = new Map(selection.versions);
      // Browsing answers must not request all the files. Check only uploads
      // named by the selected answers, before the confirmation opens.
      await mapConcurrent([...selected], async (url) => {
        if (!fileOwner(url) || !versions.has(url) || selection.unreadable.includes(url)) return;
        const head = await storage.head(url, { revalidate: true }).catch(() => undefined);
        versions.set(url, head?.etag ?? null);
      });
      return async () => {
        const kept = new Set<string>();
        const remove = async (url: string) => {
          const etag = versions.get(url) ?? null;
          read.delete(url);
          if (!strongVersion(etag) || !(await deleteVersion(storage, url, etag))) kept.add(url);
        };
        await mapConcurrent(
          [...selected].filter((url) => !fileOwner(url)),
          remove,
        );
        // A correction or an unselected answer may still need its attachments.
        for (const answer of selection.answers)
          if (answer.files && answer.urls.some((url) => !selected.has(url) || kept.has(url)))
            for (const url of answer.files.keys()) if (selected.has(url)) kept.add(url);
        await mapConcurrent(
          [...selected].filter((url) => fileOwner(url) && !kept.has(url)),
          remove,
        );
        return [...kept];
      };
    },
    async file(url, form, { maxBytes = 5 * MAX_FILE_BYTES } = {}) {
      if (!url.startsWith(answersFolder(form.shape)))
        throw new Error("Not a file sent to this form");
      // The answer page sends less than this, but anyone can send more in some other way.
      return (await storage.read(url, { maxBytes })).blob();
    },
    async keepCopy(form, values) {
      const folder = await options.copiesFolder();
      const name = `${crypto.randomUUID()}.ttl`;
      const { body } = await writeAnswer(form, `${folder}${name}#response`, values);
      await storage.create(folder, body, { name, contentType: "text/turtle" });
    },
  };
}

async function listAnswers(storage: StorageClient, form: Pick<FormModel, "shape">, dates = true) {
  const folder = answersFolder(form.shape);
  const entries: {
    url: string;
    sent: Date | undefined;
    stamp: string;
    size: number;
    possibleAnswer: boolean;
  }[] = [];
  try {
    for await (const entry of storage.listAll(folder, {
      maxBytes: MAX_LISTING_BYTES,
      revalidate: true,
    })) {
      // An answer is a document of its own, directly in the folder.
      if (entry.kind !== "resource" || !entry.url.startsWith(folder)) continue;
      // Opening a form makes a temporary, empty document to check privacy.
      // An answer with actual contents still counts whatever it is called.
      if (
        entry.size === 0 &&
        /^check-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.ttl$/.test(entry.url.slice(folder.length))
      )
        continue;
      entries.push({
        url: entry.url,
        sent: entry.modified ?? undefined,
        stamp: entry.modified ? `${entry.modified.getTime()}:${entry.size}` : "",
        size: entry.size ?? 0,
        possibleAnswer: !entry.contentType || /^text\/turtle(?:\s*;|$)/i.test(entry.contentType),
      });
      // Stopping part way would leave out some answers without saying which.
      if (entries.length > MAX_LISTED) throw new TooManyAnswersError();
    }
  } catch (error) {
    if (error instanceof StorageError && error.code === "payload-too-large")
      throw new TooManyAnswersError({ cause: error });
    // The folder is made when the form is first opened.
    if (!missing(error)) throw error;
  }
  const files = entries.filter(({ url }) => fileOwner(url));
  const answers = entries.filter(({ url }) => !fileOwner(url));
  if (dates) {
    // Some servers list names alone. Ask the server, never the sender, for the time.
    // An open form can collect any number of files. Bound the extra work to one page.
    const undated = answers.filter((entry) => !entry.sent).slice(0, ANSWERS_PER_PAGE);
    await mapConcurrent(undated, async (entry) => {
      try {
        const head = await storage.head(entry.url, { revalidate: true });
        entry.sent = head.lastModified ?? undefined;
        entry.stamp = head.etag ?? "";
      } catch (error) {
        // A server without HEAD still has readable answers.
        if (interrupted(error)) throw error;
      }
    });
  }
  answers.sort((a, b) => Number(b.sent ?? 0) - Number(a.sent ?? 0));
  return { answers, files };
}

interface CheckedAnswer {
  form: FormModel;
  stamp: string;
  etag: string | null;
  key: string;
  answer?: ReturnType<ReturnType<typeof answerReader>> & { dataset: DatasetCore };
}

/** Check the listing first. Only dates leave Forms. */
export async function listedArrivals(
  storage: StorageClient,
  shape: string,
  dates = true,
  read?: Map<string, CheckedAnswer>,
  checks?: AnswerChecks,
  budget?: { remaining: number },
) {
  const { answers } = await listAnswers(storage, { shape }, dates);
  const times = answers.map(({ sent }) => sent);
  return {
    times,
    async distinct(form: FormModel, signal?: AbortSignal, since?: number) {
      const candidates = answers.filter(
        ({ possibleAnswer, size }) =>
          possibleAnswer && size <= MAX_ANSWER_BYTES && (size > 0 || since === undefined),
      );
      // An initial count or notice has no seen answers to compare against.
      // Keep unique sizes private there. A copy of an answer already seen
      // can be any size, so compare it with every eligible arrival.
      let possible = candidates;
      if (since === 0 || (!dates && !candidates.some(({ url }) => read?.get(url)?.form === form))) {
        const repeated = new Set(
          [...Map.groupBy(candidates, ({ size }) => size)].flatMap(([size, group]) =>
            group.length > 1 ? [size] : [],
          ),
        );
        possible = candidates.filter(({ size }) => repeated.has(size));
      }
      if (
        possible.length < 2 ||
        (since !== undefined && !possible.some(({ sent }) => Number(sent) >= since))
      )
        return times;
      const readAnswer = answerReader(form);
      const schema = await comparisonKey(JSON.stringify(form.fields));
      const keys = await mapConcurrent(
        possible,
        async ({ url, stamp }) => {
          signal?.throwIfAborted();
          const known = read?.get(url);
          if (stamp && known?.stamp === stamp && known.form === form) return known.key;
          // A notice may be interrupted after any batch. Reuse only comparison
          // keys from unchanged entries read against the same set of fields.
          const checked = checks?.get(url);
          if (stamp && checked?.stamp === stamp && checked.schema === schema) {
            if ("key" in checked) return checked.key;
            if (budget && Date.now() < checked.retryAt) return undefined;
          }
          // Unchecked entries count separately until a later refresh compares them.
          if (budget) {
            if (budget.remaining <= 0) return undefined;
            budget.remaining--;
          }
          try {
            const { dataset, etag } = await storage.readRdf(url, {
              maxBytes: MAX_ANSWER_BYTES,
              revalidate: true,
              ...(signal && { signal }),
            });
            const key = await comparisonKey(readAnswer(dataset).id);
            if (stamp) {
              read?.set(url, { form, stamp, etag, key });
              checks?.set(url, { stamp, schema, key });
            }
            return key;
          } catch {
            // Give other answers a turn before resuming a failed read.
            // Opening Answers always retries immediately.
            if (budget && stamp && !signal?.aborted)
              checks?.set(url, { stamp, schema, retryAt: Date.now() + 60_000 });
            // Unreadable documents still need the author's attention.
            return undefined;
          }
        },
        3,
      );
      // The listing is newest first. Count each answer at its first arrival.
      const groups = Map.groupBy(possible, (entry, i) => keys[i] ?? entry);
      const copies = new Set(
        [...groups.values()].flatMap((group) => group.slice(0, -1).map(({ url }) => url)),
      );
      const distinct = answers.filter(({ url }) => !copies.has(url)).map(({ sent }) => sent);
      // A file without another copy cannot be an older copy promoted to
      // first arrival by a later rewrite. Only complete comparisons prove this.
      if (possible.length === candidates.length && keys.every((key) => key !== undefined))
        recordSingles(
          distinct,
          [...groups.values()].flatMap((group) =>
            group.length === 1 ? group.map(({ sent }) => sent) : [],
          ),
        );
      return distinct;
    },
  };
}
