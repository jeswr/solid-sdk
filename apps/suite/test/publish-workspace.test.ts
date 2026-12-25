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
  UNDO_TIME,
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
    listSites: vi.fn(async () => ({ items: sites, invalid: [] })),
    listPages: vi.fn(async () => ({ items: pages, invalid: [] })),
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
      await workspace.deleteSite(site.url);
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
    vi.mocked(repo.deletePage).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(repo.listPages).mockRejectedValueOnce(new Error("offline"));
    expect(await workspace.deletePage(site.url, first.url)).toBe(false);
    expect(workspace.getSnapshot().pages[site.url]?.[0]).toEqual(other);
  });
  it("deletes pages and sites from view at once", async () => {
    const { workspace, repo, site, first } = fixture();
    await workspace.load();
    const page = workspace.deletePage(site.url, first.url);
    expect(workspace.getSnapshot().pages[site.url]).toHaveLength(1);
    expect(await page).toBe(true);
    expect(repo.deletePage).toHaveBeenCalledWith(site, first);
    expect(workspace.getSnapshot().pages[site.url]).toHaveLength(1);
    expect(await workspace.deletePage("missing", first.url)).toBe(false);
    const all = workspace.deleteSite(site.url);
    expect(workspace.getSnapshot()).toMatchObject({ sites: [], pages: {} });
    expect(await all).toBe(true);
    expect(repo.deleteSite).toHaveBeenCalledOnce();
    expect(workspace.getSnapshot()).toMatchObject({ sites: [], pages: {} });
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
  it("hides a deleted draft at once, and deletes it only when nobody brings it back", async () => {
    vi.useFakeTimers();
    try {
      const { workspace, repo, site, first, second } = fixture();
      const shown = () => workspace.getSnapshot().pages[site.url]?.map((entry) => entry.url);
      await workspace.load();
      const kept = workspace.deleteDraft(site.url, first.url);
      expect(shown()).toEqual([second.url]);
      await vi.advanceTimersByTimeAsync(UNDO_TIME - 1);
      kept.undo();
      expect(shown()).toEqual([first.url, second.url]);
      expect(await kept.deleted).toBe(false);
      await vi.advanceTimersByTimeAsync(UNDO_TIME);
      expect(repo.deletePage).not.toHaveBeenCalled();

      const gone = workspace.deleteDraft(site.url, first.url);
      await vi.advanceTimersByTimeAsync(UNDO_TIME);
      expect(await gone.deleted).toBe(true);
      gone.undo();
      expect(shown()).toEqual([second.url]);
      expect(repo.deletePage).toHaveBeenCalledOnce();

      // Leaving Publish leaves nobody to undo it.
      const last = workspace.deleteDraft(site.url, second.url);
      workspace.dispose();
      expect(await last.deleted).toBe(true);
      expect(repo.deletePage).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("after a failed delete holds what storage holds, the site included", async () => {
    const { workspace, repo, site, first, sites, pages } = fixture();
    sites[0] = { ...site, data: { ...siteData, publicUrl: `${root}public/sites/notes/` } };
    pages[0] = { ...first, data: { ...pageData, status: "published", published: at } };
    await workspace.load();
    vi.mocked(repo.deletePage).mockRejectedValueOnce(new PublicationError("Unfinished"));
    expect(await workspace.deletePage(site.url, first.url)).toBe(false);
    expect(workspace.getSnapshot().outdated).toEqual([site.url]);
    // What the failed delete left behind: another version, no longer public.
    sites[0] = { ...site, etag: '"closed"' };
    vi.mocked(repo.deleteSite).mockRejectedValueOnce(new PublicationError("Unfinished"));
    expect(await workspace.deleteSite(site.url)).toBe(false);
    expect(workspace.getSnapshot().sites).toEqual(sites);
    // It may even have gone, or be unreadable, which is not the same.
    vi.mocked(repo.listSites).mockResolvedValue({ items: [], invalid: [{ url: site.url }] });
    vi.mocked(repo.deleteSite).mockRejectedValue(new PublicationError("Unfinished"));
    expect(await workspace.deleteSite(site.url)).toBe(false);
    expect(workspace.getSnapshot().sites).toHaveLength(1);
    vi.mocked(repo.listSites).mockResolvedValue({ items: [], invalid: [] });
    expect(await workspace.deleteSite(site.url)).toBe(false);
    expect(workspace.getSnapshot().sites).toEqual([]);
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
    vi.mocked(repo.listSites).mockResolvedValueOnce({ items: [], invalid: [{ url: "bad-site" }] });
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
    const slow = deferred<{ items: StoredSite[]; invalid: { url: string }[] }>();
    vi.mocked(repo.listSites).mockImplementationOnce(() => slow.promise);
    const older = workspace.load();
    await workspace.load();
    const mutation = workspace.settings(site.url, { ...siteData, name: "New" });
    await workspace.load();
    slow.resolve({ items: [{ ...site, data: { ...siteData, name: "Stale" } }], invalid: [] });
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
    const pending = deferred<{ items: StoredSite[]; invalid: { url: string }[] }>();
    vi.mocked(fresh.repo.listSites).mockImplementationOnce(() => pending.promise);
    const reading = fresh.workspace.load();
    fresh.workspace.dispose();
    pending.reject(new Error("late"));
    await reading;
    expect(fresh.workspace.getSnapshot().status).toBe("error");
  });
});
