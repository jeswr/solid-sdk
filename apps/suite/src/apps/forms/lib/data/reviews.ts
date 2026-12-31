// AUTHORED-BY GPT-6.3 Astra
import { serialize } from "@jeswr/shacl-forms";
import type { StorageClient } from "@jeswr/storage-client";
import { mapConcurrent } from "@/lib/parallel";
import type { Answer } from "../answers";
import type { FormModel } from "../questions";
import { type Award, type Awards, assessment, withAwards } from "../quiz";
import { type Ratings, ratingsGraph, readRatings } from "./ratings";
import type { StoredForm } from "./store";
import { clash, missing, stamp, strongVersion } from "./versions";

const MAX_BYTES = 8 * 1024 * 1024;
const contentType = "text/turtle";
const owners = new WeakMap<StorageClient, (url: string) => Promise<boolean>>();

/** The read-only spreadsheet importer uses the very same authenticated reader. */
export function recogniseOwner(storage: StorageClient, check: (url: string) => Promise<boolean>) {
  owners.set(storage, check);
}

export class ReviewError extends Error {}
export class ReviewConflict extends Error {
  constructor(readonly latest: Answer) {
    super("Someone saved different marks while you were marking.");
  }
}

export const sameAward = (a?: Award, b?: Award) => a?.got === b?.got && a?.of === b?.of;
interface Seen {
  shape: string;
  id: string;
  awards: Awards;
  versions: ReadonlyMap<string, string | null>;
}
interface Book {
  ratings: Ratings;
  etag: string | null;
}
type Response = { subject: string; answer: Answer };
type Options = {
  storage: StorageClient;
  formsFolder: string;
  reviewsFolder?: () => Promise<string>;
};

/** An owner's decisions are never written to the shared form, the answers
 * folder or the private right answers. All addresses come from this store. */
export function reviewsFor({ storage, formsFolder, reviewsFolder }: Options) {
  const seen = new WeakMap<Answer, Seen>();
  const folder = new URL("reviews/", formsFolder).href;
  function address(shape: string) {
    const name = shape.slice(formsFolder.length, -"#form".length);
    if (shape !== `${formsFolder}${name}#form` || !/^[A-Za-z0-9][\w-]*\.ttl$/.test(name))
      throw new ReviewError("Open this quiz from your own forms to mark it.");
    return folder + name;
  }

  async function read(shape: string): Promise<Book | undefined> {
    const url = address(shape);
    const result = await storage
      .readRdf(url, { revalidate: true, maxBytes: MAX_BYTES })
      .catch((error) => {
        if (!missing(error)) throw error;
      });
    if (!result) return;
    if (!(await owners.get(storage)?.(url)))
      throw new ReviewError("Couldn't check that only you can open these marks.");
    return { etag: result.etag, ratings: readRatings(url, shape, result.dataset) };
  }

  function annotated(answer: Answer, record: Seen) {
    const current = { ...answer, values: withAwards(answer.values, record.awards) };
    seen.set(current, record);
    return current;
  }

  async function attach(form: FormModel, found: Response[], versions: Seen["versions"]) {
    if (!found.length) return true;
    const { shape } = form;
    const book = form.quiz ? await read(shape).catch(() => "unread" as const) : undefined;
    if (book === "unread") {
      for (const item of found)
        item.answer = { ...item.answer, values: withAwards(item.answer.values, "unread") };
      return false;
    }
    await mapConcurrent(found, async (item) => {
      const { subject, answer } = item;
      // Subject alone is supplied by the sender. Include the identity they
      // gave and every value, independent of the order of the questions.
      const entries = Object.entries(answer.values).sort(([a], [b]) => (a < b ? -1 : 1));
      const id = await stamp([shape, subject, answer.sender, entries]);
      const awards = book?.ratings.get(id) ?? new Map<string, Award>();
      const record = { shape, id, awards, versions };
      if (form.quiz) item.answer = annotated(answer, record);
      else seen.set(answer, record);
    });
    return true;
  }

  async function writable(shape: string) {
    const url = address(shape);
    const existing = await read(shape);
    if (existing) return existing;
    if ((await reviewsFolder?.()) !== folder)
      throw new ReviewError("Couldn't prepare a private folder for these marks.");
    // Reserve the name without any marks, then check the actual file's access.
    const body = await serialize(ratingsGraph(url, shape, new Map()));
    await storage
      .create(folder, body, { name: url.slice(folder.length), contentType })
      .catch((error) => {
        if (!clash(error)) throw error;
      });
    const book = await read(shape);
    if (!book) throw new ReviewError("Couldn't open the file for these marks.");
    return book;
  }

  async function write(shape: string, { ratings, etag }: Book) {
    if (!strongVersion(etag))
      throw new ReviewError(
        "Your storage didn't give these marks a version. Try again before making changes.",
      );
    const url = address(shape);
    const body = await serialize(ratingsGraph(url, shape, ratings));
    if (new TextEncoder().encode(body).byteLength > MAX_BYTES)
      throw new ReviewError("This quiz has too many marks for one file.");
    await storage.write(url, body, { ifMatch: etag, contentType });
  }

  async function save(
    form: StoredForm,
    answer: Answer,
    changes: ReadonlyMap<string, number | null>,
  ) {
    const viewed = seen.get(answer);
    const { shape } = form.model;
    const result = assessment(form.model, answer.values);
    if (!viewed || viewed.shape !== shape || !result)
      throw new ReviewError("Check for new answers before marking this one.");
    const requested = new Map<string, Award | undefined>();
    for (const [path, got] of changes) {
      const of = result.questions.find((question) => question.field.path === path)?.of;
      if (!of || (got !== null && (!Number.isInteger(got) || got < 0 || got > of)))
        throw new ReviewError("Give each question a whole number of marks within its range.");
      requested.set(path, got === null ? undefined : { of, got });
    }
    const { id } = viewed;
    const updated = (awards: Awards) => annotated(answer, { ...viewed, awards });
    for (let attempt = 0; attempt < 3; attempt++) {
      const book = await writable(shape);
      const before = book.ratings.get(id) ?? new Map<string, Award>();
      const next = new Map(before);
      let changed = false;
      for (const [path, desired] of requested) {
        const current = before.get(path);
        if (sameAward(current, desired)) continue;
        if (!sameAward(current, viewed.awards.get(path))) throw new ReviewConflict(updated(before));
        changed = true;
        if (desired) next.set(path, desired);
        else next.delete(path);
      }
      // New arrivals are harmless. A replaced or removed response is not.
      await mapConcurrent(answer.urls, async (url) => {
        const tag = viewed.versions.get(url);
        if (
          !tag ||
          !strongVersion(tag) ||
          (await storage.head(url, { revalidate: true })).etag !== tag
        )
          throw new ReviewError(
            "This answer has changed. Check for new answers and review it again.",
          );
      });
      if (!changed) return updated(before);
      book.ratings.set(id, next);
      try {
        await write(shape, book);
        const after = (await read(shape))?.ratings.get(id) ?? new Map<string, Award>();
        for (const [path, desired] of requested)
          if (!sameAward(desired, after.get(path))) throw new ReviewConflict(updated(after));
        return updated(after);
      } catch (error) {
        if (!clash(error)) throw error;
      }
    }
    throw new ReviewError("These marks are changing in another window. Try saving again.");
  }

  /** Only prune marks for a completely removed response, and only the
   * decisions seen before confirmation. Never remove a later correction. */
  async function prepareRemoval(form: FormModel, answers: Answer[]) {
    // A former quiz still has private marks. Only look for them when
    // explicitly asked to delete responses, not when browsing a plain form.
    // A general-purpose storage client without an owner check cannot
    // manage private files. Deleting a plain response needs no such access.
    const previous =
      !form.quiz && answers.length && owners.has(storage) ? await read(form.shape) : undefined;
    const bound = new Map<Answer, Seen>();
    for (const answer of answers) {
      const record = seen.get(answer);
      if (record)
        bound.set(answer, { ...record, awards: previous?.ratings.get(record.id) ?? record.awards });
    }
    return async (gone: Answer[]) => {
      const removing = gone.flatMap((answer) => bound.get(answer) ?? []);
      if (!removing.some(({ awards }) => awards.size)) return;
      const book = await read(form.shape);
      if (!book) return;
      for (const { id, awards } of removing) {
        const current = book.ratings.get(id);
        if (!current) continue;
        if ([...current].some(([path, award]) => !sameAward(award, awards.get(path))))
          throw new ReviewError("Newer marks were kept.");
        book.ratings.delete(id);
      }
      await write(form.shape, book);
    };
  }
  return { address, read, attach, save, prepareRemoval };
}
