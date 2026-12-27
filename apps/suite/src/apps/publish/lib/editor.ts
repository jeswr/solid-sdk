// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import {
  isSlug,
  type PageData,
  type StoredPage,
  uniqueSlug,
  validatePage,
} from "@jeswr/solid-publish";
import { deviceWritesEnded } from "@/lib/session/device-storage";

export interface EditorDraft {
  title: string;
  slug: string;
  body: string;
  summary: string;
  image: string;
  /** Tags, separated by commas. */
  keywords: string;
  /** The date readers see, as YYYY-MM-DD; empty until the page is published or given one. */
  published: string;
}
const FIELDS = ["title", "slug", "body", "summary", "image", "keywords", "published"] as const;
export const UNTITLED: Record<PageData["kind"], string> = {
  post: "Untitled post",
  page: "Untitled page",
};
/** When a new version was written: always after the one it replaces, whatever this clock says. */
export const versionTime = (page: PageData): Date =>
  new Date(Math.max(Date.now(), Number(page.modified) + 1));
/** A page nobody has written in yet. It is stored with its first words. */
export function freshPage(kind: PageData["kind"], others: readonly StoredPage[]): PageData {
  return {
    title: UNTITLED[kind],
    kind,
    status: "draft",
    slug: uniqueSlug(
      UNTITLED[kind],
      others.map((p) => p.data.slug),
    ),
    body: "",
    summary: "",
    position: Math.max(-1, ...others.map((p) => p.data.position)) + 1,
    modified: new Date(),
  };
}
/** A new draft that starts from the words, pictures and topics of another page. */
export function copyOf(page: PageData, others: readonly StoredPage[]): PageData {
  const title = `Copy of ${page.title}`;
  const { published: _published, ...words } = page;
  const { position, modified, status } = freshPage(page.kind, others);
  const taken = others.flatMap(({ data, changes }) => [
    data.slug,
    ...(changes ? [changes.data.slug] : []),
  ]);
  return { ...words, title, slug: uniqueSlug(title, taken), position, modified, status };
}
/** What the author is working on: private edits to a published page, or else the page itself. */
export const working = (page: StoredPage): PageData => page.changes?.data ?? page.data;
export function nameOf(page: StoredPage): string {
  const { title, kind } = working(page);
  return title || UNTITLED[kind];
}

export function editorDraft(page: PageData): EditorDraft {
  return {
    // The placeholder is shown in an empty title, so it is not words to be edited.
    title: page.title === UNTITLED[page.kind] ? "" : page.title,
    slug: page.slug,
    body: page.body,
    summary: page.summary,
    image: page.image ?? "",
    keywords: (page.keywords ?? []).join(", "),
    published: page.published?.toISOString().slice(0, 10) ?? "",
  };
}
export function tagsOf(keywords: string): string[] {
  const tags = new Map<string, string>();
  for (const tag of keywords.split(",").map((word) => word.trim()))
    if (tag && !tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  return [...tags.values()];
}
/**
 * The address a new page takes from its title. Once the author has chosen one, or readers have
 * been given one, the title no longer changes it.
 */
export function followTitle(
  draft: EditorDraft,
  title: string,
  kind: PageData["kind"],
  taken: readonly string[],
): string {
  const automatic = (words: string) => uniqueSlug(words || UNTITLED[kind], taken);
  return draft.slug === automatic(draft.title) ? automatic(title) : draft.slug;
}
function publishedDate(page: PageData, day: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return page.published;
  // The same day keeps its time, so an edit does not reorder two posts of one day.
  if (page.published?.toISOString().startsWith(day)) return page.published;
  const date = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? page.published : date;
}
/** The page as it would be stored. Throws, in plain words, when it can't be. */
export function editorPage(page: PageData, draft: EditorDraft, at: Date): PageData {
  if (draft.image && !/^https?:\/\//.test(draft.image))
    throw new TypeError("The cover picture needs an address that starts with https://.");
  const { image, published: day, ...words } = draft;
  const { image: _image, published: _published, ...rest } = page;
  const published = publishedDate(page, day);
  return validatePage({
    ...rest,
    ...words,
    title: draft.title.trim() || UNTITLED[page.kind],
    keywords: tagsOf(draft.keywords),
    ...(image ? { image } : {}),
    ...(published ? { published } : {}),
    modified: at,
  });
}
/** Why a page can't be published yet, or undefined when it can. */
export function publishProblem(
  draft: EditorDraft,
  taken: readonly string[],
  today: string,
): string | undefined {
  if (!draft.title.trim()) return "Give it a title first.";
  const address = addressProblem(draft.slug, taken);
  if (address) return address;
  if (draft.published > today) return "The date can't be in the future.";
  return undefined;
}
export function addressProblem(slug: string, taken: readonly string[]): string | undefined {
  if (!isSlug(slug)) return "The web address can use small letters, numbers and single hyphens.";
  if (taken.includes(slug)) return "Another page on this site already has that web address.";
  return undefined;
}
/**
 * Something that can always be saved while the author is still working: an address that is
 * half-typed or taken waits on this device, and everything else is stored.
 */
export function savable(
  page: PageData,
  draft: EditorDraft,
  taken: readonly string[],
  at: Date,
): PageData {
  const slug = addressProblem(draft.slug, taken) ? page.slug : draft.slug;
  const image = /^https?:\/\//.test(draft.image) ? draft.image : "";
  return editorPage(page, { ...draft, slug, image }, at);
}
/** How many pictures in the text have no description for people who can't see them. */
export function undescribedPictures(body: string): number {
  return body.match(/!\[\s*\]\(/g)?.length ?? 0;
}

const prefix = "publish:editor:1:";
const tabId = crypto.randomUUID();
export function draftKey(webId: string, root: string, page: string, tab: string = tabId): string {
  return prefix + JSON.stringify([webId, root, page, tab]);
}
export interface KeptDraft {
  draft: EditorDraft;
  /** When the stored page these words started from was last saved. */
  base: string;
}
/** Words this device still holds because they never reached storage. */
export function recoverDraft(
  storage: Pick<Storage, "getItem"> | undefined,
  key: string,
): KeptDraft | undefined {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return undefined;
    const envelope: unknown = JSON.parse(raw);
    if (
      !envelope ||
      typeof envelope !== "object" ||
      !("key" in envelope) ||
      envelope.key !== key ||
      !("draft" in envelope)
    )
      return undefined;
    const draft = {
      published: "",
      ...(envelope.draft as Omit<EditorDraft, "published"> & Partial<EditorDraft>),
    };
    if (!FIELDS.every((field) => typeof draft[field] === "string")) return undefined;
    return {
      draft: Object.fromEntries(
        FIELDS.map((field) => [field, draft[field]]),
      ) as unknown as EditorDraft,
      base: "base" in envelope && typeof envelope.base === "string" ? envelope.base : "",
    };
  } catch {
    return undefined;
  }
}
export function keepDraft(
  storage: Pick<Storage, "setItem"> | undefined,
  key: string,
  draft: EditorDraft,
  base: Date,
  seen?: Map<string, string>,
): boolean {
  try {
    if (!storage) return false;
    const raw = JSON.stringify({ key, draft, base: base.toISOString() });
    storage.setItem(key, raw);
    seen?.set(key, raw);
    return true;
  } catch {
    return false;
  }
}
export function forgetDraft(storage: Pick<Storage, "removeItem"> | undefined, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    /* A failed cache cleanup must not undo a pod save. */
  }
}
export const sameDraft = (a: EditorDraft, b: EditorDraft): boolean =>
  FIELDS.every((field) => a[field] === b[field]);

/** Each tab writes separately. Recover one copy at a time, including older shared copies.
 * Only retire the exact words we opened or wrote, even when a save finishes much later. */
export function openPageDraft(
  storage: Storage | undefined,
  webId: string,
  root: string,
  page: string,
  saved: EditorDraft,
  tab: string = tabId,
) {
  const legacy = prefix + JSON.stringify([webId, root, page]);
  const start = `${legacy.slice(0, -1)},`;
  let own = draftKey(webId, root, page, tab);
  const seen = new Map<string, string>();
  function recover() {
    if (!storage) return;
    try {
      const keys = new Set([own, legacy]);
      for (let i = 0; i < storage.length; i++) {
        const name = storage.key(i);
        if (name?.startsWith(start)) keys.add(name);
      }
      for (const name of keys) {
        const raw = storage.getItem(name);
        if (!raw) continue;
        const copy = recoverDraft({ getItem: () => raw }, name);
        if (!copy || sameDraft(copy.draft, saved)) continue;
        seen.set(name, raw);
        return copy;
      }
    } catch {
      // Device storage is optional.
    }
  }
  return {
    recovered: recover(),
    keep(draft: EditorDraft, base: Date) {
      if (!storage || deviceWritesEnded({ webId })) return false;
      try {
        const current = storage.getItem(own);
        if (current !== null && current !== seen.get(own))
          own = draftKey(webId, root, page, crypto.randomUUID());
      } catch {
        return false;
      }
      return keepDraft(storage, own, draft, base, seen);
    },
    forget() {
      if (!storage) return;
      try {
        for (const [name, raw] of seen) {
          if (storage.getItem(name) === raw) forgetDraft(storage, name);
        }
      } catch {
        // Leave any copy we cannot check on the device.
      }
      seen.clear();
    },
  };
}
