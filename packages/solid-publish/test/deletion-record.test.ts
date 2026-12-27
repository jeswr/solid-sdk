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
