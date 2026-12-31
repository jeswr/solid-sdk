// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import { publishRepository, type StoredPage } from "../src/index.js";
import { at, owner, pageData, podFixture, siteData } from "./fixtures.js";

const privateWords = "Words saved on the other device";
const offsetDate = (ms: number) => new Date(+at + ms);

async function opened(keepVersions: boolean) {
  const pod = await podFixture();
  const warning = vi.fn();
  const open = (storage = pod.wrap({})) =>
    publishRepository(storage, pod.fetch, owner, warning, { keepVersions });
  const repo = open();
  const site = await repo.createSite("fields", siteData);
  const first = await repo.createPage(site, "first", pageData);
  const live = await repo.publish(site, first, first.data, true);
  return { ...pod, ...live, repo, open, warning };
}

describe.each([true, false])("private changes with ordinary history enabled %s", (keepVersions) => {
  it("records recovered changes on a fresh deletion and keeps later edits for restore", async () => {
    const { repo, site, page, open, wrap, storage, warning } = await opened(keepVersions);
    const before = await repo.saveChanges(site, page, {
      ...page.data,
      body: "Selected words",
      modified: offsetDate(1000),
    });
    const url = before.changes?.url as string;
    const first = open(
      wrap({
        async write(at, body, options) {
          if (at === page.url)
            await repo.saveChanges(site, before, {
              ...page.data,
              body: privateWords,
              modified: offsetDate(2000),
            });
          return storage.write(at, body, options);
        },
      }),
    );
    const gone = await first.trashPage(site, before);
    const current = gone.site;
    const retained = (await storage.head(url)).etag;
    await expect(open().deletePage(current, gone.page)).rejects.toThrow(/another tab/);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(url));
    expect((await storage.head(url)).etag).toBe(retained);
    const draft = await open().restorePage(current, gone.page);
    const history = (await open().listVersions(current, draft)).items;
    expect(history.map(({ data }) => data.body)).toContain(privateWords);
    expect(draft.data.body).toBe("Selected words");
    const next = await open().trashPage(current, draft);
    const reopened = open();
    const [again] = (await reopened.listPages(current)).trash;
    expect(again?.etag).toBe(next.page.etag);
    await reopened.deletePage(current, again as StoredPage);
    expect((await open().listPages(current)).trash).toEqual([]);
    for (const at of [page.url, url, ...history.map(({ url }) => url)])
      await expect(storage.head(at)).rejects.toMatchObject({ code: "not-found" });
  });
  it.each([
    "trashPage",
    "unpublish",
  ] as const)("keeps edits made during %s privately in version history after publishing again", async (operation) => {
    const { repo, site, page, open, wrap, storage, warning } = await opened(keepVersions);
    const before = await repo.saveChanges(site, page, {
      ...page.data,
      body: "Selected version",
      modified: offsetDate(1000),
    });
    let raced = false;
    const firstTab = open(
      wrap({
        async write(url, body, options) {
          if (url === page.url && !raced) {
            raced = true;
            await repo.saveChanges(site, before, {
              ...page.data,
              body: privateWords,
              modified: offsetDate(2000),
            });
          }
          return storage.write(url, body, options);
        },
      }),
    );
    const gone = await firstTab[operation](site, before);
    expect(raced).toBe(true);
    const next = open();
    const draft = gone.page.data.deleted ? await next.restorePage(gone.site, gone.page) : gone.page;
    if (operation === "trashPage") {
      const recovered = await next.listVersions(gone.site, draft);
      expect(recovered.items.map(({ data }) => data.body)).toContain(privateWords);
    }
    const live = await next.publish(
      gone.site,
      draft,
      { ...draft.data, modified: offsetDate(3000) },
      true,
    );
    const html = await storage.read(
      `${repo.publicUrl(live.site)}${live.page.data.slug}/index.html`,
    );
    expect(await html.text()).not.toContain(privateWords);
    const history = await open().listVersions(live.site, live.page);
    expect(history.items.filter(({ data }) => data.body === privateWords)).toHaveLength(1);
    expect(warning).toHaveBeenCalledWith(expect.stringMatching(/Version history/));
  });
});

it.each([
  -500, 0,
])("keeps unpublished words before replacing edits dated %i ms from publication", async (difference) => {
  const { repo, site, page } = await opened(true);
  await repo.saveChanges(site, page, {
    ...page.data,
    body: privateWords,
    modified: offsetDate(difference),
  });
  const next = await repo.saveChanges(site, page, {
    ...page.data,
    body: "New draft",
    modified: offsetDate(1000),
  });
  const versions = await repo.listVersions(site, next);
  expect(versions.items.map(({ data }) => data.body)).toContain(privateWords);
});

it("leaves both the draft and concurrent edit intact until a private copy is safe", async () => {
  const { repo, site, page, open, wrap, storage } = await opened(true);
  let other: StoredPage | undefined;
  const firstTab = open(
    wrap({
      async write(url, body, options) {
        if (url === page.url) {
          other = await repo.saveChanges(site, page, {
            ...page.data,
            body: privateWords,
            modified: offsetDate(1000),
          });
        }
        return storage.write(url, body, options);
      },
    }),
  );
  const draft = await firstTab.unpublish(site, page);
  const full = open(
    wrap({
      async create(parent, body, options) {
        if (parent.endsWith("/versions/")) throw new Error("Full");
        return storage.create(parent, body, options);
      },
    }),
  );
  await expect(full.publish(draft.site, draft.page, draft.page.data, true)).rejects.toThrow("Full");
  expect((await storage.head(page.url)).etag).toBe(draft.page.etag);
  expect((await storage.head(other?.changes?.url as string)).etag).toBe(other?.changes?.etag);
});

it("checks an open page by version and reads only the documents that changed", async () => {
  const { repo, site, page, open, wrap, storage } = await opened(true);
  const readRdf = vi.fn(storage.readRdf);
  const watching = open(wrap({ readRdf }));
  expect(await watching.latestPage(site, page)).toEqual(page);
  expect(readRdf).not.toHaveBeenCalled();
  const edits = await repo.saveChanges(site, page, {
    ...page.data,
    body: privateWords,
    modified: offsetDate(1000),
  });
  expect(await watching.latestPage(site, page)).toEqual(edits);
  expect(readRdf.mock.calls.map(([url]) => url)).toEqual([edits.changes?.url]);
  readRdf.mockClear();
  expect(await watching.latestPage(site, edits)).toEqual(edits);
  expect(readRdf).not.toHaveBeenCalled();
  const cleared = await repo.discardChanges(site, edits);
  expect(await watching.latestPage(site, edits)).toEqual(cleared);
  const taken = await repo.unpublish(site, cleared);
  expect(await watching.latestPage(site, cleared)).toEqual(taken.page);
  expect(readRdf.mock.calls.map(([url]) => url)).toEqual([page.url]);
  await storage.delete(page.url, { ifMatch: taken.page.etag });
  expect(await watching.latestPage(site, taken.page)).toBeUndefined();
});

it("reads only this site's saved versions and keeps earlier private edits out of a new publication", async () => {
  const { repo, site, page, open, wrap, storage } = await opened(true);
  await repo.saveChanges(site, page, { ...page.data, body: privateWords, modified: at });
  const head = vi.fn(storage.head);
  const watching = open(wrap({ head }));
  await expect(watching.latestPage(site, { ...page, url: site.url })).rejects.toThrow(/outside/);
  expect(head).not.toHaveBeenCalled();
  expect(await watching.latestPage(site, page)).toEqual(page);
  head.mockRejectedValueOnce(new Error("Offline"));
  await expect(watching.latestPage(site, page)).rejects.toThrow("Offline");
});

it("checks site details and appearance without touching other sites or the public files", async () => {
  const { repo, site, open, wrap, storage } = await opened(true);
  const readRdf = vi.fn(storage.readRdf);
  const watching = open(wrap({ readRdf }));
  expect(await watching.latestSite(site)).toEqual(site);
  expect(readRdf).not.toHaveBeenCalled();
  const named = await repo.saveSite(site, { ...site.data, name: "High tides" });
  expect(await watching.latestSite(site)).toEqual(named);
  const styled = await repo.saveLook(named, { accent: "green", modified: at });
  expect(await watching.latestSite(named)).toEqual(styled);
  const look = styled.look;
  if (!look) throw new Error("Expected a saved appearance");
  const disappearing = open(
    wrap({
      async readRdf(url, options) {
        if (url === look.url) await storage.delete(look.url, { ifMatch: look.etag });
        return storage.readRdf(url, options);
      },
    }),
  );
  readRdf.mockClear();
  expect(await watching.latestSite(styled)).toEqual(styled);
  expect(readRdf).not.toHaveBeenCalled();
  expect(await disappearing.latestSite(named)).toEqual(named);
  expect(await watching.latestSite(styled)).toEqual(named);
  await storage.delete(site.url, { ifMatch: named.etag });
  expect(await watching.latestSite(styled)).toBeUndefined();
});
