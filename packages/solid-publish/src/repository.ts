// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { checkOwnerOnly } from "@jeswr/pod-access";
import {
  type GrantSnapshot,
  isRoleError,
  type RoleGrant,
  readGrants,
  setGrants,
} from "@jeswr/pod-access/roles";
import { createTypeIndex, type TypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  type Entry,
  type StorageClient,
  StorageError,
  type WriteResult,
} from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { type LookData, parseLook, serializeLook, validateLook } from "./look.js";
import {
  type PageData,
  parsePage,
  parseSite,
  SITE_CLASS,
  type SiteData,
  serializePage,
  serializeSite,
  validatePage,
  validateSite,
} from "./model.js";
import {
  escapeHtml,
  leavingMark,
  publicationFingerprint,
  type RenderSite,
  readFingerprint,
  readLeaving,
  renderFeed,
  renderIndex,
  renderPage,
} from "./render.js";
import { assertSlug, uniqueSlug } from "./slugs.js";

export interface Stored<T> {
  url: string;
  etag: string;
  data: T;
  /** Permanent deletion has started. Only finishing it is safe. */
  erasing?: true;
}
export interface StoredSite extends Stored<SiteData> {
  /** Absent for an unmodified theme, null for a document we must leave alone. */
  look?: Stored<LookData> | null;
}
export interface StoredPage extends Stored<PageData> {
  /** Private edits to a published page, not yet on the public site. */
  changes?: Stored<PageData>;
}
export interface PublishListing<T> {
  items: T[];
  invalid: { url: string }[];
}
export interface VersionListing extends PublishListing<StoredPage> {
  /** Pass this back to read the next group, from newest to oldest. */
  more?: string;
}
export interface ListingWithTrash<T> extends PublishListing<T> {
  /** Deleted, and kept for a while. Nothing here is public. The last one deleted comes first. */
  trash: T[];
}
/** What it takes to put a page back exactly as it was before it was deleted. */
export interface TrashedPage {
  site: StoredSite;
  page: StoredPage;
  was: { page: StoredPage; open: boolean };
}
/** `open`: whether readers could open the site until now. */
export interface TrashedSite {
  site: StoredSite;
  open: boolean;
}
/** How long something deleted can be brought back. */
export const TRASH_DAYS = 30;
/** When something in the trash is deleted for good. */
export const erasedAfter = (deleted: Date) => new Date(deleted.getTime() + TRASH_DAYS * 86_400_000);
export interface PublishRepository {
  listSites(): Promise<ListingWithTrash<StoredSite>>;
  listPages(site: StoredSite): Promise<ListingWithTrash<StoredPage>>;
  /** Check the versions of just the open documents, including appearance and private changes.
   * A missing file returns undefined. A record moved to Trash still has a deletion date. */
  latestSite(site: StoredSite): Promise<StoredSite | undefined>;
  latestPage(site: StoredSite, page: StoredPage): Promise<StoredPage | undefined>;
  /** The earlier contents of one page, kept privately as WebPage documents. */
  listVersions(site: StoredSite, page: StoredPage, before?: string): Promise<VersionListing>;
  /** The requested key is a preference. Open the returned URL after the folder is reserved. */
  createSite(key: string, data: SiteData): Promise<StoredSite>;
  saveSite(site: StoredSite, data: SiteData): Promise<StoredSite>;
  saveLook(site: StoredSite, data: LookData): Promise<StoredSite>;
  createPage(site: StoredSite, id: string, data: PageData): Promise<StoredPage>;
  savePage(site: StoredSite, page: StoredPage, data: PageData): Promise<StoredPage>;
  publish(
    site: StoredSite,
    page: StoredPage,
    data: PageData,
    /** The author knows that anyone may read it; `reopen`: and the rest of a site that was closed. */
    confirmed: boolean | "reopen",
  ): Promise<{ site: StoredSite; page: StoredPage }>;
  unpublish(site: StoredSite, page: StoredPage): Promise<{ site: StoredSite; page: StoredPage }>;
  /** Keep private edits to a published page. The public copy and its source stay as they are. */
  saveChanges(site: StoredSite, page: StoredPage, data: PageData): Promise<StoredPage>;
  /** Drop those edits, so the page reads as it was published. */
  discardChanges(site: StoredSite, page: StoredPage): Promise<StoredPage>;
  /**
   * Take a page off the public site, then put it in the trash with its newest words and pictures.
   * It is only in the trash once nobody else can open it.
   */
  trashPage(site: StoredSite, page: StoredPage): Promise<TrashedPage>;
  /** Out of the trash, as a private draft. Its address changes if another page took it. */
  restorePage(site: StoredSite, page: StoredPage): Promise<StoredPage>;
  /** Straight after `trashPage`: back as it was, public again if it was public. */
  undoTrashPage(
    site: StoredSite,
    page: StoredPage,
    was: TrashedPage["was"],
  ): Promise<{ site: StoredSite; page: StoredPage }>;
  /** Take a whole site down, then put it in the trash with everything in it. */
  trashSite(site: StoredSite): Promise<TrashedSite>;
  /** Out of the trash. Nobody else can open it until `refreshPublic(site, true)`. */
  restoreSite(site: StoredSite): Promise<StoredSite>;
  /** Straight after `trashSite`: back as it was, public again if it was public. */
  undoTrashSite(site: StoredSite, open: boolean): Promise<StoredSite>;
  /**
   * Whether something's time in the trash is over by the storage's own clock: a device's can be
   * wrong, and nobody is asked before it is deleted. Requires both the original save date
   * and the current storage time. Checking never changes the saved document.
   */
  expired<T extends StoredSite | StoredPage>(record: T): Promise<{ record: T; over: boolean }>;
  /** For good: take the page off the public site, then delete its source, edits and pictures. */
  deletePage(site: StoredSite, page: StoredPage): Promise<StoredSite>;
  /** For good: take the whole site down, then delete everything Publish stored for it. */
  deleteSite(site: StoredSite): Promise<void>;
  /** Keep a picture privately beside the site's drafts. Publishing a page copies what it uses. */
  addPicture(site: StoredSite, picture: Blob): Promise<string>;
  /** Whether the public files were made from exactly this site and these published pages. */
  isCurrent(site: StoredSite, listing: PublishListing<StoredPage>): Promise<boolean>;
  /**
   * Whether readers have been shut out of a site that was made public, which its owner does with
   * another app. Nothing but `reopen` lets them in again.
   */
  isClosed(site: StoredSite): Promise<boolean>;
  /** Whether a site that doesn't count as public has nothing left that a reader could open. */
  isDown(site: StoredSite): Promise<boolean>;
  /** `reopen`: let readers in, to every published page. */
  refreshPublic(site: StoredSite, reopen?: boolean): Promise<StoredSite>;
  publicUrl(site: StoredSite): string;
}
export class PublicationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PublicationError";
  }
}
/** The site was made private somewhere else. Only its author can decide to open it again. */
export class SiteClosedError extends PublicationError {
  constructor() {
    super("This site was made private, so readers can't open it. Open it again to publish.");
    this.name = "SiteClosedError";
  }
}
export class UnsupportedPublishAccessError extends PublicationError {
  constructor() {
    super("This pod's access control isn't supported by Publish yet.");
  }
}
/**
 * A slug folder kept files from an earlier unpublish. Publishing would make them public again,
 * so Publish refuses before any public write. Remove the files or choose another slug.
 */
export class RetainedFilesError extends PublicationError {
  readonly directory: string;
  constructor(directory: string) {
    super(
      `${directory} still holds files left by an earlier unpublish, and publishing here would make them public. Nothing was published. Remove those files or choose a different URL for this page.`,
    );
    this.name = "RetainedFilesError";
    this.directory = directory;
  }
}
/** Only passive picture formats: an SVG opened by itself may run scripts beside your data. */
const PICTURE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
const PICTURE = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.(?:png|jpg|gif|webp)";
const PICTURE_NAME = new RegExp(`^${PICTURE}$`);
/** How many public files are compared at once. */
const PARALLEL = 6;
const VERSIONS_PER_PAGE = 20;
const VERSION_FILE = /^([a-z0-9-]+)-\d{17,19}-[a-f0-9]{64}\.ttl$/;
class InvalidDocumentError extends PublicationError {}
/** What is in the trash is neither changed nor published, whoever still shows it. */
function assertKept(...records: { data: SiteData | PageData }[]) {
  if (records.some(({ data }) => data.deleted))
    throw new PublicationError("This is in Trash. Restore it first. Nothing was saved.");
}
function assertDeleted(record: StoredSite | StoredPage) {
  if (record.erasing)
    throw new PublicationError("Permanent deletion has started. Finish deleting this item.");
  if (!record.data.deleted) throw new PublicationError("This isn't in Trash. Reload to see it.");
}
/** Apart from what is in use, the last one deleted first. */
function withTrash<T extends StoredSite | StoredPage>(listing: PublishListing<T>) {
  const { items, invalid } = listing;
  const when = ({ data }: T) => Number(data.deleted);
  return {
    items: items.filter(({ data }) => !data.deleted),
    invalid,
    trash: items.filter(({ data }) => data.deleted).sort((a, b) => when(b) - when(a)),
  } satisfies ListingWithTrash<T>;
}
async function digestOf(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
type FileVersion = Pick<Stored<unknown>, "url" | "etag">;
/**
 * Keep an opaque receipt in the very write that moves a document to Trash. A Turtle
 * comment leaves the generated model and its subjects unchanged. No URL is ever read
 * from the receipt. A client that strips it can only cause more files to be kept.
 */
const stamp = (parent: string, { url, etag }: FileVersion) =>
  digestOf(new TextEncoder().encode(JSON.stringify([parent, url, etag])));
async function receipt(parent: string, files: FileVersion[]) {
  const stamps = await mapBounded(files, (file) => stamp(parent, file));
  return `# publish-files-v1 ${stamps.join(" ")}\n`;
}
function changedElsewhere() {
  return new PublicationError(
    "This was changed in another tab or on another device. Reload to see it.",
  );
}
function occupiedSlug() {
  return new PublicationError(
    "This public URL already has a page and some sources couldn't be read. Fix or remove the unreadable sources, then retry.",
  );
}
function missing(error: unknown): boolean {
  return error instanceof StorageError && error.code === "not-found";
}
function strongVersion(etag: string | null): etag is string {
  return !!etag && /^"[^"\r\n]*"$/.test(etag);
}
function validator(etag: string | null): string {
  if (!strongVersion(etag))
    throw new PublicationError("Your pod did not return a safe version. Reload before saving.");
  return etag;
}
const READ_CONCURRENCY = 12;
/** Bounded, in-order map. After a failure nothing new starts and the earliest failure is thrown. */
async function mapBounded<T, U>(items: readonly T[], work: (item: T) => Promise<U>): Promise<U[]> {
  const results: U[] = [];
  const failures: { index: number; error: unknown }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(READ_CONCURRENCY, items.length) }, async () => {
      while (next < items.length && !failures.length) {
        const index = next++;
        try {
          results[index] = await work(items[index] as T);
        } catch (error) {
          failures.push({ index, error });
        }
      }
    }),
  );
  const first = failures.sort((a, b) => a.index - b.index)[0];
  if (first) throw first.error;
  return results;
}
/** All reusable listing, source privacy, Type Index and static I/O stay in the SDK. */
export function publishRepository(
  client: StorageClient,
  fetch: typeof globalThis.fetch,
  owner: string,
  onWarning: (message: string) => void = console.warn,
  /** Version history needs its own verified private folder. Plain saves require no ACL operations. */
  options?: { keepVersions?: boolean },
): PublishRepository {
  // Deletions, permissions and versions are decided from these answers, and servers may let a
  // browser reuse an old one. A folder's kept listing would even miss pages published since.
  const storage: StorageClient = {
    ...client,
    head: (url, options) => client.head(url, { ...options, revalidate: true }),
    read: (url, options) => client.read(url, { ...options, revalidate: true }),
    readRdf: (url, options) => client.readRdf(url, { ...options, revalidate: true }),
    listAll: (url, options) => client.listAll(url, { ...options, revalidate: true }),
  };
  if (storage.protocol !== "solid")
    throw new PublicationError("Publish needs a Solid pod with stable public file paths.");
  const access = storage.features.accessControl;
  const model = access.state === "available" ? access.detail.model : "wac";
  // On ACP the roles use the Community Solid Server dialect; rules in another one refuse.
  if (model !== "wac" && model !== "acp") throw new UnsupportedPublishAccessError();
  const sourceRoot = new URL("publish/", storage.root).href;
  const privatePictures = new RegExp(
    `${sourceRoot.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}[a-z0-9-]+/images/(${PICTURE})`,
    "g",
  );
  const roleOptions = { fetch, webId: owner, root: storage.root, model };
  const manager: RoleGrant = {
    agent: { type: "webid", id: owner },
    role: "manager",
    inherited: false,
    source: "",
  };
  function grantOptions(url: string) {
    return {
      ...roleOptions,
      kind: url.endsWith("/") ? ("folder" as const) : ("resource" as const),
    };
  }
  async function currentGrants(url: string) {
    try {
      return await readGrants(url, grantOptions(url));
    } catch (error) {
      if (isRoleError(error) && error.code === "unsupported")
        throw new UnsupportedPublishAccessError();
      throw new PublicationError(
        `Couldn't read permissions for ${url}. Check your connection and the pod's ACL discovery, then retry.`,
        { cause: error },
      );
    }
  }
  async function permissions(url: string, publicRead: boolean, observed?: GrantSnapshot) {
    const options = grantOptions(url);
    const expected = observed ?? (await currentGrants(url));
    const grants = [
      manager,
      ...(publicRead
        ? [
            {
              agent: { type: "public" as const },
              role: "viewer" as const,
              inherited: false,
              source: "",
            },
          ]
        : []),
    ];
    const result = await setGrants([url], grants, { ...options, expected, ownOnly: true });
    if (result.failed.length)
      throw new PublicationError(
        "Your pod could not confirm the site's permissions. Nothing more was published.",
        { cause: result.failed[0]?.error },
      );
  }
  /**
   * The version a write produced. Some servers, Community Solid Server among them, send no ETag
   * with a write, and one asked for afterwards may already name another writer's text. So read the
   * document back: a version is this write's own only while it still holds exactly these bytes.
   */
  async function writtenVersion(url: string, body: string, result: WriteResult): Promise<string> {
    if (result.etagSource === "response") return validator(result.etag);
    const current = await storage.read(url, { accept: "text/turtle" });
    if ((await current.text()) !== body)
      throw new PublicationError(
        "The save could not confirm its own version. Reload before editing again.",
      );
    return validator(current.etag);
  }
  async function assertOwnerOnly(url: string) {
    // The roles API above only supports CSS ACP. Require the same dialect here,
    // including an explicit check for contradictory evidence in each policy.
    const result = await checkOwnerOnly({
      storage,
      url,
      ownerWebId: owner,
      ...(model === "acp" && { accessModel: model, acpDialect: "css" as const }),
    });
    if (!result.private)
      throw new PublicationError(
        `Couldn't verify owner-only permissions for ${url}: ${result.reasons
          .map(
            ({ subject, modes, reason }) =>
              `${reason} (${subject}${modes.length ? `: ${modes.join(", ")}` : ""})`,
          )
          .join("; ")}. Check this resource's access rules before publishing.`,
      );
  }
  async function newContainer(
    parent: string,
    name: string,
    privateSource: boolean,
  ): Promise<string> {
    const url = new URL(`${name}/`, parent).href;
    const made = await storage.create(parent, null, { name, kind: "container" });
    if (made.url !== url) throw new PublicationError("The pod returned a different file path.");
    if (privateSource) await permissions(url, false);
    return url;
  }
  async function container(parent: string, name: string, privateSource = false): Promise<string> {
    const url = new URL(`${name}/`, parent).href;
    if (await exists(url)) return url;
    try {
      return await newContainer(parent, name, privateSource);
    } catch (error) {
      if (!(error instanceof StorageError && error.code === "conflict")) throw error;
      await storage.head(url);
    }
    return url;
  }
  /** Folder listings are untrusted, even on the owner's own storage. */
  function childKey(root: string, url: string) {
    const key = url.slice(root.length, -1);
    return url === `${root}${key}/` && key.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)
      ? key
      : undefined;
  }
  function siteKey(site: StoredSite): string {
    const key = site.url.slice(sourceRoot.length).split("/")[0] as string;
    assertSlug(key);
    if (site.url !== new URL(`${key}/site.ttl`, sourceRoot).href)
      throw new TypeError("Site is outside Publish storage.");
    return key;
  }
  const idOf = (page: StoredPage) => page.url.slice(page.url.lastIndexOf("/") + 1, -".ttl".length);
  function pageScope(site: StoredSite, page: StoredPage): void {
    siteKey(site);
    const root = new URL("pages/", site.url).href;
    const id = page.url.slice(root.length, -4);
    if (!/^[a-z0-9-]+$/.test(id) || page.url !== `${root}${id}.ttl`)
      throw new TypeError("Page is outside its site.");
  }
  function changesUrl(site: StoredSite, page: StoredPage): string {
    pageScope(site, page);
    return new URL(`changes/${idOf(page)}.ttl`, site.url).href;
  }
  /** The private pictures a page uses, by file name. */
  function picturesOf(data: PageData): Map<string, string> {
    return new Map(
      [...`${data.body}\n${data.image ?? ""}`.matchAll(privatePictures)].map(([url, name]) => [
        name as string,
        url,
      ]),
    );
  }
  function forReaders(site: StoredSite): RenderSite {
    const view: RenderSite = { ...site.data, publicUrl: publicUrl(site) };
    if (site.look) {
      view.look = { ...site.look.data };
      if (view.look.picture)
        view.look.picture = new URL(headerName(site.url, view.look.picture), view.publicUrl).href;
    }
    return view;
  }
  /** The page as readers get it: its pictures are the copies in its own public folder. */
  function publicCopy(site: StoredSite, data: PageData): PageData {
    const folder = new URL(`${data.slug}/`, publicUrl(site)).href;
    const copy = { ...data, body: data.body.replace(privatePictures, `${folder}$1`) };
    if (copy.image) copy.image = copy.image.replace(privatePictures, `${folder}$1`);
    return copy;
  }
  function publicUrl(site: StoredSite): string {
    return new URL(`public/sites/${siteKey(site)}/`, storage.root).href;
  }
  async function requireCurrent(record: StoredSite | StoredPage) {
    const current = await storage.head(record.url);
    if (validator(current.etag) !== record.etag) throw changedElsewhere();
  }
  /** Edits to a draft can coexist with a change to the site settings, but never a deletion. */
  async function activeSite(site: StoredSite) {
    siteKey(site);
    assertKept(site, await read<SiteData>(site.url, parseSite));
  }
  async function initialise() {
    await container(storage.root, "publish", true);
  }
  async function read<T>(
    url: string,
    parse: typeof parseSite | typeof parsePage,
  ): Promise<Stored<T>> {
    const result = await storage.readRdf(url);
    const ordinary = parse(url, result.dataset);
    const data = ordinary ?? parse(`${url}#deleting`, result.dataset);
    if (!data || (!ordinary && !data.deleted))
      throw new InvalidDocumentError(
        "A Publish document is invalid. Your pod data has been left in place.",
      );
    try {
      return {
        url,
        etag: validator(result.etag),
        data: data as T,
        ...(!ordinary && { erasing: true as const }),
      };
    } catch (cause) {
      throw new InvalidDocumentError(`The Publish document at ${url} has no safe version.`, {
        cause,
      });
    }
  }
  async function privateCreate(
    parent: string,
    name: string,
    body: string,
  ): Promise<{ url: string; etag: string }> {
    await assertOwnerOnly(parent);
    const made = await storage.create(parent, "", { name, contentType: "text/turtle" });
    if (made.url !== new URL(encodeURIComponent(name), parent).href)
      throw new PublicationError("The pod returned a different source path.");
    // Empty placeholders inherit the private parent. Seal the resource before any source bytes.
    await permissions(made.url, false);
    const empty = await storage.read(made.url);
    if ((await empty.text()) !== "")
      throw new PublicationError("This file changed while it was being created.");
    const result = await storage.write(made.url, body, {
      ifMatch: validator(empty.etag),
      contentType: "text/turtle",
    });
    return { url: made.url, etag: await writtenVersion(made.url, body, result) };
  }
  // The Type Index owns RDF bootstrap. Its new private files are sealed before content;
  // edits verify index/preferences privacy while preserving the public profile's audience.
  const indexStorage: StorageClient = {
    ...storage,
    create: async (parent, body, options) => {
      if (options?.kind === "container") {
        if (!options.name) throw new PublicationError("Unsupported Type Index creation.");
        const url = await container(parent, options.name, true);
        return {
          url,
          etag: (await storage.head(url)).etag,
          created: true,
          etagSource: "follow-up",
        };
      }
      if (!options?.name || typeof body !== "string")
        throw new PublicationError("Unsupported Type Index creation.");
      const created = await privateCreate(parent, options.name, body);
      return { ...created, created: true, etagSource: "response" };
    },
    writeRdf: async (url, dataset, options) => {
      if (url !== owner.split("#")[0]) await assertOwnerOnly(url);
      return storage.writeRdf(url, dataset, options);
    },
  };
  // A WebID outside this storage cannot be registered through it (`scope`). Registration is only
  // discovery metadata, so Publish opens without it and says so when it saves a site.
  let index: TypeIndex | undefined;
  try {
    index = createTypeIndex({
      storage: indexStorage,
      features: storage.features,
      profile: owner,
      fetch,
    });
  } catch (error) {
    if (!(error instanceof StorageError) || error.code !== "scope") throw error;
  }
  let indexWarned = false;
  function sessionExpired(cause: unknown) {
    return new PublicationError("Your pod session has expired. Reconnect to open Publish.", {
      cause,
    });
  }
  /** A container's members; `absent` answers when the container itself does not exist. */
  async function members(url: string, absent: () => Promise<Entry[]>): Promise<Entry[]> {
    const entries: Entry[] = [];
    try {
      for await (const entry of storage.listAll(url)) entries.push(entry);
    } catch (error) {
      if (missing(error) && !entries.length) return absent();
      throw error;
    }
    return entries;
  }
  /** Read sources together, keeping their order. Missing ones are skipped, unusable ones reported. */
  async function readAll<T>(
    urls: readonly string[],
    parse: typeof parseSite | typeof parsePage,
  ): Promise<PublishListing<Stored<T>>> {
    const items: Stored<T>[] = [];
    const invalid: { url: string }[] = [];
    const found = await mapBounded(urls, async (url) => {
      try {
        return await read<T>(url, parse);
      } catch (error) {
        if (missing(error)) return null;
        if (error instanceof StorageError && error.code === "unauthenticated")
          throw sessionExpired(error);
        if (
          error instanceof InvalidDocumentError ||
          (error instanceof StorageError &&
            ["not-rdf", "forbidden", "payload-too-large"].includes(error.code))
        )
          return "invalid";
        throw error;
      }
    });
    for (const [position, entry] of found.entries()) {
      if (entry === "invalid") invalid.push({ url: urls[position] as string });
      else if (entry) items.push(entry);
    }
    return { items, invalid };
  }
  /** The source folder's members; the first open creates the folder. */
  async function sourceMembers(): Promise<Entry[]> {
    return members(sourceRoot, async () => {
      await initialise();
      const entries: Entry[] = [];
      for await (const entry of storage.listAll(sourceRoot)) entries.push(entry);
      return entries;
    });
  }
  const lookUrl = (siteUrl: string) => new URL("look.ttl", siteUrl).href;
  function headerName(siteUrl: string, picture: string): string {
    const images = new URL("images/", siteUrl).href;
    const name = picture.slice(images.length);
    if (!picture.startsWith(images) || !PICTURE_NAME.test(name))
      throw new PublicationError("Choose a header picture from this site.");
    return `header-${name}`;
  }
  async function readLook(siteUrl: string): Promise<StoredSite["look"]> {
    const url = lookUrl(siteUrl);
    try {
      const result = await storage.readRdf(url);
      const data = parseLook(url, result.dataset);
      if (data) {
        if (data.picture) headerName(siteUrl, data.picture);
        return { url, etag: validator(result.etag), data };
      }
    } catch (error) {
      if (missing(error)) return undefined;
      if (
        !(
          error instanceof PublicationError ||
          (error instanceof StorageError &&
            ["not-rdf", "forbidden", "payload-too-large"].includes(error.code))
        )
      )
        throw error;
    }
    onWarning("Couldn't read the site's appearance. It has been left in place.");
    return null;
  }
  /** A stale editor may still save a draft. It must not replace a newer design in public. */
  async function requireLook(site: StoredSite) {
    const stored = await readLook(site.url);
    if (stored === null || site.look === null || stored?.etag !== site.look?.etag)
      throw changedElsewhere();
    if (stored) await assertOwnerOnly(stored.url);
  }
  async function listSites(): Promise<ListingWithTrash<StoredSite>> {
    // Both only discover sites, so they are read together; a folder failure is reported first.
    const [folder, discovered] = await Promise.allSettled([
      sourceMembers(),
      index?.find(SITE_CLASS),
    ]);
    if (folder.status === "rejected") throw folder.reason;
    const urls = new Set<string>();
    for (const entry of folder.value) {
      if (entry.kind !== "container" || !childKey(sourceRoot, entry.url)) continue;
      urls.add(new URL("site.ttl", entry.url).href);
    }
    let hints: string[] = [];
    if (discovered.status === "fulfilled") hints = discovered.value ?? [];
    else {
      const cause: unknown = discovered.reason;
      if (cause instanceof StorageError && cause.code === "unauthenticated")
        throw sessionExpired(cause);
      // One notice per repository: every reload would otherwise repeat the same fallback toast.
      if (!indexWarned)
        onWarning(
          "Couldn't read the private Type Index. Publish is showing sites found in its source folder.",
        );
      indexWarned = true;
    }
    for (const url of hints) {
      // Discovery hints never widen this app's write boundary.
      try {
        siteKey({ url } as StoredSite);
        urls.add(url);
      } catch {
        /* Foreign models remain untouched. */
      }
    }
    const [{ items, invalid }, looks] = await Promise.all([
      readAll<SiteData>([...urls], parseSite),
      mapBounded([...urls], async (url) => [url, await readLook(url)] as const),
    ]);
    const bySite = new Map(looks);
    for (const site of items) {
      const look = bySite.get(site.url);
      if (look !== undefined) (site as StoredSite).look = look;
    }
    return withTrash({
      items: items.sort((a, b) => a.data.name.localeCompare(b.data.name)),
      invalid,
    });
  }
  async function documentsIn(
    site: StoredSite,
    folder: "pages/" | "changes/" | "versions/",
  ): Promise<string[]> {
    const parent = new URL(folder, site.url).href;
    const entries = await members(parent, async () => []);
    return entries
      .filter(
        ({ kind, url }) =>
          kind === "resource" &&
          url.startsWith(parent) &&
          (folder === "versions/" ? VERSION_FILE : /^[-a-z0-9]+\.ttl$/).test(
            url.slice(parent.length),
          ),
      )
      .map((entry) => entry.url);
  }
  /** Only immutable snapshots of this exact page, including when another id has its prefix. */
  async function versionUrls(site: StoredSite, page: StoredPage) {
    pageScope(site, page);
    const parent = new URL("versions/", site.url).href;
    return (await documentsIn(site, "versions/")).filter(
      (url) => VERSION_FILE.exec(url.slice(parent.length))?.[1] === idOf(page),
    );
  }
  async function listVersions(
    site: StoredSite,
    page: StoredPage,
    before?: string,
  ): Promise<VersionListing> {
    const urls = (await versionUrls(site, page))
      .filter((url) => !before || url < before)
      .sort()
      .reverse();
    const group = urls.slice(0, VERSIONS_PER_PAGE);
    const listing = await readAll<PageData>(group, parsePage);
    return urls.length > group.length ? { ...listing, more: group.at(-1) as string } : listing;
  }
  /**
   * Keep the words about to be replaced. The time orders the files and the digest
   * gives a retry the same name even after a lost reply. A failed snapshot leaves
   * the current draft in place. A change to menu position alone needs no snapshot.
   */
  async function remember(
    site: StoredSite,
    page: StoredPage,
    previous: PageData,
    next: PageData,
    recovering = false,
  ) {
    // Unseen words have no other safe copy, even if ordinary history is off.
    if (!recovering && !options?.keepVersions) return;
    const source = await serializePage(page.url, previous);
    if (
      source ===
      (await serializePage(page.url, {
        ...next,
        position: previous.position,
        modified: previous.modified,
      }))
    )
      return;
    const folder = await container(new URL("./", site.url).href, "versions", true);
    await assertOwnerOnly(folder);
    const hash = await digestOf(new TextEncoder().encode(source));
    const stamp = previous.modified.toISOString().replace(/\D/g, "");
    const name = `${idOf(page)}-${stamp}-${hash}.ttl`;
    const url = new URL(name, folder).href;
    const body = await serializePage(url, previous);
    try {
      const saved = await storage.create(folder, body, { name, contentType: "text/turtle" });
      if (saved.url !== url)
        throw new PublicationError("The version was saved at a different address.");
      if (recovering)
        onWarning(
          `Publish kept other unpublished changes to “${page.data.title}” in Version history.`,
        );
    } catch (error) {
      if (
        !(
          error instanceof StorageError &&
          (error.code === "conflict" || error.code === "precondition-failed")
        )
      )
        throw error;
      if ((await (await storage.read(url)).text()) !== body) throw changedElsewhere();
    }
  }
  /** Unreadable edits never hide the page itself; they are left in place and warned about. */
  async function readChanges(url: string): Promise<Stored<PageData> | undefined> {
    try {
      return await read<PageData>(url, parsePage);
    } catch (error) {
      if (missing(error)) return undefined;
      if (!(error instanceof InvalidDocumentError)) throw error;
      onWarning(
        `Publish couldn't read the unpublished changes at ${url}. They were left in place.`,
      );
      return undefined;
    }
  }
  /** A hint to a reader. Writes always check their own preconditions again. */
  async function versionAt(url: string) {
    try {
      return validator((await storage.head(url)).etag);
    } catch (error) {
      if (!missing(error)) throw error;
      return undefined;
    }
  }
  async function latestSite(site: StoredSite): Promise<StoredSite | undefined> {
    siteKey(site);
    const tag = await versionAt(site.url);
    if (!tag) return;
    const { look, ...before } = site;
    const main = tag === site.etag ? before : await read<SiteData>(site.url, parseSite);
    const appearance = await versionAt(lookUrl(site.url));
    if (!appearance) return main;
    const current = appearance === look?.etag ? look : await readLook(site.url);
    return current === undefined ? main : { ...main, look: current };
  }
  async function latestPage(site: StoredSite, page: StoredPage): Promise<StoredPage | undefined> {
    const url = changesUrl(site, page);
    const tag = await versionAt(page.url);
    if (!tag) return;
    const { changes, ...before } = page;
    const main = tag === page.etag ? before : await read<PageData>(page.url, parsePage);
    if (main.data.status !== "published") return main;
    const edits = await versionAt(url);
    if (!edits) return main;
    const current = edits === changes?.etag ? changes : await readChanges(url);
    return current && current.data.modified > main.data.modified
      ? { ...main, changes: current }
      : main;
  }
  async function listPages(site: StoredSite): Promise<ListingWithTrash<StoredPage>> {
    siteKey(site);
    const urls = await documentsIn(site, "pages/");
    for (const url of urls) pageScope(site, { url } as StoredPage);
    const [{ items: stored, invalid }, edited] = await Promise.all([
      readAll<PageData>(urls, parsePage),
      documentsIn(site, "changes/"),
    ]);
    const items: StoredPage[] = [];
    const withChanges = await mapBounded(stored, async (page): Promise<StoredPage | null> => {
      const url = changesUrl(site, page);
      if (page.data.status !== "published" || !edited.includes(url)) return page;
      try {
        const changes = await readChanges(url);
        // Older edits may be a leftover. Preserve them before any later replacement.
        return changes && changes.data.modified > page.data.modified ? { ...page, changes } : page;
      } catch (error) {
        if (error instanceof StorageError && error.code === "unauthenticated")
          throw sessionExpired(error);
        if (
          error instanceof StorageError &&
          ["not-rdf", "forbidden", "payload-too-large"].includes(error.code)
        )
          return null;
        throw error;
      }
    });
    for (const [position, page] of withChanges.entries()) {
      if (page) items.push(page);
      else invalid.push({ url: (stored[position] as StoredPage).url });
    }
    return withTrash({
      items: items.sort(
        (a, b) => a.data.position - b.data.position || a.data.slug.localeCompare(b.data.slug),
      ),
      invalid,
    });
  }
  // The site document can be gone while a newer draft, a picture or public
  // files remain. Reserve a new folder even if the listing missed a race.
  async function newSiteFolder(key: string): Promise<string> {
    const publicRoot = new URL("public/sites/", storage.root).href;
    const taken = [
      ...(await sourceMembers()).map(({ url }) => childKey(sourceRoot, url)),
      ...(await members(publicRoot, async () => [])).map(({ url }) => childKey(publicRoot, url)),
    ].filter((name) => name !== undefined);
    // Recheck both addresses. A listing may be incomplete or another
    // writer may just have taken the name. Try one fresh name in that case.
    for (let attempt = 0; attempt < 2; attempt++) {
      const name = uniqueSlug(key, taken);
      taken.push(name);
      const url = new URL(`${name}/`, sourceRoot).href;
      if (await exists(url)) {
        await assertOwnerOnly(url);
        continue;
      }
      if (await exists(new URL(`${name}/`, publicRoot).href)) continue;
      try {
        return await newContainer(sourceRoot, name, true);
      } catch (error) {
        if (!(error instanceof StorageError && error.code === "conflict")) throw error;
      }
    }
    throw changedElsewhere();
  }
  async function createSite(key: string, data: SiteData): Promise<StoredSite> {
    assertSlug(key);
    assertKept({ data });
    validateSite(data);
    const root = await newSiteFolder(key);
    const url = new URL("site.ttl", root).href;
    const made = await privateCreate(
      root,
      "site.ttl",
      await serializeSite(url, { ...data, publicUrl: undefined }),
    );
    const site = { ...made, data: validateSite({ ...data, publicUrl: undefined }) };
    try {
      if (!index) throw new PublicationError("The WebID profile is outside this pod's storage.");
      await index.register(SITE_CLASS, { instance: made.url });
    } catch {
      onWarning(
        `Your site was saved at ${made.url}, but its private Type Index registration failed. Publish can still open it; other apps may not discover it.`,
      );
    }
    return site;
  }
  async function writeSite(site: StoredSite, data: SiteData, note = ""): Promise<StoredSite> {
    siteKey(site);
    const valid = validateSite(data);
    const body = note + (await serializeSite(site.url, valid));
    const saved = await storage.write(site.url, body, {
      ifMatch: site.etag,
      contentType: "text/turtle",
    });
    return { ...site, etag: await writtenVersion(site.url, body, saved), data: valid };
  }
  async function saveSite(site: StoredSite, data: SiteData): Promise<StoredSite> {
    assertKept(site, { data });
    await activeSite(site);
    return writeSite(site, { ...data, publicUrl: site.data.publicUrl });
  }
  async function saveLook(site: StoredSite, data: LookData): Promise<StoredSite> {
    await activeSite(site);
    await requireCurrent(site);
    const url = lookUrl(site.url);
    const home = new URL("./", site.url).href;
    const valid = validateLook(data);
    if (data.picture) {
      headerName(site.url, data.picture);
      await storage.head(data.picture);
      await assertOwnerOnly(data.picture);
    }
    await assertOwnerOnly(home);
    const body = await serializeLook(url, valid);
    const current = await readLook(site.url);
    if (current === null || site.look === null) throw changedElsewhere();
    if (current) {
      await assertOwnerOnly(url);
      // A lost reply is safe to retry, but only with exactly these words.
      if ((await serializeLook(url, current.data)) === body) return { ...site, look: current };
    }
    if (current?.etag !== site.look?.etag) throw changedElsewhere();
    const saved = current
      ? await storage.write(url, body, { ifMatch: current.etag, contentType: "text/turtle" })
      : await storage.create(home, body, { name: "look.ttl", contentType: "text/turtle" });
    if (saved.url !== url)
      throw new PublicationError("The pod returned a different appearance path.");
    const look = { url, etag: await writtenVersion(url, body, saved), data: valid };
    return { ...site, look };
  }
  async function checkSlug(site: StoredSite, data: PageData, except?: string) {
    const { items: all } = await listPages(site);
    if (all.some((p) => p.url !== except && p.data.slug === data.slug))
      throw new TypeError("Another page already uses this URL. Choose a different slug.");
  }
  async function createPage(site: StoredSite, id: string, data: PageData): Promise<StoredPage> {
    assertSlug(id);
    assertKept(site, { data });
    validatePage(data);
    // A new page is always a private draft; only `publish` makes a page public.
    if (data.status === "published")
      throw new PublicationError(
        "A new page starts as a private draft. Create it, then use publish. Nothing was saved.",
      );
    await activeSite(site);
    await checkSlug(site, data);
    const root = await container(new URL("./", site.url).href, "pages", true);
    const url = new URL(`${id}.ttl`, root).href;
    const valid = validatePage(data);
    const made = await privateCreate(root, `${id}.ttl`, await serializePage(url, valid));
    return { ...made, data: valid };
  }
  async function saveChanges(
    site: StoredSite,
    page: StoredPage,
    data: PageData,
  ): Promise<StoredPage> {
    const url = changesUrl(site, page);
    assertKept(site, page, { data });
    if (page.data.status !== "published")
      throw new PublicationError("Only a published page keeps separate changes. Save the draft.");
    // These words were written over the published ones, so those must still be the same.
    await activeSite(site);
    await requireCurrent(page);
    let etag = page.changes?.etag;
    if (!etag && (await exists(url))) {
      // Left behind by an interrupted publish, or written by another tab or device.
      const other = await seenChanges(site, page);
      if (!other) throw changedElsewhere();
      etag = other.etag;
    }
    await remember(site, page, (page.changes ?? page).data, data);
    return { ...page, changes: await storeChanges(site, url, data, etag) };
  }
  async function storeChanges(
    site: StoredSite,
    url: string,
    data: PageData,
    etag: string | undefined,
  ): Promise<Stored<PageData>> {
    const valid = validatePage({ ...data, status: "draft" });
    // The page's own parser and builder: a private edit is a draft of the same page.
    const body = await serializePage(url, valid);
    if (!etag) {
      const root = await container(new URL("./", site.url).href, "changes", true);
      const made = await privateCreate(root, url.slice(root.length), body);
      return { ...made, data: valid };
    }
    const saved = await storage.write(url, body, { ifMatch: etag, contentType: "text/turtle" });
    return { url, etag: await writtenVersion(url, body, saved), data: valid };
  }
  /**
   * Refuse a stale editor's changes. A draft or a clock difference can also hide
   * edits saved between checking the page and taking it down. Neither the status
   * nor a timestamp proves those words were adopted. Keep them privately first.
   */
  async function seenChanges(
    site: StoredSite,
    page: StoredPage,
  ): Promise<Stored<PageData> | undefined> {
    const stored = await readChanges(changesUrl(site, page));
    const unpublished =
      page.data.status === "published" && stored && stored.data.modified > page.data.modified;
    if (stored?.etag !== page.changes?.etag && (page.changes || unpublished))
      throw changedElsewhere();
    if (stored && !page.changes) {
      const { deleted: _deleted, ...data } = page.data;
      await remember(site, page, stored.data, { ...data, status: "draft" }, true);
    }
    return stored;
  }
  /** Only the edits that were read: any written since are kept. */
  async function removeChanges(stored: Stored<PageData> | undefined) {
    if (stored) await storage.delete(stored.url, { ifMatch: stored.etag });
  }
  /** A lost reply leaves the edits for the next save to check against the page again. */
  const forgetChanges = (stored: Stored<PageData> | undefined) =>
    removeChanges(stored).catch(() => {});
  async function discardChanges(site: StoredSite, page: StoredPage): Promise<StoredPage> {
    pageScope(site, page);
    assertKept(page);
    await activeSite(site);
    await requireCurrent(page);
    const edits = await seenChanges(site, page);
    if (page.changes) await remember(site, page, page.changes.data, page.data);
    await removeChanges(edits);
    const { changes: _changes, ...published } = page;
    return published;
  }
  // Saving a draft source must never change what is public. Once a page is published (or would
  // become so), its source only changes through `publish`, which rebuilds the public copy in the
  // same explicit step. Re-ordering is the one exception: it changes no page content.
  async function assertDraftSave(page: StoredPage, data: PageData) {
    // Judge the stored page, never the caller's copy of it; a stale write still fails `If-Match`.
    const current = await read<PageData>(page.url, parsePage);
    assertKept(current);
    if (current.data.status !== "published" && data.status !== "published") return;
    // The one change a published page accepts here is its position.
    if (current.data.status === "published" && data.status === "published") {
      const moved = { ...data, position: current.data.position };
      if ((await serializePage(page.url, moved)) === (await serializePage(page.url, current.data)))
        return;
    }
    throw new PublicationError(
      "This page is published. Use publish to update it, or unpublish it to edit a private draft. Nothing was saved.",
    );
  }
  async function savePage(site: StoredSite, page: StoredPage, data: PageData): Promise<StoredPage> {
    pageScope(site, page);
    assertKept(site, { ...page, data });
    await activeSite(site);
    await assertDraftSave(page, validatePage(data));
    if (page.data.status === "draft") await remember(site, page, page.data, data);
    const saved = await writePage(site, page, data);
    return page.changes ? { ...saved, changes: page.changes } : saved;
  }
  async function writePage(
    site: StoredSite,
    page: StoredPage,
    data: PageData,
    note = "",
  ): Promise<StoredPage> {
    const valid = validatePage(data);
    // An unchanged address was checked when it was chosen; the ETag proves it is still this one's.
    if (valid.slug !== page.data.slug) await checkSlug(site, valid, page.url);
    const body = note + (await serializePage(page.url, valid));
    const saved = await storage.write(page.url, body, {
      ifMatch: page.etag,
      contentType: "text/turtle",
    });
    return { url: page.url, etag: await writtenVersion(page.url, body, saved), data: valid };
  }
  async function exists(url: string): Promise<boolean> {
    try {
      await storage.head(url);
      return true;
    } catch (error) {
      if (!missing(error)) throw error;
      return false;
    }
  }
  async function output(root: string, url: string, body: string, type: string, createOnly = false) {
    if (!createOnly) {
      try {
        const current = await storage.head(url);
        const existing = await storage.read(url);
        if (existing.etag !== current.etag) throw changedElsewhere();
        if (!siteDocument(root, url, await existing.text()))
          throw new RetainedFilesError(new URL("./", url).href);
        await storage.write(url, body, { ifMatch: validator(current.etag), contentType: type });
        return;
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
    const parent = new URL("./", url).href;
    const made = await storage.create(parent, body, {
      name: url.slice(parent.length),
      contentType: type,
    });
    if (made.url !== url) throw new PublicationError("The pod returned a different output path.");
  }
  function pictureTypeMatches(url: string, contentType: string | null) {
    const suffix = PICTURE_TYPES[contentType?.split(";")[0] ?? ""];
    return Boolean(suffix && url.endsWith(`.${suffix}`));
  }
  async function removeDirectory(url: string) {
    try {
      const current = await storage.head(url);
      await storage.delete(url, { ifMatch: validator(current.etag) });
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  /** A name identifies a possible copy. Only the same passive type and bytes identify the file. */
  async function matchingCopy(source: string, url: string) {
    if (!(await exists(source))) return;
    const file = await storage.read(url);
    if (!pictureTypeMatches(url, file.contentType)) return;
    const original = await storage.read(source);
    if (sameBytes(await original.bytes(), await file.bytes())) return file;
  }
  async function removeCopy(source: string, url: string) {
    const copy = await matchingCopy(source, url);
    if (!copy) {
      onWarning(
        `Publish kept ${url} because it couldn't verify the picture. It may still be public.`,
      );
      return false;
    }
    await storage.delete(url, { ifMatch: validator(copy.etag) });
    return true;
  }
  /** Check the addresses we published even if the server omitted them from its listing. */
  async function copiesIn(directory: string, prefix: string, known: Iterable<string>) {
    const copies = new Map<string, string>();
    const location = directory + prefix;
    for (const { kind, url } of await members(directory, async () => [])) {
      const name = url.slice(location.length);
      if (kind === "resource" && url.startsWith(location) && PICTURE_NAME.test(name))
        copies.set(name, url);
    }
    for (const name of known)
      if (!copies.has(name) && (await exists(location + name))) copies.set(name, location + name);
    return copies;
  }
  async function removePictures(
    site: StoredSite,
    directory: string,
    keep: ReadonlyMap<string, string> = new Map(),
    known?: ReadonlyMap<string, string>,
  ) {
    for (const [name, url] of await copiesIn(directory, "", known?.keys() ?? [])) {
      if (keep.has(name)) continue;
      const source = known?.get(name) ?? new URL(`images/${name}`, site.url).href;
      await removeCopy(source, url);
    }
  }
  function sameBytes(left: Uint8Array, right: Uint8Array) {
    return left.length === right.length && left.every((byte, index) => byte === right[index]);
  }
  /** The banner belongs to the site, including on a site that opens with its first page. */
  async function copyHeader(site: StoredSite, name: string) {
    const source = site.look?.data.picture as string;
    const root = publicUrl(site);
    const url = new URL(name, root).href;
    if (await exists(url)) {
      if (!(await matchingCopy(source, url))) throw new RetainedFilesError(root);
      return;
    }
    const bytes = await (await storage.read(source)).bytes();
    const contentType = Object.keys(PICTURE_TYPES).find((type) =>
      name.endsWith(`.${PICTURE_TYPES[type]}`),
    ) as string;
    const made = await storage.create(root, bytes, { name, contentType });
    if (made.url !== url) throw new PublicationError("The pod returned a different header path.");
  }
  async function removeHeaders(site: StoredSite, keep?: string) {
    const root = publicUrl(site);
    const picture = site.look?.data.picture;
    const known = picture ? [headerName(site.url, picture).slice("header-".length)] : [];
    for (const [name, url] of await copiesIn(root, "header-", known)) {
      if (url === root + keep) continue;
      const source = new URL(`images/${name}`, site.url).href;
      if (!(await removeCopy(source, url)) && source === picture) await assertOwnerOnly(url);
    }
  }
  /** Copy a page's private pictures beside its public HTML. Names are unique to their bytes. */
  async function copyPictures(directory: string, page: PageData) {
    for (const [name, source] of picturesOf(page)) {
      const url = new URL(name, directory).href;
      if (await exists(url)) {
        if (!(await matchingCopy(source, url))) throw new RetainedFilesError(directory);
        continue;
      }
      let picture: Awaited<ReturnType<typeof storage.read>>;
      try {
        picture = await storage.read(source);
      } catch (error) {
        if (!missing(error)) throw error;
        onWarning(
          `A picture in “${page.title}” is missing from your storage, so it can't be shown.`,
        );
        continue;
      }
      const contentType = Object.keys(PICTURE_TYPES).find((type) =>
        name.endsWith(`.${PICTURE_TYPES[type]}`),
      ) as string;
      await storage.create(directory, await picture.bytes(), { name, contentType });
    }
  }
  async function removePageOutput(site: StoredSite, slug: string, page?: PageData) {
    assertSlug(slug);
    const directory = new URL(`${slug}/`, publicUrl(site)).href;
    if (!(await exists(directory))) return;
    await removePictures(site, directory, undefined, page && picturesOf(page));
    await removeDocument(
      publicUrl(site),
      new URL("index.html", directory).href,
      page?.status === "draft" && page.published ? { site, slug } : undefined,
    );
    try {
      await removeDirectory(directory);
    } catch (error) {
      if (!(error instanceof StorageError && error.code === "conflict")) throw error;
      // Keep unrelated files. On WAC an own ACL prevents the site's public defaults applying here.
      // ACP adds the site's public rule to the folder's own, so say what the check finds.
      await permissions(directory, false);
      const { private: closed } = await checkOwnerOnly({
        ...{ storage, url: directory, ownerWebId: owner },
      });
      onWarning(
        `Publish removed its page from ${directory}. Extra files were left in this folder, which ${
          closed
            ? "is now owner-only."
            : "others may still be able to read. Move or delete them if they should be private."
        }`,
      );
    }
  }
  async function cleanStaleOutput(site: StoredSite, pages: readonly PageData[]) {
    const root = publicUrl(site);
    const live = new Set(pages.filter((p) => p.status === "published").map((p) => p.slug));
    if (!(await exists(root))) return;
    for await (const entry of storage.listAll(root)) {
      if (entry.kind !== "container") continue;
      const slug = childKey(root, entry.url);
      if (!slug) continue;
      if (!live.has(slug)) {
        // A folder alone doesn't identify an old address. The site feed link also occurs
        // on earlier renderers and on the page that doubles as the front page.
        const html = await publicText(new URL("index.html", entry.url).href);
        if (html === undefined || !siteHtml(root, html)) continue;
        await removePageOutput(site, slug);
      }
    }
  }
  function siteHtml(root: string, html: string) {
    return (
      html.startsWith('<!doctype html><html lang="') &&
      html.includes('<link rel="alternate" type="application/rss+xml" title="') &&
      html.includes(`href="${escapeHtml(new URL("feed.xml", root).href)}"><style>`) &&
      html.includes('<a class="skip" href="#content">Skip to content</a>')
    );
  }
  function siteDocument(root: string, url: string, text: string) {
    if (url !== new URL("feed.xml", root).href) return siteHtml(root, text);
    return (
      text.startsWith('<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"') &&
      text.includes(
        `<link>${escapeHtml(new URL("index.html", root).href)}</link><atom:link href="${escapeHtml(url)}" rel="self" type="application/rss+xml"/>`,
      )
    );
  }
  /** An interrupted unpublish can leave part of an old page at its former public
   * address. It must come down. Keep any unrecognised bytes privately first. */
  async function removeDocument(
    root: string,
    url: string,
    former?: { site: StoredSite; slug: string },
  ) {
    let file: Awaited<ReturnType<typeof storage.read>>;
    try {
      file = await storage.read(url);
    } catch (error) {
      if (missing(error)) return;
      throw error;
    }
    const bytes = await file.bytes();
    if (!siteDocument(root, url, new TextDecoder().decode(bytes))) {
      if (!former) return;
      const home = new URL("./", former.site.url).href;
      const name = `recovered-${former.slug}-${await digestOf(bytes)}.bin`;
      const backup = new URL(name, home).href;
      await assertOwnerOnly(home);
      if (!(await exists(backup)))
        await storage.create(home, bytes, { name, contentType: "application/octet-stream" });
      await assertOwnerOnly(backup);
      if (!sameBytes(bytes, await (await storage.read(backup)).bytes())) throw changedElsewhere();
      onWarning(`A file at the old page address has been kept privately at ${backup}.`);
    }
    await storage.delete(url, { ifMatch: validator(file.etag) });
  }
  /** A new default Read grant reaches every child, including files Publish didn't make. */
  async function assertOnlyOutput(site: StoredSite, pages: readonly PageData[], header?: string) {
    const root = publicUrl(site);
    const allowed = new Map<string, Set<string>>();
    const originals = new Map<string, string>();
    const home = new Set(["index.html", "feed.xml"]);
    if (header) {
      home.add(header);
      originals.set(new URL(header, root).href, site.look?.data.picture as string);
    }
    allowed.set(root, home);
    for (const page of pages) {
      const name = `${page.slug}/`;
      home.add(name);
      const directory = new URL(name, root).href;
      const pictures = picturesOf(page);
      allowed.set(directory, new Set(["index.html", ...pictures.keys()]));
      for (const [file, source] of pictures) originals.set(new URL(file, directory).href, source);
    }
    await mapBounded([...allowed], async ([directory, names]) => {
      for (const { url } of await members(directory, async () => [])) {
        const name = url.slice(directory.length);
        if (name === ".acl" || name === ".acr") continue;
        if (!url.startsWith(directory) || !names.has(name)) throw new RetainedFilesError(directory);
        const source = originals.get(url);
        if (source && !(await matchingCopy(source, url))) throw new RetainedFilesError(directory);
        if (
          (name === "index.html" || name === "feed.xml") &&
          !siteDocument(root, url, await (await storage.read(url)).text())
        )
          throw new RetainedFilesError(directory);
      }
    });
  }
  function unreadableWarning(invalid: readonly { url: string }[]) {
    const sources = invalid.map(({ url }) => url).join(", ");
    onWarning(
      `Publish couldn't read these page sources: ${sources}. It left existing public page folders in place. Fix or remove those sources, then update the site to remove stale pages.`,
    );
  }
  // A slug folder made owner-only by an earlier unpublish may still hold unrelated files, which
  // widening it would publish. Detect that read-only, so every refusal precedes any public write.
  // In a site that was closed, a folder that still has its page was closed with it.
  async function checkFolder(directory: string, closed: boolean) {
    const access = await currentGrants(directory);
    if (!access.grants.some((grant) => !grant.inherited)) return;
    const open = access.grants.some((grant) => grant.agent.type === "public");
    if (access.grants.some((grant) => !grant.inherited && grant.agent.type === "public")) return;
    // A public grant from above reaches an ACP folder whatever its own rules say, so there only
    // the page tells a live folder with sharing of its own from one left by an unpublish.
    if ((open || closed) && (await exists(new URL("index.html", directory).href))) return;
    // Some pods list the folder's own access document.
    const policies = new Set(access.grants.map((grant) => grant.source));
    for await (const entry of storage.listAll(directory))
      if (!policies.has(entry.url)) throw new RetainedFilesError(directory);
    return access;
  }
  async function assertNoRetainedFiles(slugs: readonly string[], site: StoredSite, closed = false) {
    for (const slug of slugs) {
      assertSlug(slug);
      const directory = new URL(`${slug}/`, publicUrl(site)).href;
      if (await exists(directory)) await checkFolder(directory, closed);
    }
  }
  /** The page whose unpublish stopped part of the way, unless it is the one given. */
  async function leavingPage(
    site: StoredSite,
    listing: PublishListing<StoredPage>,
    given?: StoredPage,
  ): Promise<StoredPage | undefined> {
    const front = await publicText(new URL("index.html", publicUrl(site)).href);
    const leaving = readLeaving(front ?? "");
    return listing.items.find(
      (page) =>
        page.data.status === "published" && idOf(page) === leaving && page.url !== given?.url,
    );
  }
  async function isClosed(site: StoredSite): Promise<boolean> {
    const root = publicUrl(site);
    if (!site.data.publicUrl || !(await exists(root))) return false;
    return !(await currentGrants(root)).grants.some(({ agent }) => agent.type === "public");
  }
  /** `reopen` lets readers back into a site that was closed. Otherwise one that is stays closed. */
  async function rebuild(
    site: StoredSite,
    { publishing, reopen = false }: { publishing?: StoredPage; reopen?: boolean } = {},
  ): Promise<StoredSite> {
    const listing = await listPages(site);
    const pages = listing.items.map((p) => p.data).filter((p) => p.status === "published");
    const incomplete = listing.invalid.length > 0;
    const root = publicUrl(site);
    // Finish an unpublish that stopped part of the way, unless that page is being published again.
    const left = await leavingPage(site, listing, publishing);
    if (left) {
      const finished = (await unpublish(site, left)).site;
      return reopen ? rebuild(finished, { publishing, reopen }) : finished;
    }
    const renderSite = forReaders(site);
    const header = site.look?.data.picture && headerName(site.url, site.look.data.picture);
    const copies = pages.map((page) => publicCopy(site, page));
    const work: { page: PageData; url: string; html: string }[] = [];
    for (let start = 0; start < pages.length; start += PARALLEL)
      await Promise.all(
        pages.slice(start, start + PARALLEL).map(async (page, offset) => {
          const url = new URL(`${page.slug}/index.html`, root).href;
          const html = renderPage(renderSite, copies[start + offset] as PageData, copies);
          const existing = await publicText(url);
          // Pages whose public HTML is kept as is are not rewritten, so they are not checked.
          if (existing !== undefined && (incomplete || existing === html)) {
            if (existing !== html && page.slug === publishing?.data.slug) throw occupiedSlug();
            return;
          }
          work.push({ page, url, html });
        }),
      );
    const closed = await isClosed(site);
    await assertNoRetainedFiles(
      work.map(({ page }) => page.slug),
      site,
      closed,
    );
    if (incomplete) {
      unreadableWarning(listing.invalid);
      if (!pages.length) return site;
    } else await cleanStaleOutput(site, pages);
    if (!pages.length) {
      await removeDocument(root, new URL("index.html", root).href);
      await removeDocument(root, new URL("feed.xml", root).href);
      if (await exists(root)) {
        await permissions(root, false);
        await removeHeaders(site);
      }
      return writeSite(site, { ...site.data, publicUrl: undefined });
    }
    const opening = reopen || !site.data.publicUrl;
    if (opening) {
      if (!incomplete) await removeHeaders(site, header);
      await assertOnlyOutput(site, pages, header);
    }
    await requireCurrent(site);
    const publicRoot = await container(storage.root, "public");
    const sites = await container(publicRoot, "sites");
    await container(sites, siteKey(site));
    if (header) await copyHeader(site, header);
    for (const { page, url, html } of work) {
      const directory = await container(root, page.slug);
      // Checked again here: files can appear between the pre-check and this write.
      const empty = await checkFolder(directory, closed);
      // Only the explicitly published page may reclaim a private, empty slug folder.
      // Never replace an existing page's own rules on a routine refresh.
      if (empty && publishing?.data.slug === page.slug && !closed)
        await permissions(directory, true, empty);
      await copyPictures(directory, page);
      await output(root, url, html, "text/html; charset=utf-8", incomplete);
    }
    if (closed && reopen)
      // A live page's folder may have been closed by a rule of its own.
      for (const { slug } of pages) {
        const directory = new URL(`${slug}/`, root).href;
        const access = await currentGrants(directory);
        if (access.grants.some((grant) => !grant.inherited))
          await permissions(directory, true, access);
      }
    // Every page, not only those rewritten: removing an old picture may have failed last time.
    if (!incomplete)
      await mapBounded(pages, (page) =>
        removePictures(site, new URL(`${page.slug}/`, root).href, picturesOf(page)),
      );
    if (!incomplete && !opening) await removeHeaders(site, header);
    // Last, because its fingerprint says that everything else is in place.
    await writeFeed(renderSite, copies);
    await writeFront(
      renderSite,
      copies,
      incomplete ? undefined : await publicationFingerprint(renderSite, pages),
    );
    // An open site's existing grant continues to apply. Replacing it here could undo a
    // decision in Permissions made while the files above were being written.
    if (opening) {
      await assertOnlyOutput(site, pages, header);
      await requireCurrent(site);
      await permissions(root, true);
    }
    // Even an identical PUT changes the version on some pods. A settings
    // dialog opened during this refresh still has the current site.
    if (site.data.publicUrl === root) {
      await requireCurrent(site);
      return site;
    }
    return writeSite(site, { ...site.data, publicUrl: root });
  }
  const writeFeed = (site: RenderSite, pages: readonly PageData[]) =>
    output(
      site.publicUrl,
      new URL("feed.xml", site.publicUrl).href,
      renderFeed(site, pages),
      "application/rss+xml; charset=utf-8",
    );
  const writeFront = (site: RenderSite, pages: readonly PageData[], mark?: string) =>
    output(
      site.publicUrl,
      new URL("index.html", site.publicUrl).href,
      renderIndex(site, pages, pages, mark),
      "text/html; charset=utf-8",
    );
  async function publicText(url: string): Promise<string | undefined> {
    try {
      return await (await storage.read(url, { revalidate: true })).text();
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
  }
  async function isCurrent(
    site: StoredSite,
    listing: PublishListing<StoredPage>,
  ): Promise<boolean> {
    const pages = listing.items.map((p) => p.data).filter((p) => p.status === "published");
    if (!site.data.publicUrl) return !pages.length;
    // A rebuild could only guess while a source is unreadable, so nothing starts one by itself.
    if (listing.invalid.length || site.look === null) return true;
    const root = publicUrl(site);
    const html = await publicText(new URL("index.html", root).href);
    return (
      html !== undefined &&
      readFingerprint(html) === (await publicationFingerprint(forReaders(site), pages))
    );
  }
  async function verifySources(site: StoredSite, publishing?: StoredPage) {
    siteKey(site);
    await requireLook(site);
    await mapBounded(
      [sourceRoot, new URL("./", site.url).href, site.url, new URL("pages/", site.url).href],
      assertOwnerOnly,
    );
    const listing = await listPages(site);
    const sources = new Set<string>();
    for (const page of listing.items) if (page.data.status === "published") sources.add(page.url);
    if (publishing) sources.add(publishing.url);
    await mapBounded([...sources], assertOwnerOnly);
    return listing;
  }
  /** After a site came out of the trash its files are gone, but its pages still say what was public. */
  async function isDown(site: StoredSite): Promise<boolean> {
    const root = publicUrl(site);
    for (const { kind, url } of await members(root, async () => [])) {
      if (kind === "container") {
        if (childKey(root, url) && (await exists(new URL("index.html", url).href))) return false;
      } else if ((url === `${root}index.html` || url === `${root}feed.xml`) && (await exists(url)))
        return false;
    }
    return true;
  }
  async function refreshPublic(site: StoredSite, reopen = false): Promise<StoredSite> {
    assertKept(site);
    if (!site.data.publicUrl && !reopen)
      throw new PublicationError("Confirm publication before creating public files.");
    await requireCurrent(site);
    await verifySources(site);
    return rebuild(site, { reopen });
  }
  async function publish(
    site: StoredSite,
    page: StoredPage,
    data: PageData,
    confirmed: boolean | "reopen",
  ) {
    pageScope(site, page);
    assertKept(site, page, { data });
    if (!site.data.publicUrl && !confirmed)
      throw new PublicationError("Confirm that anyone may read this site before publishing.");
    const reopen = confirmed === "reopen";
    if (!reopen && (await isClosed(site))) throw new SiteClosedError();
    await requireCurrent(site);
    const listing = await verifySources(site, page);
    const edits = await seenChanges(site, page);
    if (listing.invalid.length) {
      assertSlug(data.slug);
      if (await exists(new URL(`${data.slug}/index.html`, publicUrl(site)).href))
        throw occupiedSlug();
    }
    const next: PageData = {
      ...data,
      status: "published",
      published: data.published ?? page.data.published ?? new Date(),
    };
    // Refuse before the source is marked published or any public byte is written.
    await assertNoRetainedFiles([validatePage(next).slug], site, reopen);
    // Only this page was confirmed. Others marked as published in a site that isn't public were
    // left so by a delete, or a first publish, that stopped: they become drafts. Opening the whole
    // site again is a confirmation of them all.
    if (!site.data.publicUrl && !reopen)
      for (const other of listing.items)
        if (other.data.status === "published" && other.url !== page.url)
          await unpublish(site, other);
    // A caller can publish new words directly, without an intermediate draft.
    if (page.data.status === "published" && !page.changes)
      await remember(site, page, page.data, next);
    const saved = await writePage(site, page, next);
    try {
      // An unpublish of this page that stopped earlier is off now. Until the new words are stored
      // it still counts, or the old ones would be made public again.
      const front = new URL("index.html", publicUrl(site)).href;
      const html = await publicText(front);
      if (html !== undefined && readLeaving(html) === idOf(page))
        await output(
          publicUrl(site),
          front,
          html.replace(leavingMark(idOf(page)), ""),
          "text/html; charset=utf-8",
        );
      const rebuilt = await rebuild(site, { publishing: saved, reopen });
      // Finishing an interrupted update publishes the same words again, not the edits made since.
      if (page.changes && Number(data.modified) === Number(page.data.modified))
        return { page: { ...saved, changes: page.changes }, site: rebuilt };
      await forgetChanges(edits);
      return { page: saved, site: rebuilt };
    } catch (cause) {
      throw new PublicationError(
        "Your source was saved, but publishing did not finish. Reload and publish again to repair the public files.",
        { cause },
      );
    }
  }
  /** `deleted`: it goes to the trash, in the very write that says it is no longer published. */
  async function unpublish(
    site: StoredSite,
    page: StoredPage,
    deletion?: { deleted: Date; note: string },
  ): Promise<{ page: StoredPage; site: StoredSite }> {
    pageScope(site, page);
    assertKept(site, page);
    await requireCurrent(site);
    await requireCurrent(page);
    const listing = await listPages(site);
    if (listing.invalid.length)
      throw new PublicationError(
        "Some page sources couldn't be read, so Publish couldn't verify all public URLs for this page. Fix or remove the unreadable sources before unpublishing.",
      );
    const seen = await seenChanges(site, page);
    // Only edits that were part of the selected page belong to this deletion.
    const edits = page.changes ? seen : undefined;
    if (site.data.publicUrl) {
      // The remaining pages must not put back a header removed in another tab.
      await requireLook(site);
      // The front page can only say that one page is leaving, so an earlier one goes first.
      const left = await leavingPage(site, listing, page);
      if (left) return unpublish((await unpublish(site, left)).site, page, deletion);
    }
    const others = listing.items.filter((p) => p.url !== page.url).map((p) => p.data);
    // The newest writing carries on as the draft, under its new address if that is still free.
    const latest = page.changes?.data ?? page.data;
    const taken = others.some((p) => p.slug === latest.slug);
    const draft: PageData = {
      ...latest,
      position: page.data.position,
      slug: taken ? page.data.slug : latest.slug,
      status: "draft",
    };
    if (page.data.published) draft.published ??= page.data.published;
    if (deletion) draft.deleted = deletion.deleted;
    try {
      if (!site.data.publicUrl) {
        // Never public, or closed by a delete that stopped: its other pages must not come back.
        await takeDown(site);
        await removePageOutput(site, page.data.slug, page.data);
        const saved = await writePage(site, page, draft, deletion?.note);
        await forgetChanges(edits);
        return { page: saved, site };
      }
      // Remove public bytes before recording draft status; a failed delete never claims privacy.
      // The front page and the feed hold the page's words too, and lose them first. The front page
      // also says which page is leaving, so that whatever stops this, a later rebuild finishes it.
      const root = publicUrl(site);
      if (await exists(root)) {
        const live = others.filter((p) => p.status === "published");
        const front = forReaders(site);
        const copies = live.map((p) => publicCopy(site, p));
        await writeFront(front, copies, leavingMark(idOf(page)));
        await writeFeed(front, copies);
        await removePageOutput(site, page.data.slug, page.data);
        await cleanStaleOutput(site, live);
      }
      const saved = await writePage(site, page, draft, deletion?.note);
      await forgetChanges(edits);
      return { page: saved, site: await rebuild(site) };
    } catch (cause) {
      throw new PublicationError(
        "Unpublishing didn't finish, so some of this page may still be public. Try again.",
        { cause },
      );
    }
  }
  /** Every private picture that any site uses, or undefined when some source can't be read. */
  async function picturesInUse(
    removing: ReadonlyMap<string, string>,
  ): Promise<Set<string> | undefined> {
    const used = new Set<string>();
    const sites = await listSites();
    if (sites.invalid.length) return undefined;
    // What is in the trash comes back with its pictures.
    for (const site of [...sites.items, ...sites.trash]) {
      if (site.look === null) return undefined;
      if (site.look?.data.picture) used.add(site.look.data.picture);
      for (const folder of ["pages/", "changes/", "versions/"] as const) {
        const { items, invalid } = await readAll<PageData>(
          await documentsIn(site, folder),
          parsePage,
        );
        if (invalid.length) return undefined;
        // The old public pages and header may still need their originals
        // for a byte comparison until the front page confirms the update.
        if (
          folder === "pages/" &&
          site.data.publicUrl &&
          !(await isCurrent(site, { items, invalid }))
        )
          return undefined;
        for (const file of items) {
          if (removing.get(file.url) === file.etag) continue;
          for (const url of picturesOf(file.data).values()) used.add(url);
        }
      }
    }
    return used;
  }
  /** Delete the pictures nothing uses any more, or none when that can't be told: false. */
  async function removeUnused(
    pictures: readonly FileVersion[],
    removing = new Map<string, string>(),
  ): Promise<boolean> {
    if (!pictures.length) return true;
    const used = await picturesInUse(removing).catch(() => undefined);
    for (const { url, etag } of pictures)
      if (used && !used.has(url)) await storage.delete(url, { ifMatch: etag });
    return used !== undefined;
  }
  /** Nothing of a draft should be public, but before it goes is the last chance to find out. */
  async function assertDraftIsPrivate(site: StoredSite, page: StoredPage) {
    await activeSite(site);
    await requireCurrent(page);
    if (page.data.deleted) return;
    const { items, invalid } = await listPages(site);
    const { slug } = page.data;
    if (!invalid.length && !items.some((p) => p.url !== page.url && p.data.slug === slug))
      await removePageOutput(site, slug, page.data);
  }
  async function trashPage(site: StoredSite, page: StoredPage): Promise<TrashedPage> {
    pageScope(site, page);
    assertKept(site, page);
    const open = Boolean(site.data.publicUrl) && !(await isClosed(site));
    await assertOwnerOnly(page.url);
    // A restored draft may still have the changes file that Restore copied
    // into history. Only a fresh deletion can record that version.
    const changes = await seenChanges(site, page);
    if (changes) await assertOwnerOnly(changesUrl(site, page));
    const was = { page, open };
    const deleted = new Date();
    const note = await receipt(page.url, await pageFiles(site, page, changes));
    if (page.data.status === "published")
      return { ...(await unpublish(site, page, { deleted, note })), was };
    await assertDraftIsPrivate(site, page);
    return { site, page: await writePage(site, page, { ...page.data, deleted }, note), was };
  }
  async function restorePage(site: StoredSite, page: StoredPage): Promise<StoredPage> {
    pageScope(site, page);
    assertDeleted(page);
    await activeSite(site);
    await requireCurrent(page);
    await seenChanges(site, page);
    const { deleted: _deleted, ...data } = page.data;
    const taken = (await listPages(site)).items.flatMap((other) => [
      other.data.slug,
      ...(other.changes ? [other.changes.data.slug] : []),
    ]);
    return writePage(site, page, {
      ...data,
      slug: uniqueSlug(data.slug, taken),
      status: "draft",
    });
  }
  async function undoTrashPage(
    site: StoredSite,
    page: StoredPage,
    { page: before, open }: TrashedPage["was"],
  ) {
    pageScope(site, page);
    assertDeleted(page);
    if (page.url !== before.url) throw changedElsewhere();
    await requireCurrent(page);
    const { items, invalid } = await listPages(site);
    // Only its own words, in a site that can be put together again.
    if (
      before.data.status !== "published" ||
      invalid.length ||
      items.some((other) => other.data.slug === before.data.slug)
    )
      return { site, page: await restorePage(site, page) };
    assertKept(site);
    await requireCurrent(site);
    await verifySources(site);
    await assertOwnerOnly(page.url);
    await assertNoRetainedFiles([before.data.slug], site);
    // Its unpublished changes first: until they are stored, the page in the trash is their only copy.
    let changes: Stored<PageData> | undefined;
    if (before.changes) {
      const url = changesUrl(site, page);
      const left = await readChanges(url);
      // A retry may find the exact document it wrote before the connection was lost.
      if (
        left &&
        (await serializePage(url, left.data)) !== (await serializePage(url, before.changes.data))
      )
        throw changedElsewhere();
      changes = left ?? (await storeChanges(site, url, before.changes.data, undefined));
    }
    const saved = await writePage(site, page, before.data);
    // A site that its owner had closed stays closed.
    const back = open || site.data.publicUrl ? await rebuild(site, { publishing: saved }) : site;
    return { site: back, page: changes ? { ...saved, changes } : saved };
  }
  async function trashSite(given: StoredSite): Promise<TrashedSite> {
    let site = given;
    siteKey(site);
    assertKept(site);
    await requireCurrent(site);
    const open = Boolean(site.data.publicUrl) && !(await isClosed(site));
    let state = "so some of it may still be public";
    try {
      const note = await receipt(site.url, await siteFiles(site));
      // Its front page is the only thing that knows of an unpublish that stopped.
      const left = await leavingPage(site, await listPages(site));
      if (left) site = (await unpublish(site, left)).site;
      // From here on it doesn't count as public, so nothing is put back by itself.
      if (site.data.publicUrl) site = await writeSite(site, { ...site.data, publicUrl: undefined });
      if (await takeDown(site)) await removeFolder(publicUrl(site));
      // A private source may since have been shared separately in Permissions.
      await assertOwnerOnly(site.url);
      if (await exists(lookUrl(site.url))) await assertOwnerOnly(lookUrl(site.url));
      for (const folder of ["pages/", "changes/", "versions/"] as const)
        await mapBounded(await documentsIn(site, folder), assertOwnerOnly);
      const images = new URL("images/", site.url).href;
      for (const { url } of await members(images, async () => []))
        if (url.startsWith(images) && PICTURE_NAME.test(url.slice(images.length)))
          await assertOwnerOnly(url);
      state = "but nothing of it is public any more";
      return { site: await writeSite(site, { ...site.data, deleted: new Date() }, note), open };
    } catch (cause) {
      throw new PublicationError(
        `Deleting this site didn't finish, ${state}. Delete it again to finish.`,
        { cause },
      );
    }
  }
  async function restoreSite(site: StoredSite): Promise<StoredSite> {
    assertDeleted(site);
    return writeSite(site, { ...site.data, publicUrl: undefined, deleted: undefined });
  }
  async function undoTrashSite(site: StoredSite, open: boolean): Promise<StoredSite> {
    // Out of the trash first: what is in it is never public, wherever this stops.
    const back = await restoreSite(site);
    const { items } = await listPages(back);
    return open && items.some(({ data }) => data.status === "published")
      ? refreshPublic(back, true)
      : back;
  }
  async function expired<T extends StoredSite | StoredPage>(record: T) {
    const { url, data } = record;
    if ("slug" in data)
      pageScope({ url: new URL("../site.ttl", url).href } as StoredSite, record as StoredPage);
    else siteKey(record as StoredSite);
    if (!data.deleted) return { record, over: false };
    // GET and HEAD can expose different headers. Only a save date for this
    // exact version can start the month. Rewriting it would reset that date.
    const current = await storage.read(url, { accept: "text/turtle" });
    if (validator(current.etag) !== record.etag) throw changedElsewhere();
    const saved = current.lastModified ? current : await storage.head(url);
    if (validator(saved.etag) !== record.etag) throw changedElsewhere();
    if (!saved.lastModified) return { record, over: false };
    const response = await fetch(url, { method: "HEAD", redirect: "error", cache: "no-store" });
    const now = Date.parse(response.headers.get("date") ?? "");
    const since = new Date(Math.max(+data.deleted, +saved.lastModified));
    return { record, over: response.ok && now >= +erasedAfter(since) };
  }
  /**
   * Claim the exact version that was in Trash before deleting any of its children.
   * A different subject in the same document keeps the model readable on retry and
   * prevents an older client from restoring a partially deleted site or page.
   */
  async function claim<T extends StoredSite | StoredPage>(record: T, note: string): Promise<T> {
    if (!record.data.deleted || record.erasing) return record;
    const { url, data } = record;
    const subject = `${url}#deleting`;
    const body =
      note +
      ("slug" in data ? await serializePage(subject, data) : await serializeSite(subject, data));
    const saved = await storage.write(url, body, {
      ifMatch: record.etag,
      contentType: "text/turtle",
    });
    return { ...record, erasing: true, etag: await writtenVersion(url, body, saved) };
  }
  async function recordedFiles(record: StoredSite | StoredPage) {
    const current = await storage.read(record.url, { accept: "text/turtle" });
    if (validator(current.etag) !== record.etag) throw changedElsewhere();
    return /^# publish-files-v1 [a-f0-9 ]*\n/.exec(await current.text())?.[0] ?? "";
  }
  /** Match only independently discovered, in-scope files. Never adopt a new version on retry. */
  async function recorded(parent: string, note: string, files: FileVersion[]) {
    const known = new Set(note.trimEnd().split(" "));
    const verified = await mapBounded(files, async (file) => {
      if (known.has(await stamp(parent, file))) return file;
      onWarning(
        `Publish kept ${file.url} because it changed or wasn't recorded when you deleted this item.`,
      );
      return undefined;
    });
    return verified.filter((file) => file !== undefined);
  }
  async function fileVersions(urls: string[]) {
    const files = await mapBounded(urls, async (url) => {
      try {
        const { etag, contentType } = await storage.head(url);
        if (!strongVersion(etag) || (!url.endsWith("/") && !pictureTypeMatches(url, contentType))) {
          onWarning(`Publish kept ${url} because it couldn't confirm the file type or version.`);
          return;
        }
        return { url, etag };
      } catch (error) {
        if (!missing(error)) throw error;
      }
    });
    return files.filter((file) => file !== undefined);
  }
  async function pageFiles(site: StoredSite, page: StoredPage, changes = page.changes) {
    const versions = await readAll<PageData>(await versionUrls(site, page), parsePage);
    if (versions.invalid.length)
      onWarning("Some earlier versions could not be read. They were kept in your storage.");
    const sources = [...versions.items];
    if (changes) sources.push({ ...changes, url: changesUrl(site, page) });
    const own = new URL("images/", site.url).href;
    const pictures = new Set(
      [page, ...sources]
        .flatMap(({ data }) => [...picturesOf(data).values()])
        .filter((url) => url.startsWith(own)),
    );
    return [...sources, ...(await fileVersions([...pictures]))];
  }
  async function siteFiles(site: StoredSite) {
    const home = new URL("./", site.url).href;
    const sources: FileVersion[] = [];
    const folders = [home];
    for (const folder of ["versions/", "changes/", "pages/"] as const) {
      const { items, invalid } = await readAll<PageData>(
        await documentsIn(site, folder),
        parsePage,
      );
      if (invalid.length)
        onWarning("Some files could not be identified as pages and were left in your storage.");
      sources.push(...items);
      folders.push(home + folder);
    }
    const look = await readLook(site.url);
    if (look) sources.push(look);
    const images = `${home}images/`;
    const pictures = (await members(images, async () => []))
      .filter(
        ({ kind, url }) =>
          kind === "resource" &&
          url.startsWith(images) &&
          PICTURE_NAME.test(url.slice(images.length)),
      )
      .map(({ url }) => url);
    return [...sources, ...(await fileVersions([...pictures, images, ...folders]))];
  }
  async function deletePage(site: StoredSite, page: StoredPage): Promise<StoredSite> {
    pageScope(site, page);
    let current = { site, page };
    const files = await pageFiles(site, page);
    const note = page.data.deleted ? await recordedFiles(page) : await receipt(page.url, files);
    if (page.data.status === "published") current = await unpublish(site, page);
    else await assertDraftIsPrivate(site, page);
    let left = await readChanges(changesUrl(site, page));
    // The original edits may still be here after a lost reply. A new edit must stay.
    const eligible = await recorded(page.url, note, left ? [...files, left] : files);
    if (left && !eligible.includes(left)) {
      // Before the claim, Restore can still recover the edit. After it,
      // finish the recorded deletion and leave the reported file in place.
      if (!page.erasing) throw changedElsewhere();
      left = undefined;
    }
    const removing = await claim(current.page, note);
    const images = new URL("images/", site.url).href;
    const pictures = eligible.filter(({ url }) => url.startsWith(images));
    const history = new URL("versions/", site.url).href;
    const versions = eligible.filter(({ url }) => url.startsWith(history));
    // The reserved document stays until the end, so a retry can still find
    // every picture. A direct delete of an active page must win its ETag first.
    if (!removing.erasing) await storage.delete(page.url, { ifMatch: removing.etag });
    await removeChanges(left);
    const excluding = new Map([removing, ...versions].map(({ url, etag }) => [url, etag]));
    if (!(await removeUnused(pictures, excluding)))
      onWarning(
        "The page's pictures were kept because Publish couldn't check where else they are used.",
      );
    for (const version of versions) await storage.delete(version.url, { ifMatch: version.etag });
    if (removing.erasing) await storage.delete(page.url, { ifMatch: removing.etag });
    return current.site;
  }
  /** A folder that still holds something else is left: only what Publish made is deleted. */
  async function removeFolder(url: string) {
    try {
      await removeDirectory(url);
    } catch (error) {
      if (!(error instanceof StorageError && error.code === "conflict")) throw error;
    }
  }
  /** Remove everything Publish made public for a site. Answers whether there was a folder. */
  async function takeDown(site: StoredSite): Promise<boolean> {
    const root = publicUrl(site);
    if (!(await exists(root))) return false;
    // Stop inherited access first, then remove the copies (a page may have its own rule).
    await permissions(root, false);
    const { items } = await listPages(site);
    const published = items.filter(({ data }) => data.status === "published");
    for (const { data } of published) await removePageOutput(site, data.slug, data);
    await cleanStaleOutput(site, []);
    await removeDocument(root, new URL("index.html", root).href);
    await removeDocument(root, new URL("feed.xml", root).href);
    await removeHeaders(site);
    await assertOwnerOnly(root);
    return true;
  }
  async function deleteSite(site: StoredSite): Promise<void> {
    siteKey(site);
    await requireCurrent(site);
    let state = "so some of it may still be public";
    try {
      // Direct deletion also records its scope before anything goes. A retry of
      // that operation on a closed site must use the same receipt.
      let note = await recordedFiles(site);
      const files = await siteFiles(site);
      let closed = site;
      if (!site.data.deleted && !note) {
        note = await receipt(site.url, files);
        closed = await writeSite(site, { ...site.data, publicUrl: undefined }, note);
      }
      // Trash already released these addresses. Another site may be using them by now.
      if (!site.data.deleted && (await takeDown(site))) await removeFolder(publicUrl(site));
      state = "but nothing of it is public any more";
      await deleteSources(await claim(closed, note), await recorded(site.url, note, files));
    } catch (cause) {
      throw new PublicationError(
        `Deleting this site didn't finish, ${state}. Delete it again to finish.`,
        { cause },
      );
    }
  }
  async function deleteSources(site: StoredSite, files: FileVersion[]): Promise<void> {
    const images = new URL("images/", site.url).href;
    const pictures: FileVersion[] = [];
    for (const file of files) {
      if (file.url.endsWith("/")) continue;
      if (file.url.startsWith(images)) pictures.push(file);
      else await storage.delete(file.url, { ifMatch: file.etag });
    }
    if (!(await removeUnused(pictures)))
      onWarning(
        "The site's pictures were kept privately in your storage, because Publish couldn't check whether another site uses them.",
      );
    await storage.delete(site.url, { ifMatch: site.etag });
    // A folder's version may change when we delete a child. Leave it rather
    // than acquire a fresh version that could belong to an unrelated folder.
    for (const folder of files.filter(({ url }) => url.endsWith("/"))) {
      try {
        await storage.delete(folder.url, { ifMatch: folder.etag });
      } catch (error) {
        if (
          !(
            error instanceof StorageError &&
            ["conflict", "precondition-failed"].includes(error.code)
          )
        )
          throw error;
      }
    }
    try {
      await index?.unregister(SITE_CLASS, { instance: site.url });
    } catch {
      // A leftover registration points at nothing, and every listing skips it.
    }
  }
  async function addPicture(site: StoredSite, picture: Blob): Promise<string> {
    await activeSite(site);
    const extension = PICTURE_TYPES[picture.type];
    if (!extension) throw new TypeError("Use a PNG, JPEG, GIF or WebP picture.");
    const folder = await container(new URL("./", site.url).href, "images", true);
    await assertOwnerOnly(folder);
    const name = `${crypto.randomUUID()}.${extension}`;
    const made = await storage.create(folder, picture, { name, contentType: picture.type });
    if (made.url !== new URL(name, folder).href)
      throw new PublicationError("The pod returned a different picture path.");
    return made.url;
  }
  return {
    listSites,
    listPages,
    latestSite,
    latestPage,
    listVersions,
    createSite,
    saveSite,
    saveLook,
    createPage,
    savePage,
    publish,
    unpublish,
    saveChanges,
    discardChanges,
    trashPage,
    restorePage,
    undoTrashPage,
    trashSite,
    restoreSite,
    undoTrashSite,
    expired,
    deletePage,
    deleteSite,
    addPicture,
    isCurrent,
    isClosed,
    isDown,
    refreshPublic,
    publicUrl,
  };
}
export async function openPublishRepository(
  fetch: typeof globalThis.fetch,
  root: string,
  owner: string,
  options?: { protocol?: "solid"; onWarning?: (message: string) => void; keepVersions?: boolean },
): Promise<PublishRepository> {
  if (options?.protocol === "solid") {
    const storage = createSolidBackend({ fetch, root });
    let model: "wac" | "acp" = "wac";
    // Only shows that the pod's access rules can be read, and which model they are in.
    const readable = () => readGrants(root, { fetch, root, model });
    try {
      // Read the root as a resource, not a folder:
      // a pod root usually grants the public its own listing but not its contents (the Community
      // Solid Server default), which a folder role cannot describe.
      await readable().catch((error: unknown) => {
        if (!isRoleError(error) || error.code !== "unsupported") throw error;
        model = "acp";
        return readable();
      });
    } catch (cause) {
      if (isRoleError(cause) && cause.code === "unsupported")
        throw new UnsupportedPublishAccessError();
      throw new PublicationError(
        `Couldn't read permissions for ${root}. Check your connection and pod access rules.`,
        { cause },
      );
    }
    const features = {
      ...storage.features,
      accessControl: {
        state: "available" as const,
        evidence: "pod-access:readGrants",
        detail: { model },
      },
    };
    return publishRepository({ ...storage, features }, fetch, owner, options.onWarning, options);
  }
  const { storage } = await createPodClient({ fetch, storage: root });
  return publishRepository(storage, fetch, owner, options?.onWarning, options);
}
