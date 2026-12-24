// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnly } from "@jeswr/pod-access";
import { isRoleError, type RoleGrant, readGrants, setGrants } from "@jeswr/pod-access/roles";
import { createTypeIndex, type TypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  type Entry,
  type StorageClient,
  StorageError,
  type WriteResult,
} from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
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
import { type RenderSite, renderFeed, renderIndex, renderPage } from "./render.js";
import { assertSlug } from "./slugs.js";

export interface Stored<T> {
  url: string;
  etag: string;
  data: T;
}
export type StoredSite = Stored<SiteData>;
export type StoredPage = Stored<PageData>;
export interface PublishListing<T> {
  items: T[];
  invalid: { url: string }[];
}
export interface PublishRepository {
  listSites(): Promise<PublishListing<StoredSite>>;
  listPages(site: StoredSite): Promise<PublishListing<StoredPage>>;
  createSite(key: string, data: SiteData): Promise<StoredSite>;
  saveSite(site: StoredSite, data: SiteData): Promise<StoredSite>;
  createPage(site: StoredSite, id: string, data: PageData): Promise<StoredPage>;
  savePage(site: StoredSite, page: StoredPage, data: PageData): Promise<StoredPage>;
  publish(
    site: StoredSite,
    page: StoredPage,
    data: PageData,
    confirmed: boolean,
  ): Promise<{ site: StoredSite; page: StoredPage }>;
  unpublish(site: StoredSite, page: StoredPage): Promise<{ site: StoredSite; page: StoredPage }>;
  refreshPublic(site: StoredSite): Promise<StoredSite>;
  publicUrl(site: StoredSite): string;
}
export class PublicationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PublicationError";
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
class InvalidDocumentError extends PublicationError {}
function occupiedSlug() {
  return new PublicationError(
    "This public URL already has a page and some sources couldn't be read. Fix or remove the unreadable sources, then retry.",
  );
}
function missing(error: unknown): boolean {
  return error instanceof StorageError && error.code === "not-found";
}
function validator(etag: string | null): string {
  if (!etag || !/^"[^"\r\n]*"$/.test(etag))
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
  storage: StorageClient,
  fetch: typeof globalThis.fetch,
  owner: string,
  onWarning: (message: string) => void = console.warn,
): PublishRepository {
  if (storage.protocol !== "solid")
    throw new PublicationError("Publish needs a Solid pod with stable public file paths.");
  const access = storage.features.accessControl;
  const model = access.state === "available" ? access.detail.model : "wac";
  // On ACP the roles use the Community Solid Server dialect; rules in another one refuse.
  if (model !== "wac" && model !== "acp") throw new UnsupportedPublishAccessError();
  const sourceRoot = new URL("publish/", storage.root).href;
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
  async function permissions(url: string, publicRead: boolean) {
    const options = grantOptions(url);
    const expected = await currentGrants(url);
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
    const result = await checkOwnerOnly({ storage, url, ownerWebId: owner });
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
  async function container(parent: string, name: string, privateSource = false): Promise<string> {
    const url = new URL(`${name}/`, parent).href;
    try {
      await storage.head(url);
      return url;
    } catch (error) {
      if (!missing(error)) throw error;
    }
    try {
      const made = await storage.create(parent, null, { name, kind: "container" });
      if (made.url !== url) throw new PublicationError("The pod returned a different file path.");
      if (privateSource) await permissions(url, false);
    } catch (error) {
      if (!(error instanceof StorageError && error.code === "conflict")) throw error;
      await storage.head(url);
    }
    return url;
  }
  function siteKey(site: StoredSite): string {
    const key = site.url.slice(sourceRoot.length).split("/")[0] as string;
    assertSlug(key);
    if (site.url !== new URL(`${key}/site.ttl`, sourceRoot).href)
      throw new TypeError("Site is outside Publish storage.");
    return key;
  }
  function pageScope(site: StoredSite, page: StoredPage): void {
    siteKey(site);
    const root = new URL("pages/", site.url).href;
    const id = page.url.slice(root.length, -4);
    if (!/^[a-z0-9-]+$/.test(id) || page.url !== `${root}${id}.ttl`)
      throw new TypeError("Page is outside its site.");
  }
  function publicUrl(site: StoredSite): string {
    return new URL(`public/sites/${siteKey(site)}/`, storage.root).href;
  }
  async function requireCurrent(record: StoredSite | StoredPage) {
    const current = await storage.head(record.url);
    if (validator(current.etag) !== record.etag)
      throw new PublicationError(
        "This item changed elsewhere. Reload before publishing or unpublishing.",
      );
  }
  async function initialise() {
    await container(storage.root, "publish", true);
  }
  async function read<T>(
    url: string,
    parse: typeof parseSite | typeof parsePage,
  ): Promise<Stored<T>> {
    const result = await storage.readRdf(url);
    const data = parse(url, result.dataset);
    if (!data)
      throw new InvalidDocumentError(
        "A Publish document is invalid. Your pod data has been left in place.",
      );
    try {
      return { url, etag: validator(result.etag), data: data as T };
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
  async function listSites(): Promise<PublishListing<StoredSite>> {
    // Both only discover sites, so they are read together; a folder failure is reported first.
    const [folder, discovered] = await Promise.allSettled([
      sourceMembers(),
      index?.find(SITE_CLASS),
    ]);
    if (folder.status === "rejected") throw folder.reason;
    const urls = new Set<string>();
    for (const entry of folder.value) {
      if (entry.kind !== "container") continue;
      const key = entry.url.slice(sourceRoot.length, -1);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key) || key.length > 80) continue;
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
    const { items, invalid } = await readAll<SiteData>([...urls], parseSite);
    return { items: items.sort((a, b) => a.data.name.localeCompare(b.data.name)), invalid };
  }
  async function listPages(site: StoredSite): Promise<PublishListing<StoredPage>> {
    siteKey(site);
    const urls: string[] = [];
    for (const entry of await members(new URL("pages/", site.url).href, async () => [])) {
      if (entry.kind !== "resource" || !/\/[-a-z0-9]+\.ttl$/.test(entry.url)) continue;
      pageScope(site, { url: entry.url } as StoredPage);
      urls.push(entry.url);
    }
    const { items, invalid } = await readAll<PageData>(urls, parsePage);
    return {
      items: items.sort(
        (a, b) => a.data.position - b.data.position || a.data.slug.localeCompare(b.data.slug),
      ),
      invalid,
    };
  }
  async function createSite(key: string, data: SiteData): Promise<StoredSite> {
    assertSlug(key);
    validateSite(data);
    await initialise();
    const root = await container(sourceRoot, key, true);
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
  async function writeSite(site: StoredSite, data: SiteData): Promise<StoredSite> {
    siteKey(site);
    const valid = validateSite(data);
    const body = await serializeSite(site.url, valid);
    const saved = await storage.write(site.url, body, {
      ifMatch: site.etag,
      contentType: "text/turtle",
    });
    return { url: site.url, etag: await writtenVersion(site.url, body, saved), data: valid };
  }
  function saveSite(site: StoredSite, data: SiteData): Promise<StoredSite> {
    return writeSite(site, { ...data, publicUrl: site.data.publicUrl });
  }
  async function checkSlug(site: StoredSite, data: PageData, except?: string) {
    const { items: all } = await listPages(site);
    if (all.some((p) => p.url !== except && p.data.slug === data.slug))
      throw new TypeError("Another page already uses this URL. Choose a different slug.");
  }
  async function createPage(site: StoredSite, id: string, data: PageData): Promise<StoredPage> {
    assertSlug(id);
    validatePage(data);
    // A new page is always a private draft; only `publish` makes a page public.
    if (data.status === "published")
      throw new PublicationError(
        "A new page starts as a private draft. Create it, then use publish. Nothing was saved.",
      );
    await checkSlug(site, data);
    const root = await container(new URL("./", site.url).href, "pages", true);
    const url = new URL(`${id}.ttl`, root).href;
    const valid = validatePage(data);
    const made = await privateCreate(root, `${id}.ttl`, await serializePage(url, valid));
    return { ...made, data: valid };
  }
  // Saving a draft source must never change what is public. Once a page is published (or would
  // become so), its source only changes through `publish`, which rebuilds the public copy in the
  // same explicit step. Re-ordering is the one exception: it changes no page content.
  async function assertDraftSave(page: StoredPage, data: PageData) {
    // Judge the stored page, never the caller's copy of it; a stale write still fails `If-Match`.
    const current = await read<PageData>(page.url, parsePage);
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
    await assertDraftSave(page, validatePage(data));
    return writePage(site, page, data);
  }
  async function writePage(
    site: StoredSite,
    page: StoredPage,
    data: PageData,
  ): Promise<StoredPage> {
    const valid = validatePage(data);
    await checkSlug(site, valid, page.url);
    const body = await serializePage(page.url, valid);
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
  async function output(url: string, body: string, type: string, createOnly = false) {
    if (!createOnly) {
      try {
        const current = await storage.head(url);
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
  async function remove(url: string) {
    try {
      const current = await storage.head(url);
      await storage.delete(url, { ifMatch: validator(current.etag) });
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  async function removePageOutput(site: StoredSite, slug: string) {
    assertSlug(slug);
    const directory = new URL(`${slug}/`, publicUrl(site)).href;
    await remove(new URL("index.html", directory).href);
    try {
      await remove(directory);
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
      const slug = entry.url.slice(root.length, -1);
      // Never follow a listing outside this exact site's validated direct slug folders.
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
        slug.length > 80 ||
        entry.url !== new URL(`${slug}/`, root).href
      )
        continue;
      if (!live.has(slug)) await removePageOutput(site, slug);
    }
  }
  function unreadableWarning(invalid: readonly { url: string }[]) {
    const sources = invalid.map(({ url }) => url).join(", ");
    onWarning(
      `Publish couldn't read these page sources: ${sources}. It left existing public page folders in place. Fix or remove those sources, then update the site to remove stale pages.`,
    );
  }
  // A slug folder made owner-only by an earlier unpublish may still hold unrelated files, which
  // widening it would publish. Detect that read-only, so every refusal precedes any public write.
  async function hasRetainedFiles(directory: string): Promise<boolean> {
    if (!(await exists(directory))) return false;
    const access = await currentGrants(directory);
    if (!access.grants.some((grant) => !grant.inherited)) return false;
    const open = access.grants.filter((grant) => grant.agent.type === "public");
    if (open.some((grant) => !grant.inherited)) return false;
    // A public grant from above reaches an ACP folder whatever its own rules say, so there only
    // the page tells a live folder with sharing of its own from one left by an unpublish.
    if (open.length && (await exists(new URL("index.html", directory).href))) return false;
    // Some pods list the folder's own access document.
    const policies = new Set(access.grants.map((grant) => grant.source));
    for await (const entry of storage.listAll(directory)) if (!policies.has(entry.url)) return true;
    return false;
  }
  async function assertNoRetainedFiles(slugs: readonly string[], site: StoredSite) {
    for (const slug of slugs) {
      assertSlug(slug);
      const directory = new URL(`${slug}/`, publicUrl(site)).href;
      if (await hasRetainedFiles(directory)) throw new RetainedFilesError(directory);
    }
  }
  async function rebuild(site: StoredSite, publishingSlug?: string): Promise<StoredSite> {
    const listing = await listPages(site);
    const pages = listing.items.map((p) => p.data).filter((p) => p.status === "published");
    const incomplete = listing.invalid.length > 0;
    if (pages.length) {
      const writable: string[] = [];
      for (const page of pages) {
        const url = new URL(`${page.slug}/index.html`, publicUrl(site)).href;
        // Pages whose public HTML is kept as is are not rewritten, so they are not checked.
        if (!(incomplete && (await exists(url)))) writable.push(page.slug);
      }
      await assertNoRetainedFiles(writable, site);
    }
    if (incomplete) {
      unreadableWarning(listing.invalid);
      if (!pages.length) return site;
    } else await cleanStaleOutput(site, pages);
    const root = publicUrl(site);
    if (!pages.length) {
      await remove(new URL("index.html", root).href);
      await remove(new URL("feed.xml", root).href);
      try {
        await storage.head(root);
        await permissions(root, false);
      } catch (error) {
        if (!missing(error)) throw error;
      }
      return writeSite(site, { ...site.data, publicUrl: undefined });
    }
    const publicRoot = await container(storage.root, "public");
    const sites = await container(publicRoot, "sites");
    await container(sites, siteKey(site));
    const renderSite: RenderSite = { ...site.data, publicUrl: root };
    for (const page of pages) {
      const url = new URL(`${page.slug}/index.html`, root).href;
      // A readable source alone cannot establish ownership of existing public HTML.
      if (incomplete && (await exists(url))) {
        if (page.slug === publishingSlug) throw occupiedSlug();
        continue;
      }
      const directory = await container(root, page.slug);
      // Checked again here: files can appear between the pre-check and this write.
      if (await hasRetainedFiles(directory)) throw new RetainedFilesError(directory);
      const access = await currentGrants(directory);
      if (access.grants.some((grant) => !grant.inherited)) await permissions(directory, true);
      await output(
        url,
        renderPage(renderSite, page, pages),
        "text/html; charset=utf-8",
        incomplete,
      );
    }
    await output(
      new URL("index.html", root).href,
      renderIndex(renderSite, pages, pages),
      "text/html; charset=utf-8",
    );
    await output(
      new URL("feed.xml", root).href,
      renderFeed(renderSite, pages),
      "application/rss+xml; charset=utf-8",
    );
    await permissions(root, true);
    return writeSite(site, { ...site.data, publicUrl: root });
  }
  async function verifySources(site: StoredSite) {
    await assertOwnerOnly(sourceRoot);
    await assertOwnerOnly(new URL("./", site.url).href);
    await assertOwnerOnly(site.url);
    const listing = await listPages(site);
    await assertOwnerOnly(new URL("pages/", site.url).href);
    for (const page of listing.items)
      if (page.data.status === "published") await assertOwnerOnly(page.url);
    return listing;
  }
  async function refreshPublic(site: StoredSite): Promise<StoredSite> {
    if (!site.data.publicUrl)
      throw new PublicationError("Confirm publication before creating public files.");
    await requireCurrent(site);
    await verifySources(site);
    return rebuild(site);
  }
  async function publish(site: StoredSite, page: StoredPage, data: PageData, confirmed: boolean) {
    pageScope(site, page);
    if (!site.data.publicUrl && !confirmed)
      throw new PublicationError("Confirm that anyone may read this site before publishing.");
    await requireCurrent(site);
    const listing = await verifySources(site);
    await assertOwnerOnly(page.url);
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
    await assertNoRetainedFiles([validatePage(next).slug], site);
    const saved = await writePage(site, page, next);
    try {
      return { page: saved, site: await rebuild(site, saved.data.slug) };
    } catch (cause) {
      throw new PublicationError(
        "Your source was saved, but publishing did not finish. Reload and publish again to repair the public files.",
        { cause },
      );
    }
  }
  async function unpublish(site: StoredSite, page: StoredPage) {
    pageScope(site, page);
    await requireCurrent(site);
    await requireCurrent(page);
    // Remove public bytes before recording draft status; a failed delete never claims privacy.
    const listing = await listPages(site);
    if (listing.invalid.length)
      throw new PublicationError(
        "Some page sources couldn't be read, so Publish couldn't verify all public URLs for this page. Fix or remove the unreadable sources before unpublishing.",
      );
    await cleanStaleOutput(
      site,
      listing.items.filter((p) => p.url !== page.url).map((p) => p.data),
    );
    const saved = await writePage(site, page, { ...page.data, status: "draft" });
    return { page: saved, site: await rebuild(site) };
  }
  return {
    listSites,
    listPages,
    createSite,
    saveSite,
    createPage,
    savePage,
    publish,
    unpublish,
    refreshPublic,
    publicUrl,
  };
}
export async function openPublishRepository(
  fetch: typeof globalThis.fetch,
  root: string,
  owner: string,
  options?: { protocol?: "solid"; onWarning?: (message: string) => void },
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
    return publishRepository({ ...storage, features }, fetch, owner, options.onWarning);
  }
  const { storage } = await createPodClient({ fetch, storage: root });
  return publishRepository(storage, fetch, owner, options?.onWarning);
}
