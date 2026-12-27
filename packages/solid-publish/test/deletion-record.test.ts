// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import {
  publishRepository,
  type StoredPage,
  type StoredSite,
  serializePage,
} from "../src/index.js";
import { at, editSourceDirectly, owner, pageData, podFixture, siteData } from "./fixtures.js";

async function setup(model: "wac" | "acp" = "wac") {
  const pod = await podFixture(owner, model);
  const warning = vi.fn();
  const open = (storage = pod.wrap({})) =>
    publishRepository(storage, pod.fetch, owner, warning, { keepVersions: true });
  const repo = open();
  const site = await repo.createSite("garden", siteData);
  const picture = await repo.addPicture(site, new Blob(["original"], { type: "image/png" }));
  const first = await repo.createPage(site, "one", { ...pageData, image: picture });
  const page = await repo.savePage(site, first, { ...first.data, body: "Second draft" });
  const [version] = (await repo.listVersions(site, page)).items;
  const replace = async () =>
    pod.storage.write(picture, "new picture", {
      ifMatch: (await pod.storage.head(picture)).etag as string,
      contentType: "image/png",
    });
  return {
    ...pod,
    open,
    warning,
    repo,
    site,
    page,
    picture,
    replace,
    version: version as StoredPage,
  };
}

describe.each(["wac", "acp"] as const)("the files recorded for a deletion on %s", (model) => {
  it("starts a same-named site in a fresh folder and keeps earlier private writing separate", async () => {
    const { repo, site, page, storage, open, warning } = await setup(model);
    const gone = await repo.trashSite(site);
    const retained = await editSourceDirectly(storage, page, {
      ...page.data,
      body: "Later private words",
    });
    await repo.deleteSite(gone.site);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(page.url));
    const fresh = await open().createSite("garden", siteData);
    const reloaded = open();
    const { items } = await reloaded.listSites();
    expect(items).toEqual([fresh]);
    expect((await reloaded.listPages(items[0] as StoredSite)).items).toEqual([]);
    expect(fresh.url).not.toBe(site.url);
    expect((await storage.head(page.url)).etag).toBe(retained.etag);
    await expect(storage.head(site.url)).rejects.toMatchObject({ code: "not-found" });
  });

  it("keeps a picture replaced at the same address after a page went to Trash", async () => {
    const { repo, site, page, picture, replace, storage, open, warning } = await setup(model);
    await repo.trashPage(site, page);
    const saved = await replace();
    const again = open();
    const [gone] = (await again.listPages(site)).trash;
    await again.deletePage(site, gone as StoredPage);
    expect((await storage.head(picture)).etag).toBe(saved.etag);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(picture));
    expect((await again.listPages(site)).trash).toEqual([]);
  });

  it("keeps later versions of site files and new files while deleting the originals", async () => {
    const { repo, site, page, picture, replace, storage, open, warning, version } =
      await setup(model);
    const styled = await repo.saveLook(site, { modified: at, picture });
    const other = await repo.createPage(styled, "two", { ...pageData, slug: "elsewhere" });
    await repo.trashSite(styled);
    await replace();
    const changed = await editSourceDirectly(storage, page, { ...page.data, body: "New words" });
    const older = await editSourceDirectly(storage, version, {
      ...page.data,
      body: "Another draft",
    });
    const look = styled.look;
    if (!look) throw new Error("Expected settings");
    const newer = await storage.write(look.url, await (await storage.read(look.url)).text(), {
      ifMatch: look.etag,
      contentType: "text/turtle",
    });
    const parent = new URL("pages/", site.url).href;
    const added = await storage.create(
      parent,
      await serializePage(`${parent}three.ttl`, pageData),
      {
        name: "three.ttl",
        contentType: "text/turtle",
      },
    );
    const again = open();
    const [gone] = (await again.listSites()).trash;
    await again.deleteSite(gone as StoredSite);
    for (const file of [added, changed, older, newer]) {
      expect((await storage.head(file.url)).etag).toBe(file.etag);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining(file.url));
    }
    expect(await (await storage.read(picture)).text()).toBe("new picture");
    await expect(storage.head(other.url)).rejects.toMatchObject({ code: "not-found" });
  });
});

it("chooses a free name when a public folder remains or another tab reserves a source folder", async () => {
  const { open, storage, wrap } = await setup();
  const publicRoot = await storage.create(storage.root, null, {
    name: "public",
    kind: "container",
  });
  const sites = await storage.create(publicRoot.url, null, { name: "sites", kind: "container" });
  const old = await storage.create(sites.url, null, { name: "orchard", kind: "container" });
  const note = await storage.create(old.url, "Private note", {
    name: "note.txt",
    contentType: "text/plain",
  });
  const partial = open(
    wrap({
      async *listAll(url, options) {
        for await (const item of storage.listAll(url, options))
          if (item.url !== old.url) yield item;
      },
    }),
  );
  const fresh = await partial.createSite("orchard", siteData);
  expect(fresh.url).not.toContain("/orchard/");
  expect((await storage.head(note.url)).etag).toBe(note.etag);
  // If neither listing can confirm a free address, stop before writing.
  await storage.create(sites.url, null, { name: "orchard-3", kind: "container" });
  const stale = open(
    wrap({
      async *listAll(url, options) {
        if (url !== sites.url) yield* storage.listAll(url, options);
      },
    }),
  );
  await expect(stale.createSite("orchard", siteData)).rejects.toThrow(/another tab/);
  let taken: string | undefined;
  const racing = open(
    wrap({
      async create(parent, body, options) {
        if (options?.name === "field" && !taken)
          taken = (await storage.create(parent, body, options)).url;
        return storage.create(parent, body, options);
      },
    }),
  );
  const other = await racing.createSite("field", siteData);
  expect(other.url).not.toContain("/field/");
  expect(taken).toBeDefined();
  await expect(storage.head(`${taken}site.ttl`)).rejects.toMatchObject({ code: "not-found" });
});

it("also reserves a new name when the listing omits a private folder", async () => {
  const { site, open, storage, wrap } = await setup();
  const root = new URL("./", site.url).href;
  const folder = new URL("../", site.url).href;
  const incomplete = open(
    wrap({
      async *listAll(url, options) {
        for await (const item of storage.listAll(url, options))
          if (url !== folder || item.url !== root) yield item;
      },
    }),
  );
  const made = await incomplete.createSite("garden", siteData);
  expect(made.url).not.toBe(site.url);
  expect((await storage.head(site.url)).etag).toBe(site.etag);
});

it("finishes a claimed page deletion while keeping and reporting a later edit", async () => {
  const { repo, site, page, picture, storage, open, warning, wrap } = await setup();
  const gone = await repo.trashPage(site, page);
  const cut = open(
    wrap({
      async delete(url, options) {
        if (url === picture) throw new Error("Offline");
        return storage.delete(url, options);
      },
    }),
  );
  await expect(cut.deletePage(site, gone.page)).rejects.toThrow("Offline");
  const folder = await storage.create(new URL("./", site.url).href, null, {
    name: "changes",
    kind: "container",
  });
  const words = await serializePage(`${folder.url}one.ttl`, { ...pageData, body: "Later words" });
  const later = await storage.create(folder.url, words, {
    name: "one.ttl",
    contentType: "text/turtle",
  });
  const [pending] = (await repo.listPages(site)).trash;
  expect(pending?.erasing).toBe(true);
  await open().deletePage(site, pending as StoredPage);
  expect(await (await storage.read(later.url)).text()).toBe(words);
  expect(warning).toHaveBeenCalledWith(expect.stringContaining(later.url));
  expect((await repo.listPages(site)).trash).toEqual([]);
});

it("keeps replacements through a second attempt to finish deleting", async () => {
  const { repo, site, page, picture, replace, storage, open, warning, version, wrap } =
    await setup();
  const gone = await repo.trashPage(site, page);
  const cut = open(
    wrap({
      async delete(url, options) {
        if (url === picture) throw new Error("Offline");
        return storage.delete(url, options);
      },
    }),
  );
  await expect(cut.deletePage(site, gone.page)).rejects.toThrow("Offline");
  const replacement = await replace();
  const changed = await editSourceDirectly(storage, version, {
    ...page.data,
    body: "Another draft",
  });
  const [pending] = (await repo.listPages(site)).trash;
  expect(pending?.erasing).toBe(true);
  await open().deletePage(site, pending as StoredPage);
  for (const file of [replacement, changed]) {
    expect((await storage.head(file.url)).etag).toBe(file.etag);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(file.url));
  }
});

it("keeps dependent files when an older deletion has no record of their versions", async () => {
  const { repo, site, page, picture, storage, warning, version } = await setup();
  const gone = await editSourceDirectly(storage, page, { ...page.data, deleted: at });
  await repo.deletePage(site, gone);
  for (const url of [picture, version.url]) {
    expect(await storage.head(url)).toBeDefined();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(url));
  }
});

it("retains a picture when the storage cannot confirm its version at deletion", async () => {
  const { site, page, picture, storage, open, warning, wrap } = await setup();
  const repo = open(
    wrap({
      async head(url, options) {
        const file = await storage.head(url, options);
        return url === picture ? { ...file, etag: null } : file;
      },
    }),
  );
  const gone = await repo.trashPage(site, page);
  await open().deletePage(site, gone.page);
  expect(await storage.head(picture)).toBeDefined();
  expect(warning).toHaveBeenCalledWith(expect.stringContaining(picture));
});

it("uses only the receipt on the selected version of the source", async () => {
  const { site, page, picture, storage, repo, open, wrap } = await setup();
  const gone = await repo.trashPage(site, page);
  const other = open(
    wrap({
      async read(url, options) {
        const file = await storage.read(url, options);
        return { ...file, etag: '"new"' };
      },
    }),
  );
  await expect(other.deletePage(site, gone.page)).rejects.toThrow(/another tab/);
  expect((await storage.head(page.url)).etag).toBe(gone.page.etag);
  expect(await storage.head(picture)).toBeDefined();
});

it("keeps new pictures and changed private edits across an interrupted site deletion", async () => {
  const { site, page, storage, repo, open, wrap, warning, picture } = await setup();
  const live = await repo.publish(site, page, page.data, true);
  const changed = await repo.saveChanges(live.site, live.page, {
    ...page.data,
    body: "Private",
    modified: new Date(+at + 1),
  });
  const gone = await repo.trashSite(live.site);
  const cut = open(
    wrap({
      async delete(url, options) {
        if (url === changed.changes?.url) throw new Error("Offline");
        return storage.delete(url, options);
      },
    }),
  );
  await expect(cut.deleteSite(gone.site)).rejects.toThrow(/finish/);
  const later = await editSourceDirectly(storage, changed.changes as StoredPage, {
    ...page.data,
    body: "Later",
  });
  const added = await storage.create(new URL("./", picture).href, "new", {
    name: "11111111-1111-1111-1111-111111111111.png",
    contentType: "image/png",
  });
  const [pending] = (await repo.listSites()).trash;
  expect(pending?.erasing).toBe(true);
  await open().deleteSite(pending as StoredSite);
  for (const file of [later, added]) {
    expect((await storage.head(file.url)).etag).toBe(file.etag);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(file.url));
  }
  expect(await storage.head(picture)).toBeDefined();
});

describe("storage time on an unchanged deletion", () => {
  const day = 86_400_000;
  it.each([
    "page",
    "site",
  ])("keeps a full month for a %s when only HEAD dates the save", async (item) => {
    const { repo, site, page, storage, wrap, fetch } = await setup();
    const savedAt = new Date("2026-12-22T00:00:00Z");
    let now = +savedAt;
    vi.useFakeTimers({ now: now - 31 * day, toFake: ["Date"] });
    const record = await (async () => {
      try {
        return item === "page"
          ? (await repo.trashPage(site, page)).page
          : (await repo.trashSite(site)).site;
      } finally {
        vi.useRealTimers();
      }
    })();
    const write = vi.fn(storage.write);
    const later = publishRepository(
      wrap({
        write,
        async head(url, options) {
          return { ...(await storage.head(url, options)), lastModified: savedAt };
        },
      }),
      async (url, options) => {
        const res = await fetch(url, options);
        res.headers.set("date", new Date(now).toUTCString());
        return res;
      },
      owner,
    );
    expect((await later.expired(record)).over).toBe(false);
    now += 30 * day - 1000;
    expect((await later.expired(record)).over).toBe(false);
    now += 1000;
    expect(await later.expired(record)).toEqual({ record, over: true });
    expect(write).not.toHaveBeenCalled();
    expect((await storage.head(record.url)).etag).toBe(record.etag);
  });

  it("waits for both a storage save date and the current storage time", async () => {
    const { repo, site, storage, wrap, open } = await setup();
    const { site: gone } = await repo.trashSite(site);
    const later = new Date(Number(gone.data.deleted) + 31 * day);
    const noClock = open(
      wrap({
        async head(url, options) {
          return { ...(await storage.head(url, options)), lastModified: later };
        },
      }),
    );
    expect(await noClock.expired(gone)).toEqual({ record: gone, over: false });
    expect(await repo.expired(gone)).toEqual({ record: gone, over: false });
    expect((await storage.head(site.url)).etag).toBe(gone.etag);
  });

  it("checks the version of the storage save date before starting the clock", async () => {
    const { repo, site, storage, wrap, open } = await setup();
    const { site: gone } = await repo.trashSite(site);
    const changed = open(
      wrap({
        async head(url, options) {
          return { ...(await storage.head(url, options)), lastModified: at, etag: '"other"' };
        },
      }),
    );
    await expect(changed.expired(gone)).rejects.toThrow(/another tab/);
    expect((await storage.head(site.url)).etag).toBe(gone.etag);
  });
});

it("stops before moving a page to Trash when a picture version cannot be checked", async () => {
  const { site, page, picture, storage, open, wrap } = await setup();
  const offline = open(
    wrap({
      async head(url, options) {
        if (url === picture) throw new Error("Offline");
        return storage.head(url, options);
      },
    }),
  );
  await expect(offline.trashPage(site, page)).rejects.toThrow("Offline");
  expect((await storage.head(page.url)).etag).toBe(page.etag);
  expect(await storage.head(picture)).toBeDefined();
});

it("continues when another tab already removed the empty public page folder", async () => {
  const { site, page, repo, storage, open, wrap } = await setup();
  const live = await repo.publish(site, page, page.data, true);
  const directory = `${repo.publicUrl(live.site)}${page.data.slug}/`;
  let removed = false;
  const concurrent = open(
    wrap({
      async delete(url, options) {
        if (url === directory) {
          await storage.delete(url, options);
          removed = true;
        }
        return storage.delete(url, options);
      },
    }),
  );
  const gone = await concurrent.trashPage(live.site, live.page);
  expect(removed).toBe(true);
  expect(gone.page.data.deleted).toBeDefined();
});
