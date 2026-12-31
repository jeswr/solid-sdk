// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
import {
  type PageData,
  PublicationError,
  type PublishRepository,
  SiteClosedError,
  type SiteData,
  type StoredPage,
  type StoredSite,
} from "@jeswr/solid-publish";
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import {
  CHANGED_ELSEWHERE,
  createPublishWorkspace,
  STALE_ACCOUNT_FAILURE,
} from "../src/apps/publish/state/workspace";

const root = "https://pod.example/";
const at = new Date("2026-11-10T10:00:00Z");
const siteData: SiteData = {
  name: "Notes",
  description: "A sample",
  author: "Robin Fiction",
  theme: "paper",
  inLanguage: "en-GB",
  created: at,
  modified: at,
};
const pageData: PageData = {
  title: "Title",
  slug: "title",
  body: "",
  summary: "",
  kind: "page",
  status: "draft",
  position: 0,
  modified: at,
};
function fixture() {
  let revision = 0;
  const site: StoredSite = {
    url: `${root}publish/notes/site.ttl`,
    etag: '"site-0"',
    data: siteData,
  };
  const first: StoredPage = {
    url: `${root}publish/notes/pages/first.ttl`,
    etag: '"page-0"',
    data: pageData,
  };
  const second: StoredPage = {
    ...first,
    url: `${root}publish/notes/pages/second.ttl`,
    data: { ...pageData, title: "Second", slug: "second", position: 1 },
  };
  const sites = [site];
  const pages = [first, second];
  const repo: PublishRepository = {
    listSites: vi.fn(async () => ({ items: sites, invalid: [], trash: [] })),
    listPages: vi.fn(async () => ({ items: pages, invalid: [], trash: [] })),
    latestSite: vi.fn(async (site) => site),
    latestPage: vi.fn(async (_site, page) => page),
    listVersions: vi.fn(async () => ({ items: [], invalid: [] })),
    createSite: vi.fn(async (key, data) => ({
      url: `${root}publish/${key}/site.ttl`,
      data,
      etag: `"site-${++revision}"`,
    })),
    createPage: vi.fn(async (site, id, data) => ({
      url: new URL(`pages/${id}.ttl`, site.url).href,
      data,
      etag: `"page-${++revision}"`,
    })),
    saveLook: vi.fn(async (site, data) => ({
      ...site,
      look: { url: new URL("look.ttl", site.url).href, data, etag: `"look-${++revision}"` },
    })),
    saveSite: vi.fn(async (site, data) => ({
      ...site,
      data: { ...data, ...(site.data.publicUrl ? { publicUrl: site.data.publicUrl } : {}) },
      etag: `"site-${++revision}"`,
    })),
    savePage: vi.fn(async (_site, page, data) => ({ ...page, data, etag: `"page-${++revision}"` })),
    publish: vi.fn(async (site, page, data) => ({
      site: { ...site, data: { ...site.data, publicUrl: `${root}public/sites/notes/` } },
      page: {
        ...page,
        data: { ...data, status: "published", published: at },
        etag: `"page-${++revision}"`,
      },
    })),
    unpublish: vi.fn(async (site, page) => ({
      site,
      page: { ...page, data: { ...page.data, status: "draft" }, etag: `"page-${++revision}"` },
    })),
    saveChanges: vi.fn(async (_site, page, data) => ({
      ...page,
      changes: { url: `${page.url}#changes`, etag: `"changes-${++revision}"`, data },
    })),
    discardChanges: vi.fn(async (_site, { changes: _changes, ...page }) => page),
    trashPage: vi.fn(async (site, page) => ({
      site: { ...site, etag: `"site-${++revision}"` },
      page: {
        ...page,
        data: { ...page.data, status: "draft", deleted: new Date() },
        etag: `"page-${++revision}"`,
      },
      was: { page, open: true },
    })),
    undoTrashPage: vi.fn(async (site, _page, { page }) => ({ site, page })),
    restorePage: vi.fn(async (_site, { data: { deleted: _deleted, ...data }, ...page }) => ({
      ...page,
      data,
    })),
    trashSite: vi.fn(async (site) => ({
      site: { ...site, data: { ...site.data, publicUrl: undefined, deleted: new Date() } },
      open: true,
    })),
    undoTrashSite: vi.fn(async () => site),
    restoreSite: vi.fn(async ({ data: { deleted: _deleted, ...data }, ...site }) => ({
      ...site,
      data,
    })),
    expired: vi.fn(async (record) => ({
      record: { ...record, etag: `"checked-${++revision}"` },
      over: true,
    })),
    isDown: vi.fn(async () => false),
    deletePage: vi.fn(async (site) => ({ ...site, etag: `"site-${++revision}"` })),
    deleteSite: vi.fn(async () => {}),
    addPicture: vi.fn(async (site) => new URL("images/one.png", site.url).href),
    isCurrent: vi.fn(async () => true),
    isClosed: vi.fn(async () => false),
    refreshPublic: vi.fn(async (site) => ({ ...site, etag: `"site-${++revision}"` })),
    publicUrl: () => `${root}public/sites/notes/`,
  };
  const failure = vi.fn();
  const workspace = createPublishWorkspace(repo, root, failure);
  return { repo, workspace, site, first, second, failure, sites, pages };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}
describe("Publish optimistic workspace", () => {
  it("opens the fresh address returned for a new site and writes its pages there", async () => {
    const { repo, workspace, site } = fixture();
    await workspace.load();
    const url = new URL("../new-2/site.ttl", site.url).href;
    vi.mocked(repo.createSite).mockResolvedValueOnce({ url, etag: '"created"', data: siteData });
    const made = workspace.createSite("new", siteData);
    expect(await made.saved).toBe(true);
    expect(made.url).toBe(url);
    expect(await workspace.createPage(made.url, "first", pageData).saved).toBe(true);
    expect(repo.createPage).toHaveBeenCalledWith(
      expect.objectContaining({ url }),
      "first",
      pageData,
    );
  });
  it("loads sites and pages, creates them optimistically, and keeps returned validators", async () => {
    const { repo, workspace, site } = fixture();
    const listener = vi.fn();
    const off = workspace.subscribe(listener);
    expect(workspace.getSnapshot().status).toBe("loading");
    await workspace.load();
    expect(workspace.getSnapshot().sites).toHaveLength(1);
    const created = workspace.createSite("new", { ...siteData, name: "New" });
    expect(workspace.getSnapshot().sites).toHaveLength(2);
    expect(workspace.getSnapshot().pending).toBe(1);
    await created.saved;
    const page = workspace.createPage(created.url, "new-page", pageData);
    expect(workspace.getSnapshot().pages[created.url]?.[0]?.url).toBe(page.url);
    await page.saved;
    expect(workspace.getSnapshot().pages[created.url]?.[0]?.etag).toMatch(/^"page/);
    expect(repo.createPage).toHaveBeenCalled();
    expect(listener).toHaveBeenCalled();
    off();
    const count = listener.mock.calls.length;
    await workspace.settings(site.url, { ...siteData, name: "Renamed" });
    expect(listener).toHaveBeenCalledTimes(count);
    expect(workspace.getSnapshot().sites.find((s) => s.url === site.url)?.data.name).toBe(
      "Renamed",
    );
    expect(repo.refreshPublic).not.toHaveBeenCalled();
  });
  it("serialises writes and rolls back an old failure while retaining newer intent", async () => {
    const { workspace, repo, first, site, failure } = fixture();
    await workspace.load();
    const slow = deferred<StoredPage>();
    vi.mocked(repo.savePage).mockImplementationOnce(() => slow.promise);
    const old = workspace.savePage(site.url, first.url, { ...pageData, title: "Older" }, "draft");
    const latest = workspace.savePage(
      site.url,
      first.url,
      { ...pageData, title: "Newer" },
      "draft",
    );
    expect(
      workspace.getSnapshot().pages[site.url]?.find((p) => p.url === first.url)?.data.title,
    ).toBe("Newer");
    await Promise.resolve();
    expect(repo.savePage).toHaveBeenCalledTimes(1);
    slow.reject(new Error("network"));
    expect(await old).toBe(false);
    expect(await latest).toBe(true);
    expect(workspace.getSnapshot().pending).toBe(0);
    expect(
      workspace.getSnapshot().pages[site.url]?.find((p) => p.url === first.url)?.data.title,
    ).toBe("Newer");
    expect(failure).toHaveBeenCalledOnce();
    expect(vi.mocked(repo.savePage).mock.calls[1]?.[1].etag).toBe(first.etag);
    vi.mocked(repo.savePage).mockRejectedValueOnce(new TypeError("Invalid slug"));
    expect(await workspace.savePage(site.url, first.url, pageData, "draft")).toBe(false);
    expect(failure).toHaveBeenLastCalledWith("Invalid slug");
    vi.mocked(repo.savePage).mockRejectedValueOnce(
      new PublicationError("Publication needs repair"),
    );
    await workspace.savePage(site.url, first.url, pageData, "draft");
    expect(failure).toHaveBeenLastCalledWith("Publication needs repair");
  });
  describe("keeping the public site up to date", () => {
    const publicSite = (site: StoredSite): StoredSite => ({
      ...site,
      data: { ...site.data, publicUrl: `${root}public/sites/notes/` },
    });
    it("finishes on opening what a closed tab left behind, for every site", async () => {
      const { workspace, repo, site, sites } = fixture();
      const other = { ...publicSite(site), url: `${root}publish/other/site.ttl` };
      const drafts = { ...site, url: `${root}publish/drafts/site.ttl` };
      sites.splice(0, 1, publicSite(site), drafts, other);
      vi.mocked(repo.listPages).mockResolvedValueOnce({
        items: [],
        invalid: [{ url: `${root}publish/notes/pages/bad.ttl` }],
        trash: [],
      });
      vi.mocked(repo.isCurrent).mockResolvedValue(false);
      await workspace.load();
      await vi.waitFor(() => expect(repo.refreshPublic).toHaveBeenCalledTimes(2));
      expect(
        vi.mocked(repo.isCurrent).mock.calls.map(([s, l]) => [s.url, l.invalid.length]),
      ).toEqual([
        [site.url, 1],
        [other.url, 0],
      ]);
      await vi.waitFor(() => expect(workspace.getSnapshot().outdated).toEqual([]));
    });
    it("leaves an up-to-date or unreachable public site alone", async () => {
      const { workspace, repo, site, sites } = fixture();
      sites[0] = publicSite(site);
      await workspace.load();
      vi.mocked(repo.isCurrent).mockRejectedValueOnce(new Error("offline"));
      await workspace.load();
      await vi.waitFor(() => expect(repo.isCurrent).toHaveBeenCalledTimes(2));
      expect(repo.refreshPublic).not.toHaveBeenCalled();
    });
    it("never lets readers back into a site that was made private elsewhere, unless asked", async () => {
      const { workspace, repo, site, sites, pages, first, failure } = fixture();
      sites[0] = publicSite(site);
      const live: StoredPage = { ...first, data: { ...first.data, status: "published" } };
      pages.splice(0, pages.length, live);
      vi.mocked(repo.isClosed).mockResolvedValue(true);
      vi.mocked(repo.isCurrent).mockResolvedValue(false);
      const closed = () => workspace.getSnapshot().closed;
      await workspace.load();
      await vi.waitFor(() => expect(closed()).toEqual([site.url]));
      expect(repo.refreshPublic).not.toHaveBeenCalled();
      // A change of settings reaches the files, and leaves them closed.
      await workspace.settings(site.url, { ...siteData, name: "One" });
      await vi.waitFor(() => expect(workspace.getSnapshot().outdated).toEqual([]));
      expect(vi.mocked(repo.refreshPublic).mock.calls.map(([, reopen]) => reopen)).toEqual([false]);
      expect(closed()).toEqual([site.url]);
      vi.mocked(repo.isClosed).mockResolvedValue(false);
      expect(await workspace.reopen(site.url)).toBe(true);
      expect(vi.mocked(repo.refreshPublic).mock.lastCall?.[1]).toBe(true);
      expect(closed()).toEqual([]);
      // Closed while Publish was open: publishing finds out, writes nothing and says so.
      vi.mocked(repo.publish).mockRejectedValueOnce(new SiteClosedError());
      expect(await workspace.savePage(site.url, live.url, live.data, "publish", true)).toBe(false);
      expect(failure).toHaveBeenLastCalledWith(expect.stringContaining("made private"));
      expect(closed()).toEqual([site.url]);
      expect(workspace.getSnapshot().outdated).toEqual([]);
      expect(await workspace.savePage(site.url, live.url, live.data, "publish", "reopen")).toBe(
        true,
      );
      expect(closed()).toEqual([]);
      // Nobody could say this time, so what was known stands.
      vi.mocked(repo.isClosed).mockRejectedValueOnce(new Error("offline"));
      expect(await workspace.reopen(site.url)).toBe(true);
      expect(closed()).toEqual([]);
      // Closed again while Publish is open: the next change finds out.
      vi.mocked(repo.isCurrent).mockResolvedValue(true);
      vi.mocked(repo.isClosed).mockResolvedValue(true);
      await workspace.settings(site.url, { ...siteData, name: "Two" });
      await vi.waitFor(() => expect(closed()).toEqual([site.url]));
      vi.mocked(repo.isClosed).mockResolvedValue(false);
      await workspace.load();
      await vi.waitFor(() => expect(closed()).toEqual([]));
    });
    it("does not rebuild a site deleted, or a screen closed, during the check", async () => {
      const { workspace, repo, site, sites } = fixture();
      sites[0] = publicSite(site);
      const first = deferred<boolean>();
      vi.mocked(repo.isCurrent).mockImplementationOnce(() => first.promise);
      await workspace.load();
      await workspace.trashSite(site.url);
      first.resolve(false);
      await new Promise((r) => setTimeout(r));
      const second = deferred<boolean>();
      vi.mocked(repo.isCurrent).mockImplementationOnce(() => second.promise);
      await workspace.load();
      workspace.dispose();
      second.resolve(false);
      await new Promise((r) => setTimeout(r));
      expect(repo.refreshPublic).not.toHaveBeenCalled();
    });
    it("updates once for settings changed twice in a row, and offers another try", async () => {
      const { workspace, repo, site, sites } = fixture();
      sites[0] = publicSite(site);
      await workspace.load();
      await Promise.all([
        workspace.settings(site.url, { ...siteData, name: "One" }),
        workspace.settings(site.url, { ...siteData, name: "Two" }),
      ]);
      expect(workspace.getSnapshot().outdated).toEqual([site.url]);
      await vi.waitFor(() => expect(workspace.getSnapshot().outdated).toEqual([]));
      expect(repo.refreshPublic).toHaveBeenCalledOnce();
      vi.mocked(repo.refreshPublic).mockRejectedValueOnce(new Error("offline"));
      expect(await workspace.updatePublic(site.url)).toBe(false);
      expect(workspace.getSnapshot().outdated).toEqual([site.url]);
      expect(await workspace.updatePublic(site.url)).toBe(true);
      expect(workspace.getSnapshot().outdated).toEqual([]);
    });
    it("still updates readers when a reorder fails after a published page moved", async () => {
      const { workspace, repo, site, first, second, sites } = fixture();
      sites[0] = publicSite(site);
      await workspace.load();
      await workspace.savePage(site.url, first.url, pageData, "publish", true);
      await workspace.savePage(site.url, second.url, second.data, "publish", true);
      vi.mocked(repo.savePage).mockRejectedValueOnce(new PublicationError("Write failed"));
      expect(await workspace.reorder(site.url, [second.url, first.url])).toBe(false);
      await vi.waitFor(() => expect(repo.refreshPublic).toHaveBeenCalledOnce());
    });
  });
  it("keeps edits to a published page beside it until they are published or dropped", async () => {
    const { workspace, repo, site, first, pages } = fixture();
    const live = { ...pageData, status: "published" as const, published: at };
    pages[0] = { ...first, data: live };
    await workspace.load();
    const now = () => workspace.getSnapshot().pages[site.url]?.find((p) => p.url === first.url);
    const words = { ...live, title: "New words" };
    const saving = workspace.savePage(site.url, first.url, words, "draft");
    expect(now()).toMatchObject({ data: live, changes: { data: words } });
    await saving;
    expect(repo.saveChanges).toHaveBeenCalledOnce();
    expect(repo.savePage).not.toHaveBeenCalled();
    expect(now()).toMatchObject({ data: live, changes: { data: words } });
    const dropping = workspace.savePage(site.url, first.url, live, "discard");
    expect(now()?.changes).toBeUndefined();
    await dropping;
    expect(repo.discardChanges).toHaveBeenCalledOnce();
    expect(now()).toEqual({ ...first, data: live });
    await workspace.savePage(site.url, first.url, words, "draft");
    const hiding = workspace.savePage(site.url, first.url, words, "unpublish");
    expect(now()?.data).toMatchObject({ title: "New words", status: "draft" });
    await hiding;
  });
  it("takes what storage holds after a failed write, so the next try can work", async () => {
    const { workspace, repo, site, first, failure, pages } = fixture();
    await workspace.load();
    const other = { ...first, etag: '"other"', data: { ...pageData, title: "Other tab" } };
    pages[0] = other;
    vi.mocked(repo.savePage).mockRejectedValueOnce(
      new StorageError("precondition-failed", { url: first.url, method: "PUT", status: 412 }),
    );
    expect(await workspace.savePage(site.url, first.url, pageData, "draft")).toBe(false);
    expect(failure).toHaveBeenLastCalledWith(CHANGED_ELSEWHERE);
    expect(workspace.getSnapshot().pages[site.url]?.[0]).toEqual(other);
    expect(workspace.getSnapshot().outdated).toEqual([]);
    vi.mocked(repo.publish).mockRejectedValueOnce(new PublicationError("Half done"));
    await workspace.savePage(site.url, first.url, pageData, "publish", true);
    expect(workspace.getSnapshot().outdated).toEqual([site.url]);
    vi.mocked(repo.trashPage).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(repo.listPages).mockRejectedValueOnce(new Error("offline"));
    expect(await workspace.trashPage(site.url, first.url)).toBeUndefined();
    expect(workspace.getSnapshot().pages[site.url]?.[0]).toEqual(other);
  });
  describe("deleting", () => {
    const urls = (records: { url: string }[] | undefined) => records?.map(({ url }) => url);
    const live = { ...pageData, status: "published" as const, published: at };
    it("takes a page out of sight at once, keeps it in Trash, and brings it back", async () => {
      const { workspace, repo, site, first, second, pages, failure } = fixture();
      const kept = { ...second, data: { ...second.data, deleted: new Date() } };
      vi.mocked(repo.listPages).mockResolvedValueOnce({ items: pages, invalid: [], trash: [kept] });
      pages.splice(1, 1);
      await workspace.load();
      const shown = () => urls(workspace.getSnapshot().pages[site.url]);
      const trash = () => urls(workspace.getSnapshot().trash.pages[site.url]);
      const going = workspace.trashPage(site.url, first.url);
      expect(shown()).toEqual([]);
      const undo = await going;
      expect(repo.trashPage).toHaveBeenCalledWith(site, first);
      expect(trash()).toEqual([first.url, second.url]);
      expect(await undo?.()).toBe(true);
      expect(vi.mocked(repo.undoTrashPage).mock.calls[0]?.[2]).toEqual({ page: first, open: true });
      expect([shown(), trash()]).toEqual([[first.url], [second.url]]);
      expect(await workspace.restorePage(site.url, second.url)).toBe(true);
      expect([shown(), trash()]).toEqual([[first.url, second.url], []]);
      // Twice is once: it is no longer there.
      expect(await workspace.restorePage(site.url, second.url)).toBe(false);
      expect(failure).toHaveBeenLastCalledWith(expect.stringContaining("isn't in Trash"));
      expect(await workspace.trashPage("missing", first.url)).toBeUndefined();
      expect(repo.deletePage).not.toHaveBeenCalled();
      await workspace.load();
      await workspace.trashPage(site.url, first.url);
      expect(await workspace.erasePage(site.url, first.url)).toBe(true);
      expect(repo.deletePage).toHaveBeenCalledOnce();
      expect(trash()).toEqual([]);
    });
    it("says that readers may still see a published page until it is gone or back", async () => {
      const { workspace, repo, site, first, second, sites, pages } = fixture();
      sites[0] = { ...site, data: { ...siteData, publicUrl: `${root}public/sites/notes/` } };
      pages[0] = { ...first, data: live };
      await workspace.load();
      const outdated = () => workspace.getSnapshot().outdated;
      vi.mocked(repo.trashPage).mockRejectedValueOnce(new PublicationError("Unfinished"));
      expect(await workspace.trashPage(site.url, first.url)).toBeUndefined();
      expect(outdated()).toEqual([site.url]);
      vi.mocked(repo.listPages).mockRejectedValueOnce(new Error("offline"));
      await (await workspace.trashPage(site.url, first.url))?.();
      vi.mocked(repo.trashPage).mockRejectedValueOnce(new PublicationError("Unfinished"));
      await workspace.trashPage(site.url, first.url);
      // The delete that works also finishes what was behind, so that is read again.
      pages[1] = { ...second, data: { ...second.data, title: "Finished" } };
      const undo = await workspace.trashPage(site.url, first.url);
      expect(outdated()).toEqual([]);
      expect(workspace.getSnapshot().pages[site.url]?.map(({ data }) => data.title)).toEqual([
        "Finished",
      ]);
      vi.mocked(repo.undoTrashPage).mockRejectedValueOnce(new PublicationError("Unfinished"));
      expect(await undo?.()).toBe(false);
      expect(outdated()).toEqual([site.url]);
    });
    it("puts a whole site in Trash, and brings it back closed until its author opens it", async () => {
      const { workspace, repo, site, first, sites, pages, failure } = fixture();
      sites[0] = { ...site, data: { ...siteData, publicUrl: `${root}public/sites/notes/` } };
      pages[0] = { ...first, data: live };
      await workspace.load();
      const going = workspace.trashSite(site.url);
      expect(workspace.getSnapshot()).toMatchObject({ sites: [], pages: {} });
      const undo = await going;
      expect(urls(workspace.getSnapshot().trash.sites)).toEqual([site.url]);
      expect(await undo?.()).toBe(true);
      expect(repo.undoTrashSite).toHaveBeenCalledWith(expect.anything(), true);
      expect(workspace.getSnapshot()).toMatchObject({ sites: [site], trash: { sites: [] } });
      expect(workspace.getSnapshot().pages[site.url]).toHaveLength(2);
      await workspace.trashSite(site.url);
      // Its files are gone, and its pages still say what was public.
      vi.mocked(repo.isDown).mockResolvedValue(true);
      expect(await workspace.restoreSite(site.url)).toBe(true);
      expect(workspace.getSnapshot().closed).toEqual([site.url]);
      sites[0] = site;
      await workspace.load();
      expect(workspace.getSnapshot().closed).toEqual([site.url]);
      // Opening it stops half way, so it may be half open: what storage says is shown.
      vi.mocked(repo.isDown).mockResolvedValue(false);
      vi.mocked(repo.refreshPublic).mockRejectedValueOnce(new PublicationError("Half open"));
      expect(await workspace.reopen(site.url)).toBe(false);
      expect(failure).toHaveBeenLastCalledWith("Half open");
      expect(workspace.getSnapshot().closed).toEqual([]);
      expect(await workspace.reopen(site.url)).toBe(true);
      await workspace.trashSite(site.url);
      expect(await workspace.eraseSite(site.url)).toBe(true);
      expect(repo.deleteSite).toHaveBeenCalledOnce();
      expect(workspace.getSnapshot()).toMatchObject({ sites: [], pages: {}, trash: { sites: [] } });
      expect(await workspace.eraseSite(site.url)).toBe(false);
    });
    it("deletes nothing by itself once Publish has closed", async () => {
      const { workspace, repo, site } = fixture();
      const gone = { ...site, data: { ...siteData, deleted: new Date(0) } };
      vi.mocked(repo.listSites).mockResolvedValue({ items: [site], invalid: [], trash: [gone] });
      const pages = [{ ...fixture().first, data: live }];
      vi.mocked(repo.listPages).mockResolvedValue({ items: pages, invalid: [], trash: [] });
      vi.mocked(repo.isDown).mockImplementation(async () => {
        workspace.dispose();
        return true;
      });
      await workspace.load();
      await new Promise((done) => setTimeout(done));
      expect(repo.expired).not.toHaveBeenCalled();
    });
    it("after a failure holds what storage holds, the site included", async () => {
      const { workspace, repo, site, sites } = fixture();
      await workspace.load();
      // What the failed delete left behind: another version, no longer public.
      sites[0] = { ...site, etag: '"closed"' };
      vi.mocked(repo.trashSite).mockRejectedValue(new PublicationError("Unfinished"));
      expect(await workspace.trashSite(site.url)).toBeUndefined();
      expect(workspace.getSnapshot().sites).toEqual(sites);
      // It may even have gone, or be unreadable, which is not the same.
      const listed = { items: [], invalid: [{ url: site.url }], trash: [] };
      vi.mocked(repo.listSites).mockResolvedValue(listed);
      expect(await workspace.trashSite(site.url)).toBeUndefined();
      expect(workspace.getSnapshot().sites).toHaveLength(1);
      // Its answer was lost, but it reached Trash.
      const gone = { ...site, data: { ...siteData, deleted: at } };
      vi.mocked(repo.listSites).mockResolvedValue({ items: [], invalid: [], trash: [gone] });
      expect(await workspace.trashSite(site.url)).toBeUndefined();
      expect(workspace.getSnapshot()).toMatchObject({ sites: [], trash: { sites: [gone] } });
    });
    it("deletes for good what has been in Trash for 30 days, by the storage's clock", async () => {
      const { workspace, repo, site, first, second, sites, pages, failure } = fixture();
      const long = new Date(Date.now() - 31 * 86_400_000);
      const old = { ...site, url: `${root}publish/old/site.ttl` };
      const older = { ...site, url: `${root}publish/older/site.ttl` };
      const gone = <T extends StoredSite | StoredPage>(record: T, deleted = long): T => ({
        ...record,
        data: { ...record.data, deleted },
      });
      const third = { ...first, url: `${root}publish/notes/pages/third.ttl` };
      vi.mocked(repo.listSites).mockResolvedValue({
        items: sites,
        invalid: [],
        trash: [gone(old), gone(older)],
      });
      vi.mocked(repo.listPages).mockResolvedValue({
        items: pages.splice(0),
        invalid: [],
        trash: [gone(first), gone(second), gone(third, new Date())],
      });
      // This device's clock is ahead of the storage's: nothing goes yet.
      const early = async <T>(record: T) => ({ record: { ...record, etag: '"new"' }, over: false });
      vi.mocked(repo.expired).mockImplementationOnce(early).mockImplementationOnce(early);
      vi.mocked(repo.expired).mockImplementationOnce(early).mockImplementationOnce(early);
      await workspace.load();
      const idle = () => vi.waitFor(() => expect(workspace.getSnapshot().pending).toBe(0));
      await idle();
      const { trash } = workspace.getSnapshot();
      expect(trash.sites.map(({ etag }) => etag)).toEqual(['"new"', '"new"']);
      expect(trash.pages[site.url]).toHaveLength(3);
      expect(repo.deletePage).not.toHaveBeenCalled();
      expect(repo.deleteSite).not.toHaveBeenCalled();
      // One can't be deleted now. Nobody asked, so nothing is said, and it is tried next time.
      vi.mocked(repo.deleteSite).mockRejectedValueOnce(new Error("offline"));
      await workspace.load();
      await idle();
      expect(failure).not.toHaveBeenCalled();
      expect(repo.deleteSite).toHaveBeenCalledTimes(2);
      expect(vi.mocked(repo.deletePage).mock.calls[0]?.[1].etag).toMatch(/checked/);
      expect(urls(workspace.getSnapshot().trash.pages[site.url])).toEqual([third.url]);
    });
  });
  it("adds pictures without holding up saves, and guards the tab until they arrive", async () => {
    vi.stubGlobal("window", new EventTarget());
    const { workspace, repo, site } = fixture();
    const guard = vi.spyOn(window, "removeEventListener");
    await workspace.load();
    const slow = deferred<string>();
    vi.mocked(repo.addPicture).mockImplementationOnce(() => slow.promise);
    const picture = new Blob(["x"], { type: "image/png" });
    const added = workspace.addPicture(site.url, picture);
    expect(await workspace.settings(site.url, siteData)).toBe(true);
    expect(guard).not.toHaveBeenCalledWith("beforeunload", expect.anything());
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    slow.resolve("https://pod.example/a.png");
    expect(await added).toBe("https://pod.example/a.png");
    expect(guard).toHaveBeenCalledWith("beforeunload", expect.anything());
    await expect(workspace.addPicture("missing", picture)).rejects.toThrow(/not been saved/);
    // Two at once, with a save still going when they end: the tab stays guarded to the last.
    guard.mockClear();
    const save = deferred<StoredSite>();
    vi.mocked(repo.saveSite).mockImplementationOnce(() => save.promise);
    const pictures = [
      workspace.addPicture(site.url, picture),
      workspace.addPicture(site.url, picture),
    ];
    const saving = workspace.settings(site.url, siteData);
    await Promise.all(pictures);
    expect(guard).not.toHaveBeenCalled();
    save.resolve(site);
    expect(await saving).toBe(true);
    expect(guard).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
  it("shows other pages as the drafts they became when a closed site opens again", async () => {
    const { workspace, repo, site, first, second, pages } = fixture();
    pages[1] = { ...second, data: { ...second.data, status: "published" } };
    await workspace.load();
    const status = (url: string) =>
      workspace.getSnapshot().pages[site.url]?.find((page) => page.url === url)?.data.status;
    expect(status(second.url)).toBe("published");
    vi.mocked(repo.listPages).mockResolvedValue({
      items: [{ ...first, data: { ...pageData, status: "published" } }, second],
      invalid: [],
      trash: [],
    });
    await workspace.savePage(site.url, first.url, pageData, "publish", true);
    expect([status(first.url), status(second.url)]).toEqual(["published", "draft"]);
  });
  it("publishes, updates settings, reorders, and unpublishes with current records", async () => {
    const { workspace, repo, site, first, second } = fixture();
    await workspace.load();
    await workspace.reorder(site.url, [first.url]);
    expect(repo.refreshPublic).not.toHaveBeenCalled();
    // A private site has no public copy to update.
    expect(await workspace.updatePublic(site.url)).toBe(true);
    expect(repo.refreshPublic).not.toHaveBeenCalled();
    expect(await workspace.reorder("missing-site", [])).toBe(false);
    const publishing = workspace.savePage(site.url, first.url, pageData, "publish", true);
    expect(
      workspace.getSnapshot().pages[site.url]?.find((p) => p.url === first.url)?.data.status,
    ).toBe("published");
    await publishing;
    expect(repo.publish).toHaveBeenCalledWith(site, first, pageData, true);
    const savingSettings = workspace.settings(site.url, { ...siteData, name: "Settings" });
    expect(
      workspace.getSnapshot().sites.find((s) => s.url === site.url)?.data.publicUrl,
    ).toBeDefined();
    await savingSettings;
    // Storage holds what was just stored.
    vi.mocked(repo.listPages).mockImplementation(async () => ({
      items: workspace.getSnapshot().pages[site.url] as StoredPage[],
      invalid: [],
      trash: [],
    }));
    // Readers get new settings without another click.
    await vi.waitFor(() => expect(repo.refreshPublic).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(workspace.getSnapshot().outdated).toEqual([]));
    await workspace.reorder(site.url, [second.url, first.url]);
    expect(workspace.getSnapshot().pages[site.url]?.map((p) => p.url)).toEqual([
      second.url,
      first.url,
    ]);
    await vi.waitFor(() => expect(repo.refreshPublic).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(workspace.getSnapshot().outdated).toEqual([]));
    const count = vi.mocked(repo.savePage).mock.calls.length;
    await workspace.reorder(site.url, [second.url, first.url]);
    expect(repo.savePage).toHaveBeenCalledTimes(count);
    await workspace.savePage(site.url, first.url, pageData, "unpublish");
    expect(repo.unpublish).toHaveBeenCalledOnce();
    expect(workspace.getSnapshot().outdated).toEqual([]);
    expect(
      workspace.getSnapshot().pages[site.url]?.find((p) => p.url === first.url)?.data.status,
    ).toBe("draft");
  });
  it("keeps what it has when the pages can't be read again after a finished update", async () => {
    const { workspace, repo, site, first } = fixture();
    await workspace.load();
    await workspace.savePage(site.url, first.url, pageData, "publish", true);
    vi.mocked(repo.listPages).mockRejectedValue(new Error("offline"));
    expect(await workspace.updatePublic(site.url)).toBe(true);
    vi.mocked(repo.unpublish).mockRejectedValueOnce(new Error("offline"));
    expect(await workspace.savePage(site.url, first.url, pageData, "unpublish")).toBe(false);
    expect(await workspace.savePage(site.url, first.url, pageData, "publish")).toBe(true);
    expect(workspace.getSnapshot().outdated).toEqual([]);
    expect(workspace.getSnapshot().pages[site.url]).toHaveLength(2);
  });
  it("reports a late failed write after disposal through the global failure callback", async () => {
    const { workspace, repo, first, site, failure } = fixture();
    await workspace.load();
    const slow = deferred<StoredPage>();
    vi.mocked(repo.savePage).mockImplementationOnce(() => slow.promise);
    const saving = workspace.savePage(site.url, first.url, pageData, "draft");
    await Promise.resolve();
    workspace.dispose();
    slow.reject(new Error("late failure"));
    expect(await saving).toBe(false);
    expect(failure).toHaveBeenCalledWith(expect.stringContaining("Couldn't save"));
  });
  it("hides a late failure's pod URLs once the account that started the write is gone", async () => {
    const { repo, site, first } = fixture();
    let current = true;
    const failure = vi.fn();
    const workspace = createPublishWorkspace(repo, root, failure, () => current);
    await workspace.load();
    const slow = deferred<StoredPage>();
    vi.mocked(repo.savePage).mockImplementationOnce(() => slow.promise);
    const saving = workspace.savePage(site.url, first.url, pageData, "draft");
    await Promise.resolve();
    workspace.dispose();
    current = false;
    slow.reject(new PublicationError(`Couldn't read permissions for ${first.url}.`));
    expect(await saving).toBe(false);
    expect(failure).toHaveBeenCalledExactlyOnceWith(STALE_ACCOUNT_FAILURE);
    expect(STALE_ACCOUNT_FAILURE).not.toContain(root);
    // A write that starts after the switch stays generic even if the old account returns later.
    const queued = deferred<StoredPage>();
    vi.mocked(repo.savePage).mockImplementationOnce(() => queued.promise);
    const late = workspace.savePage(site.url, first.url, pageData, "draft");
    current = true;
    queued.reject(new PublicationError(`Couldn't read permissions for ${first.url}.`));
    expect(await late).toBe(false);
    expect(failure).toHaveBeenLastCalledWith(STALE_ACCOUNT_FAILURE);
    // While the account is unchanged, the actionable message is kept.
    vi.mocked(repo.savePage).mockRejectedValueOnce(new PublicationError("Invalid slug"));
    expect(await workspace.savePage(site.url, first.url, pageData, "draft")).toBe(false);
    expect(failure).toHaveBeenLastCalledWith("Invalid slug");
  });
  it("finishes queued dependent writes after disposal without notifying unmounted listeners", async () => {
    const { repo, workspace } = fixture();
    await workspace.load();
    const slow = deferred<StoredSite>();
    vi.mocked(repo.createSite).mockImplementationOnce(() => slow.promise);
    const created = workspace.createSite("new", siteData);
    const child = workspace.createPage(created.url, "child", pageData);
    const listener = vi.fn();
    workspace.subscribe(listener);
    await Promise.resolve();
    workspace.dispose();
    slow.resolve({ url: created.url, etag: '"created"', data: siteData });
    expect(await created.saved).toBe(true);
    expect(await child.saved).toBe(true);
    expect(repo.createPage).toHaveBeenCalledWith(
      expect.objectContaining({ url: created.url, etag: '"created"' }),
      "child",
      pageData,
    );
    expect(listener).not.toHaveBeenCalled();
  });
  it("keeps unreadable-item diagnostics and specific unsupported-access errors", async () => {
    const { workspace, repo } = fixture();
    vi.mocked(repo.listSites).mockResolvedValueOnce({
      items: [],
      invalid: [{ url: "bad-site" }],
      trash: [],
    });
    await workspace.load();
    expect(workspace.getSnapshot().invalid).toEqual([{ url: "bad-site" }]);
    vi.mocked(repo.listSites).mockRejectedValueOnce(
      new PublicationError("This pod's access control isn't supported by Publish yet."),
    );
    await workspace.load();
    expect(workspace.getSnapshot().error).toContain("isn't supported");
  });
  it("never changes post positions when asked to reorder mixed content", async () => {
    const { workspace, repo, first, second, site } = fixture();
    const post = {
      ...first,
      url: new URL("pages/post.ttl", site.url).href,
      data: { ...pageData, kind: "post" as const, position: 1 },
    };
    vi.mocked(repo.listPages).mockResolvedValueOnce({
      items: [first, post, second],
      invalid: [{ url: "bad-page" }],
      trash: [],
    });
    await workspace.load();
    expect(workspace.getSnapshot().invalid).toEqual([{ url: "bad-page" }]);
    await workspace.reorder(site.url, [second.url, post.url, first.url]);
    expect(vi.mocked(repo.savePage).mock.calls.map((call) => call[1].url)).toEqual([
      second.url,
      first.url,
    ]);
    expect(
      workspace.getSnapshot().pages[site.url]?.find((p) => p.url === post.url)?.data.position,
    ).toBe(1);
  });
  it("rejects dependant operations after failed creates without leaving false UI state", async () => {
    const { repo, workspace, site, failure } = fixture();
    await workspace.load();
    vi.mocked(repo.createSite).mockRejectedValueOnce(new Error("offline"));
    const created = workspace.createSite("bad", siteData);
    const child = workspace.createPage(created.url, "child", pageData);
    await created.saved;
    await child.saved;
    expect(workspace.getSnapshot().sites.some((s) => s.url === created.url)).toBe(false);
    expect(workspace.getSnapshot().pages[created.url]).toBeUndefined();
    expect(failure).toHaveBeenCalledTimes(2);
    expect(
      await workspace.savePage(site.url, "https://pod.example/missing", pageData, "draft"),
    ).toBe(false);
    expect(await workspace.savePage("missing-site", "missing", pageData, "publish")).toBe(false);
    expect(await workspace.settings("missing-site", siteData)).toBe(false);
  });
  it("fences stale loads, retains loaded data on reconnect failures, and disposes safely", async () => {
    const { repo, workspace, site } = fixture();
    const slow = deferred<Awaited<ReturnType<PublishRepository["listSites"]>>>();
    vi.mocked(repo.listSites).mockImplementationOnce(() => slow.promise);
    const older = workspace.load();
    await workspace.load();
    const mutation = workspace.settings(site.url, { ...siteData, name: "New" });
    await workspace.load();
    slow.resolve({
      items: [{ ...site, data: { ...siteData, name: "Stale" } }],
      invalid: [],
      trash: [],
    });
    await older;
    await mutation;
    expect(workspace.getSnapshot().sites[0]?.data.name).toBe("New");
    vi.mocked(repo.listSites).mockRejectedValueOnce(new Error("offline"));
    await workspace.load();
    expect(workspace.getSnapshot().status).toBe("ready");
    expect(workspace.getSnapshot().error).toContain("Couldn't open");
    const listener = vi.fn();
    workspace.subscribe(listener);
    workspace.dispose();
    await workspace.settings(site.url, siteData);
    expect(listener).not.toHaveBeenCalled();
    await workspace.load();
    expect(workspace.getSnapshot().status).toBe("ready");
    const fresh = fixture();
    vi.mocked(fresh.repo.listSites).mockRejectedValueOnce(new Error("offline"));
    await fresh.workspace.load();
    expect(fresh.workspace.getSnapshot().status).toBe("error");
    const pending = deferred<Awaited<ReturnType<PublishRepository["listSites"]>>>();
    vi.mocked(fresh.repo.listSites).mockImplementationOnce(() => pending.promise);
    const reading = fresh.workspace.load();
    fresh.workspace.dispose();
    pending.reject(new Error("late"));
    await reading;
    expect(fresh.workspace.getSnapshot().status).toBe("error");
  });
});

it("puts the first page of a new site in Trash without a reload", async () => {
  const { workspace } = fixture();
  await workspace.load();
  const site = workspace.createSite("other", siteData);
  await site.saved;
  const first = workspace.createPage(site.url, "new", pageData);
  await first.saved;
  const undo = await workspace.trashPage(site.url, first.url);
  expect(undo).toBeDefined();
  expect(workspace.getSnapshot().trash.pages[site.url]?.[0]?.url).toBe(first.url);
  expect(await undo?.()).toBe(true);
  expect(workspace.getSnapshot().pages[site.url]?.[0]?.url).toBe(first.url);
});

it("applies Undo only to the deletion that offered it", async () => {
  const { workspace, site, first, repo } = fixture();
  await workspace.load();
  const undoPage = await workspace.trashPage(site.url, first.url);
  await workspace.restorePage(site.url, first.url);
  await workspace.trashPage(site.url, first.url);
  expect(await undoPage?.()).toBe(false);
  expect(repo.undoTrashPage).not.toHaveBeenCalled();
  const undoSite = await workspace.trashSite(site.url);
  await workspace.restoreSite(site.url);
  vi.mocked(repo.trashSite).mockResolvedValueOnce({
    site: { ...site, etag: '"changed"', data: { ...site.data, deleted: new Date() } },
    open: false,
  });
  await workspace.trashSite(site.url);
  expect(await undoSite?.()).toBe(false);
  expect(repo.undoTrashSite).not.toHaveBeenCalled();
});

it("saves an independent appearance privately and carries it through a name change", async () => {
  const { workspace, repo, site } = fixture();
  const look = { accent: "teal" as const, modified: at };
  await workspace.load();
  const change = workspace.settings(site.url, site.data, { from: site, look });
  expect(workspace.getSnapshot().sites[0]?.look?.data).toEqual(look);
  expect(await change).toBe(true);
  expect(repo.saveLook).toHaveBeenCalledWith(site, look);
  expect(repo.saveSite).not.toHaveBeenCalled();
  expect(repo.refreshPublic).not.toHaveBeenCalled();
  const styled = workspace.getSnapshot().sites[0] as StoredSite;
  expect(
    await workspace.settings(site.url, { ...site.data, name: "Later" }, { from: styled }),
  ).toBe(true);
  expect(workspace.getSnapshot().sites[0]?.look).toEqual(styled.look);
  expect(await workspace.settings(site.url, site.data, { from: site, look })).toBe(false);
  expect(repo.saveLook).toHaveBeenCalledTimes(1);
  expect(await workspace.settings("absent", site.data, { from: site, look })).toBe(false);
});
it("waits for both settings documents before updating public pages and keeps a confirmed look on retry", async () => {
  const { workspace, repo, site, sites } = fixture();
  const look = { accent: "green" as const, modified: at };
  const data = { ...site.data, author: "The editor" };
  sites[0] = { ...site, data: { ...site.data, publicUrl: repo.publicUrl(site) } };
  const from = sites[0];
  vi.mocked(repo.saveSite).mockRejectedValueOnce(new Error());
  await workspace.load();
  expect(await workspace.settings(site.url, data, { from, look })).toBe(false);
  expect(workspace.getSnapshot().sites[0]?.look?.data).toEqual(look);
  expect(repo.refreshPublic).not.toHaveBeenCalled();
  expect(await workspace.settings(site.url, data, { from, look })).toBe(true);
  await vi.waitFor(() =>
    expect(repo.refreshPublic).toHaveBeenCalledWith(
      expect.objectContaining({ look: expect.objectContaining({ data: look }) }),
      false,
    ),
  );
});

it("rechecks reader access on return without refreshing files or accepting a late result", async () => {
  const { repo, workspace, site, sites, first, pages } = fixture();
  sites[0] = { ...site, data: { ...site.data, publicUrl: repo.publicUrl(site) } };
  pages[0] = { ...first, data: { ...first.data, status: "published" } };
  sites.push({ ...site, url: site.url.replace("notes/", "draft/") });
  await workspace.load();
  await vi.waitFor(() => expect(repo.isCurrent).toHaveBeenCalledTimes(1));
  const earlier = deferred<boolean>();
  vi.mocked(repo.isClosed)
    .mockImplementationOnce(() => earlier.promise)
    .mockResolvedValueOnce(true);
  const old = workspace.checkAccess();
  await workspace.checkAccess();
  expect(workspace.getSnapshot().closed).toEqual([site.url]);
  earlier.resolve(false);
  await old;
  expect(workspace.getSnapshot().closed).toEqual([site.url]);
  vi.mocked(repo.isClosed).mockRejectedValueOnce(new Error("Offline"));
  await workspace.checkAccess();
  expect(workspace.getSnapshot().closed).toEqual([site.url]);
  await workspace.checkAccess();
  expect(workspace.getSnapshot().closed).toEqual([]);
  await workspace.checkAccess();
  expect(repo.refreshPublic).not.toHaveBeenCalled();
  expect(repo.saveSite).not.toHaveBeenCalled();
  workspace.dispose();
  await workspace.checkAccess();
});

it("uses the look saved by this dialog when its author revises a partial save", async () => {
  const { workspace, repo, site } = fixture();
  await workspace.load();
  const from = workspace.getSnapshot().sites[0] as StoredSite;
  const data = { ...site.data, name: "New name" };
  const first = { accent: "purple" as const, modified: at };
  vi.mocked(repo.saveSite).mockRejectedValueOnce(new Error("offline"));
  expect(await workspace.settings(site.url, data, { from, look: first })).toBe(false);
  const partial = workspace.getSnapshot().sites[0] as StoredSite;
  expect(partial.look?.data).toEqual(first);
  const second = { accent: "teal" as const, modified: new Date(at.getTime() + 1) };
  expect(await workspace.settings(site.url, data, { from, look: second })).toBe(true);
  expect(repo.saveLook).toHaveBeenLastCalledWith(partial, second);
});

it("keeps the revision an editor saw while its save waits in the queue", async () => {
  const { first, site, workspace, repo, pages, failure } = fixture();
  await workspace.load();
  const slow = deferred<StoredPage>();
  vi.mocked(repo.savePage).mockImplementationOnce(() => slow.promise);
  const previous = workspace.savePage(site.url, first.url, pageData, "draft");
  const later = workspace.savePage(site.url, first.url, pageData, "draft", false, first);
  pages[0] = { ...first, etag: '"different"', data: { ...pageData, title: "Other words" } };
  slow.reject(new Error("Interrupted"));
  expect(await previous).toBe(false);
  expect(await later).toBe(false);
  expect(repo.savePage).toHaveBeenCalledTimes(1);
  expect(failure).toHaveBeenLastCalledWith(CHANGED_ELSEWHERE);
  expect(workspace.getSnapshot().pages[site.url]?.[0]?.data.title).toBe("Other words");

  const edits = { ...first, etag: '"private"' };
  expect(
    await workspace.savePage(site.url, first.url, pageData, "draft", false, {
      ...first,
      etag: '"different"',
      changes: edits,
    }),
  ).toBe(false);
  expect(repo.savePage).toHaveBeenCalledTimes(1);
  expect(await workspace.savePage(site.url, first.url, pageData, "draft", false, pages[0])).toBe(
    true,
  );
});

it("recovers the saved first page when a reply is interrupted", async () => {
  const { site, workspace, repo, pages, failure } = fixture();
  await workspace.load();
  const page = { url: new URL("pages/third.ttl", site.url).href, etag: '"third"', data: pageData };
  vi.mocked(repo.createPage).mockImplementationOnce(async () => {
    vi.mocked(repo.listPages).mockResolvedValueOnce({
      items: [...pages, page],
      trash: [],
      invalid: [],
    });
    throw new Error("Interrupted");
  });
  const created = workspace.createPage(site.url, "third", pageData);
  expect(await created.saved).toBe(true);
  expect(failure).not.toHaveBeenCalled();
  expect(workspace.getSnapshot().pages[site.url]).toContainEqual(page);
});

it("keeps another draft with the same creation date after the first reply is interrupted", async () => {
  const { site, workspace, repo, failure } = fixture();
  await workspace.load();
  vi.mocked(repo.createPage).mockRejectedValueOnce(new Error("Interrupted"));
  const created = workspace.createPage(site.url, "first", { ...pageData, body: "Different words" });
  expect(await created.saved).toBe(false);
  expect(failure).toHaveBeenCalledOnce();
  expect(workspace.getSnapshot().pages[site.url]?.[0]?.data.body).toBe("");
});

it("recognises a saved draft after a reply is lost and a later read confirms it", async () => {
  const { site, first, workspace, repo, failure } = fixture();
  await workspace.load();
  const data = { ...pageData, body: "All the words" };
  vi.mocked(repo.savePage).mockImplementationOnce(async () => {
    vi.mocked(repo.listPages).mockResolvedValueOnce({
      items: [{ ...first, data, etag: '"next"' }],
      invalid: [],
      trash: [],
    });
    throw new Error("Lost reply");
  });
  expect(await workspace.savePage(site.url, first.url, data, "draft", false, first)).toBe(true);
  expect(workspace.storedPage(site.url, first.url)?.etag).toBe('"next"');
  expect(failure).not.toHaveBeenCalled();
});

describe("following what is open", () => {
  it("checks only the active page and keeps an exact version for the editor", async () => {
    const { workspace, site, repo, first, second } = fixture();
    await workspace.revisit(site.url);
    await workspace.load();
    await workspace.revisit("unknown");
    const initial = workspace.getSnapshot();
    await workspace.revisit(site.url, "new");
    await workspace.revisit(site.url, first.url, true);
    expect(repo.latestPage).toHaveBeenCalledOnce();
    expect(repo.latestSite).toHaveBeenCalledOnce();
    expect(workspace.getSnapshot()).toBe(initial);
    const next = { ...first, etag: "after", data: { ...first.data, title: "A new heading" } };
    vi.mocked(repo.latestPage).mockResolvedValueOnce(next);
    await workspace.revisit(site.url, first.url);
    expect(workspace.getSnapshot().review).toBe(1);
    expect(workspace.storedPage(site.url, first.url)).toBe(next);
    expect(workspace.storedPage(site.url, second.url)).toBe(second);
    expect(repo.listPages).toHaveBeenCalledOnce();
    expect(repo.listSites).toHaveBeenCalledOnce();
    expect(repo.refreshPublic).not.toHaveBeenCalled();
    expect(repo.savePage).not.toHaveBeenCalled();
    vi.mocked(repo.latestPage).mockResolvedValueOnce(undefined);
    await workspace.revisit(site.url, first.url);
    expect(workspace.storedPage(site.url, first.url)).toBeUndefined();
    expect(workspace.getSnapshot().trash.pages[site.url]).toEqual([]);
    const gone = { ...second, etag: "out", data: { ...second.data, deleted: at } };
    vi.mocked(repo.latestPage).mockResolvedValueOnce(gone);
    await workspace.revisit(site.url, second.url);
    expect(workspace.getSnapshot().trash.pages[site.url]).toEqual([gone]);
    expect(repo.deletePage).not.toHaveBeenCalled();
  });

  it("updates the pages and appearance of one site without repairs or clearing Trash", async () => {
    const { workspace, site, sites, repo, first, second } = fixture();
    const other = { ...site, url: site.url.replace("notes", "walks") };
    sites.push(other);
    vi.mocked(repo.listSites).mockResolvedValueOnce({
      items: sites,
      trash: [],
      invalid: [
        { url: new URL("pages/broken.ttl", site.url).href },
        { url: new URL("site.ttl", other.url).href },
      ],
    });
    await workspace.load();
    const named = { ...site, etag: "edited", data: { ...site.data, name: "New title" } };
    const look = { url: new URL("look.ttl", site.url).href, data: { modified: at }, etag: "look" };
    vi.mocked(repo.latestSite)
      .mockResolvedValueOnce(named)
      .mockResolvedValueOnce({ ...named, look });
    const gone = { ...second, data: { ...second.data, deleted: at } };
    vi.mocked(repo.listPages).mockResolvedValueOnce({
      items: [first],
      invalid: [{ url: "bad" }],
      trash: [gone],
    });
    await workspace.revisit(site.url);
    let snapshot = workspace.getSnapshot();
    expect(snapshot.sites).toContainEqual(named);
    expect(snapshot.pages[other.url]).toEqual([first, second]);
    expect(snapshot.pages[site.url]).toEqual([first]);
    expect(snapshot.trash.pages[site.url]).toEqual([gone]);
    expect(snapshot.invalid).toEqual([{ url: other.url }, { url: "bad" }]);
    expect(repo.expired).not.toHaveBeenCalled();
    await workspace.revisit(site.url, first.url);
    snapshot = workspace.getSnapshot();
    expect(snapshot.sites).toContainEqual({ ...named, look });
    expect(repo.refreshPublic).not.toHaveBeenCalled();
    vi.mocked(repo.latestSite).mockResolvedValueOnce({ ...named, look: null });
    await workspace.revisit(site.url, first.url);
    expect(workspace.getSnapshot().sites).toContainEqual({ ...named, look: null });
    vi.mocked(repo.latestSite).mockResolvedValueOnce(undefined);
    await workspace.revisit(site.url);
    expect(workspace.getSnapshot().sites).toEqual([other]);
    const removed = { ...other, data: { ...other.data, deleted: at } };
    vi.mocked(repo.latestSite).mockResolvedValueOnce(removed);
    await workspace.revisit(other.url);
    expect(workspace.getSnapshot().sites).toEqual([]);
    expect(workspace.getSnapshot().trash.sites).toEqual([removed]);
  });

  it("keeps the current version during saves, on failure and after leaving", async () => {
    const { workspace, site, repo, first, failure } = fixture();
    await workspace.load();
    const original = workspace.getSnapshot();
    vi.mocked(repo.latestSite).mockRejectedValueOnce(new Error("Offline"));
    await workspace.revisit(site.url);
    const slow = deferred<StoredPage>();
    vi.mocked(repo.latestPage).mockImplementationOnce(() => slow.promise);
    const earlier = workspace.revisit(site.url, first.url, true);
    await workspace.revisit(site.url, first.url, true);
    slow.resolve({ ...first, etag: "old" });
    await earlier;
    expect(workspace.getSnapshot()).toBe(original);
    const check = workspace.revisit(site.url);
    const saved = workspace.savePage(
      site.url,
      first.url,
      { ...first.data, title: "My title" },
      "draft",
    );
    await workspace.revisit(site.url);
    expect(await saved).toBe(true);
    await check;
    expect(workspace.storedPage(site.url, first.url)?.data.title).toBe("My title");
    const cancel = new AbortController();
    const stopping = workspace.revisit(site.url, undefined, false, cancel.signal);
    cancel.abort();
    await stopping;
    const end = workspace.revisit(site.url);
    workspace.dispose();
    await end;
    await workspace.revisit(site.url);
    expect(failure).not.toHaveBeenCalled();
    expect(workspace.storedPage(site.url, first.url)?.data.title).toBe("My title");
  });
});

it("limits removal to the page or site version that was on screen", async () => {
  const { workspace, repo, site, first } = fixture();
  await workspace.load();
  expect(
    await workspace.trashPage(site.url, first.url, { ...first, etag: "before" }),
  ).toBeUndefined();
  expect(repo.trashPage).not.toHaveBeenCalled();
  expect(await workspace.trashSite(site.url, { ...site, etag: "before" })).toBeUndefined();
  expect(repo.trashSite).not.toHaveBeenCalled();
  expect(await workspace.trashPage(site.url, first.url, first)).toBeTypeOf("function");
  expect(await workspace.trashSite(site.url, site)).toBeUndefined();
  expect(repo.trashSite).not.toHaveBeenCalled();
  expect(await workspace.trashSite(site.url, site)).toBeTypeOf("function");
});

it("ignores the end of a site check after an account change", async () => {
  const { repo, site } = fixture();
  let active = true;
  const workspace = createPublishWorkspace(repo, root, vi.fn(), () => active);
  await workspace.load();
  const before = workspace.getSnapshot();
  const checking = workspace.revisit(site.url);
  active = false;
  await checking;
  expect(workspace.getSnapshot()).toBe(before);
});
