// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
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
import { answersFolder, fileOwner, picturesFolder, pictureUrl } from "../form-url";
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
import { addEnvelope, addFileName, readEnvelope, readFileName } from "./envelope";
import { addExtras, addRightAnswers, readRightAnswers } from "./extras";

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
  /**
   * A quiz has its right answers in a document of their own, which only the author can open. This
   * is that document as it was read.
   */
  key?: { etag: string | null; graph: DatasetCore };
}
export interface ReceivedAnswers {
  answers: Answer[];
  /** Documents that hold no answer to this form that can be read. */
  unreadable: string[];
  /** Which part of everything received this is, newest first, starting at 0. */
  page: number;
  pages: number;
  /** When the newest document arrived, whether or not it can be read. */
  newest: Date | undefined;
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

/** Anyone can write to an open form's answers folder, so everything read from it has a limit. */
export const MAX_ANSWER_BYTES = 128 * 1024;
export const ANSWERS_PER_PAGE = 500;
const MAX_LISTED = 50_000;
/** Files are sent before the answer they belong to, so one without an answer may still get it. */
const FILE_WAITS_MS = 86_400_000;
const MAX_LISTING_BYTES = 8 * 1024 * 1024;
const MAX_FORM_BYTES = 1024 * 1024;
/** Browsers refuse a request that outlives its page when its body is larger than this. */
const MAX_KEEPALIVE_BYTES = 60 * 1024;

/** Two writes met: the document is not, or no longer, what the writer took it for. */
const clash = (error: unknown) =>
  error instanceof StorageError &&
  (error.code === "precondition-failed" || error.code === "conflict");
const missing = (error: unknown) => error instanceof StorageError && error.code === "not-found";
/** Delete a document, or a folder and everything in it. One that is already gone is fine. */
export async function discard(storage: StorageClient, url: string, recursive = false) {
  try {
    const { etag } = await storage.head(url, { revalidate: true });
    await storage.delete(url, { recursive, ...(etag ? { ifMatch: etag } : {}) });
  } catch (error) {
    if (!missing(error)) throw error;
  }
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
  remove(stored: StoredForm): Promise<void>;
  /** How many answers are in the folder, without reading them. */
  count(form: FormModel): Promise<number>;
  /** When each answer in the folder arrived, newest first, without reading them. */
  arrivals(form: FormModel): Promise<(Date | undefined)[]>;
  /** One page of answers, newest first. A page past the end gives the last one. */
  answers(form: FormModel, page?: number): Promise<ReceivedAnswers>;
  deleteAnswers(urls: readonly string[], form: FormModel): Promise<void>;
  /** A file that came with an answer. It can be anything, whatever its name says. */
  file(url: string, form: FormModel, options?: { maxBytes?: number }): Promise<Blob>;
  /** Keep the person's own copy of an answer they sent, in a folder only they can open. */
  keepCopy(form: FormModel, values: FormValues): Promise<void>;
}

export function createFormsStore(options: {
  storage: StorageClient;
  formsFolder: string;
  /** Resolves with the person's own folder for copies once it is known to be theirs alone. */
  copiesFolder: () => Promise<string>;
  /** The same for the right answers to their quizzes. */
  keysFolder: () => Promise<string>;
}): FormsStore {
  const { storage, formsFolder } = options;
  /** The last thing this tab tried to save, to recognise its own save after a lost reply. */
  const attempts = new Map<string, Store>();
  /** What an answer said does not change, so refreshing reads only the new ones. */
  const read = new Map<string, { dataset: DatasetCore; stamp: string }>();
  /** Pictures that were shown or added in this tab, so that Undo can put a deleted one back. */
  const held = new Map<string, Blob>();
  const picture = async ({ shape }: Pick<FormModel, "shape">, name: string) => {
    const url = pictureUrl(shape, name);
    let found = held.get(url);
    if (!found) {
      const blob = await (await storage.read(url, { maxBytes: MAX_FILE_BYTES })).blob();
      found = new Blob([blob], { type: pictureType(name) as string });
      held.set(url, found);
    }
    return found;
  };
  const addPicture = async ({ shape }: Pick<FormModel, "shape">, name: string, blob: Blob) => {
    const url = pictureUrl(shape, name);
    held.set(url, blob);
    try {
      await storage.create(picturesFolder(shape), blob, { name, contentType: blob.type });
    } catch (error) {
      // Every picture has a name of its own, so what is there is this one, whose reply was lost.
      if (!clash(error)) throw error;
    }
  };
  /** The pictures that one version of a form shows and another doesn't. */
  const onlyIn = (form: FormModel, other: FormModel) => {
    const shown = picturesOf(other);
    return [...picturesOf(form)].filter((name) => !shown.has(name));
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
    const model = formFrom(result.dataset, `${url}#form`);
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
    const stored: StoredForm = {
      url,
      etag: result.etag,
      modified: null,
      model: right
        ? { ...model, fields: model.fields.map((one) => withRight(one, right.get(one.path))) }
        : model,
      ...(key ? { key } : {}),
    };
    return { stored, dataset: result.dataset };
  };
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
  const putOver = async (url: string, etag: string | null, graph: Store, keepalive: boolean) => {
    const body = await serialize(graph);
    const previous = attempts.get(url);
    attempts.set(url, graph);
    try {
      await put(url, etag, body, keepalive);
    } catch (error) {
      if (!clash(error)) throw error;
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
      if (key) await discard(storage, at);
      // Turning the quiz off is how to start again when they can't be read.
      else if (before?.quiz?.unread) await discard(storage, at).catch(() => {});
      return true;
    }
    const graph = new Store();
    addRightAnswers(graph, at, storable(model));
    if (key ? same(graph, key.graph) : !graph.size) return true;
    if (key) return putOver(at, key.etag, graph, keepalive);
    const folder = await options.keysFolder();
    const body = await serialize(graph);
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
        // Nobody can use what is there, and here are the right answers to put in its place.
        await discard(storage, at);
        return create();
      }
      return !!left && (same(graph, left.graph) || putOver(at, left.etag, graph, keepalive));
    }
  };
  const listAnswers = async (form: FormModel) => {
    const folder = answersFolder(form.shape);
    const entries: { url: string; sent: Date | undefined; stamp: string; size: number }[] = [];
    try {
      for await (const entry of storage.listAll(folder, {
        maxBytes: MAX_LISTING_BYTES,
        revalidate: true,
      })) {
        // An answer is a document of its own, directly in the folder.
        if (entry.kind !== "resource" || !entry.url.startsWith(folder)) continue;
        entries.push({
          url: entry.url,
          sent: entry.modified ?? undefined,
          stamp: `${entry.modified?.getTime()}:${entry.size}`,
          size: entry.size ?? 0,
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
    entries.sort((a, b) => Number(b.sent ?? 0) - Number(a.sent ?? 0));
    const files = entries.filter(({ url }) => fileOwner(url));
    return { answers: entries.filter(({ url }) => !fileOwner(url)), files };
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
    async create(draft, name = crypto.randomUUID(), pictures = new Map()) {
      const shape = `${formsFolder}${name}.ttl#form`;
      const giveUp = async (error: unknown): Promise<never> => {
        if (pictures.size) await discard(storage, picturesFolder(shape), true).catch(() => {});
        throw error;
      };
      if (pictures.size)
        // Before the form, which is private when it is made and so are they.
        try {
          await makeFolder(storage, picturesFolder(shape));
          for (const [name, blob] of pictures) await addPicture({ shape }, name, blob);
        } catch (error) {
          await giveUp(error);
        }
      let url = new URL(`${name}.ttl`, formsFolder).href;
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
      await saveKey({ url }, draft);
      const { stored, dataset } = await readForm(url);
      if (!same(graph, dataset)) throw new Error("The form was not saved as it was written");
      return { ...stored, modified: new Date() };
    },
    async save(stored, model, keepalive = false) {
      const { url } = stored;
      const graph = documentOf(model);
      const back = (async () => {
        for (const name of onlyIn(model, stored.model)) {
          const address = pictureUrl(model.shape, name);
          const blob = held.get(address);
          if (blob && !(await exists(storage, address))) await addPicture(model, name, blob);
        }
      })();
      // Nobody should see the form before its pictures, but the last words can't wait for them.
      back.catch(() => {});
      if (!keepalive) await back;
      const form = putOver(url, stored.etag, graph, keepalive);
      // On the way out there is no time to wait for one before the other.
      const key = keepalive ? saveKey(stored, model, true) : undefined;
      key?.catch(() => {});
      if (!(await form) || !(await (key ?? saveKey(stored, model))))
        throw new FormChangedError((await readForm(url)).stored);
      const { stored: saved, dataset } = await readForm(url);
      if (!same(graph, dataset)) throw new FormChangedError(saved);
      await back;
      // Until they are gone the form doesn't count as saved, so that this is tried again.
      for (const name of onlyIn(stored.model, model)) {
        // Undo may want it back, also when it was never on screen here.
        if (!keepalive) await picture(model, name).catch(() => {});
        await discard(storage, pictureUrl(model.shape, name));
      }
      // This save is known to have arrived. A later clash is with somebody else.
      attempts.delete(url);
      attempts.delete(keyUrl(url));
      return { ...saved, modified: new Date() };
    },
    async storageTime({ url, etag, model }) {
      await put(url, etag, await serialize(documentOf(model)), false);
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
    async tidyPictures({ url, model }) {
      const left: string[] = [];
      const waited = Date.now() - FILE_WAITS_MS;
      for await (const entry of storage.listAll(picturesFolder(model.shape), { revalidate: true }))
        if (entry.kind === "resource" && entry.modified && Number(entry.modified) < waited)
          left.push(entry.url);
      const loose = (form: FormModel) => {
        const shown = new Set([...picturesOf(form)].map((name) => pictureUrl(form.shape, name)));
        return left.filter((address) => !shown.has(address));
      };
      if (!loose(model).length) return;
      // The form as it is now decides: it may have changed since it was listed.
      for (const address of loose((await readForm(url)).stored.model))
        await discard(storage, address);
    },
    async remove({ url, model }) {
      let folders: string[] = [];
      try {
        folders = [answersFolder(model.shape), picturesFolder(model.shape)];
      } catch {
        // A form that could never be opened has no answers.
      }
      for (const folder of folders) await discard(storage, folder, true);
      if (model.quiz) await discard(storage, keyUrl(url));
      await discard(storage, url);
    },
    count: async (form) => (await listAnswers(form)).answers.length,
    arrivals: async (form) => (await listAnswers(form)).answers.map(({ sent }) => sent),
    async answers(form, asked = 0) {
      const { answers: listed, files } = await listAnswers(form);
      const filesOf = Map.groupBy(files, ({ url }) => fileOwner(url));
      const model = readingModel(form);
      const once = onceOther(form);
      const tooLarge = ({ size }: { size: number }) => size > MAX_ANSWER_BYTES;
      // Things too large to be answers are known without reading them, and take no answer's place.
      const unreadable = listed.filter(tooLarge).map(({ url }) => url);
      const owners = new Set(listed.map(({ url }) => nameOf(url)));
      const waited = Date.now() - FILE_WAITS_MS;
      for (const { url, sent } of files)
        if (!owners.has(fileOwner(url) as string) && Number(sent) < waited) unreadable.push(url);
      const possible = listed.filter((entry) => !tooLarge(entry));
      const pages = Math.max(1, Math.ceil(possible.length / ANSWERS_PER_PAGE));
      const page = Math.min(asked, pages - 1);
      const found = new Map<string, Answer>();
      const results = await mapConcurrent(
        possible.slice(page * ANSWERS_PER_PAGE, (page + 1) * ANSWERS_PER_PAGE),
        async ({ url, sent, stamp }) => {
          try {
            let dataset = read.get(url)?.stamp === stamp ? read.get(url)?.dataset : undefined;
            if (!dataset) {
              ({ dataset } = await storage.readRdf(url, { maxBytes: MAX_ANSWER_BYTES }));
              read.set(url, { dataset, stamp });
            }
            const { subject, sender } = readEnvelope(dataset, form.shape);
            const values = {
              ...(once && parse(once, subject, dataset)),
              ...parse(model, subject, dataset),
            };
            // Everything that came with it, also what it doesn't mention, goes when it is deleted.
            const own = filesOf.get(nameOf(subject.split("#")[0] as string));
            const answer = {
              urls: [url],
              sent,
              sender,
              values,
              ...(own && {
                files: new Map(
                  own.map((file) => [file.url, fileName(readFileName(dataset, file.url) ?? "")]),
                ),
              }),
            };
            return { subject, answer };
          } catch (error) {
            // One document that makes the storage fail must not hide the other answers.
            const server = error instanceof StorageError && error.code === "server";
            if (interrupted(error) && !server) throw error;
            // Deleted from another tab while the list was being read.
            if (!missing(error)) unreadable.push(url);
            return undefined;
          }
        },
      );
      for (const result of results) {
        if (!result) continue;
        // The same answer sent twice names itself the same way. Its content must match too, so
        // nobody can hide an answer by naming theirs after it.
        const { subject, answer } = result;
        const id = JSON.stringify([subject, answer.sender, Object.entries(answer.values)]);
        const twin = found.get(id);
        if (twin) twin.urls.push(...answer.urls);
        else found.set(id, answer);
      }
      return {
        answers: [...found.values()],
        unreadable,
        page,
        pages,
        total: possible.length,
        newest: listed[0]?.sent,
      };
    },
    async deleteAnswers(urls, form) {
      const folder = answersFolder(form.shape);
      if (!urls.every((url) => url.startsWith(folder)))
        throw new Error("Not an answer to this form");
      await mapConcurrent(urls, async (url) => {
        await discard(storage, url);
        read.delete(url);
      });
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
