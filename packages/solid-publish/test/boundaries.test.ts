// AUTHORED-BY GPT-6.3 Astra
import { checkOwnerOnly } from "@jeswr/pod-access";
import { readGrants, setGrants } from "@jeswr/pod-access/roles";
import { describe, expect, it, vi } from "vitest";
import {
  publishRepository,
  RetainedFilesError,
  serializePage,
  serializeSite,
} from "../src/index.js";
import { at, filesUnder, owner, pageData, podFixture, root, siteData } from "./fixtures.js";

async function ready(model: "wac" | "acp" = "wac") {
  const pod = await podFixture(owner, model);
  const warning = vi.fn();
  const repo = publishRepository(pod.storage, pod.fetch, owner, warning);
  const site = await repo.createSite("notes", siteData);
  const first = await repo.createPage(site, "one", pageData);
  const draft = await repo.createPage(site, "two", { ...pageData, slug: "second" });
  const { site: live, page } = await repo.publish(site, first, first.data, true);
  const folder = repo.publicUrl(live);
  return { ...pod, repo, warning, live, page, draft, folder };
}

describe("only a live site can be edited", () => {
  it("keeps everything in Trash unchanged across open tabs", async () => {
    const { repo, live, page, draft } = await ready();
    const edit = { ...page.data, body: "More", modified: new Date(Number(at) + 1000) };
    const changed = await repo.saveChanges(live, page, edit);
    const gone = await repo.trashSite(live);
    const before = await repo.listPages(gone.site);
    for (const work of [
      () => repo.createPage(live, "new", { ...pageData, slug: "new" }),
      () => repo.savePage(live, draft, { ...draft.data, title: "New" }),
      () => repo.saveChanges(live, changed, { ...edit, body: "Other" }),
      () => repo.discardChanges(live, changed),
      () => repo.addPicture(live, new Blob(["picture"], { type: "image/png" })),
      () => repo.trashPage(live, draft),
      () => repo.deletePage(live, draft),
    ])
      await expect(work()).rejects.toThrow(/Trash|changed/);
    expect(await repo.listPages(gone.site)).toEqual(before);
  });

  it("reserves deletion dates for taking a site or page down", async () => {
    const { repo, live, page, draft } = await ready();
    for (const work of [
      () => repo.saveSite(live, { ...siteData, deleted: at }),
      () => repo.createSite("other", { ...siteData, deleted: at }),
      () => repo.createPage(live, "new", { ...pageData, slug: "new", deleted: at }),
      () => repo.publish(live, page, { ...page.data, deleted: at }, true),
      () => repo.saveChanges(live, page, { ...page.data, deleted: at }),
      () => repo.restoreSite(live),
      () => repo.restorePage(live, draft),
    ])
      await expect(work()).rejects.toThrow(/Trash/);
  });

  it("undo applies to the same deletion and the same private edits", async () => {
    const { repo, live, page, storage } = await ready();
    const changed = await repo.saveChanges(live, page, {
      ...page.data,
      body: "More",
      modified: new Date(Number(at) + 1000),
    });
    const gone = await repo.trashPage(live, changed);
    const restored = await repo.restorePage(gone.site, gone.page);
    const edited = await repo.savePage(gone.site, restored, { ...restored.data, body: "Other" });
    await expect(repo.undoTrashPage(gone.site, gone.page, gone.was)).rejects.toThrow();
    await expect(storage.head(changed.changes?.url as string)).rejects.toMatchObject({
      code: "not-found",
    });
    expect((await repo.listPages(gone.site)).items).toContainEqual(edited);
  });
});

describe("the site folder bounds permanent deletion", () => {
  it("keeps documents outside the page model and other sites' files", async () => {
    const pod = await ready();
    const { repo, live, storage } = pod;
    const other = await repo.createSite("other", siteData);
    const keep = await repo.createPage(other, "one", pageData);
    const folder = new URL("pages/", live.url).href;
    const extra = await storage.create(folder, "mine", {
      name: "notes.ttl",
      contentType: "text/plain",
    });
    const site = (await repo.trashSite(live)).site;
    const misleading = publishRepository(
      pod.wrap({
        async *listAll(url, options) {
          yield* storage.listAll(url, options);
          if (url === folder) yield* storage.listAll(new URL("pages/", other.url).href, options);
        },
      }),
      pod.fetch,
      owner,
    );
    await misleading.deleteSite(site);
    expect(await (await storage.read(extra.url)).text()).toBe("mine");
    expect((await repo.listPages(other)).items).toEqual([keep]);
    expect(await storage.head(other.url)).toBeDefined();
  });

  it("keeps a separate website at a neighbouring address", async () => {
    const pod = await ready();
    const { repo, live, folder, storage } = pod;
    const sub = await storage.create(folder, null, { kind: "container", name: "other" });
    const extra = await storage.create(sub.url, "another site", {
      name: "index.html",
      contentType: "text/html",
    });
    await repo.deleteSite((await repo.trashSite(live)).site);
    expect(await (await storage.read(extra.url)).text()).toBe("another site");
  });

  it("takes down a published address even when a folder listing omits it", async () => {
    const pod = await ready();
    const { live, folder, storage } = pod;
    const blind = publishRepository(
      pod.wrap({
        async *listAll(url, options) {
          if (url !== folder) yield* storage.listAll(url, options);
        },
      }),
      pod.fetch,
      owner,
    );
    const { site } = await blind.trashSite(live);
    expect(site.data.deleted).toBeDefined();
    await expect(storage.head(`${folder}${pageData.slug}/index.html`)).rejects.toMatchObject({
      code: "not-found",
    });
  });
});

describe.each(["wac", "acp"] as const)("readers on %s", (model) => {
  it("keeps extra files private when the site is opened again", async () => {
    const pod = await ready(model);
    const { repo, live, storage, folder, fetch } = pod;
    const options = { fetch, webId: owner, root, model, kind: "folder" as const };
    const expected = await readGrants(folder, options);
    const only = expected.grants.filter(({ agent }) => agent.type === "webid");
    expect(
      (await setGrants([folder], only, { ...options, expected, ownOnly: true })).failed,
    ).toEqual([]);
    const extra = await storage.create(folder, "private", {
      name: "notes.txt",
      contentType: "text/plain",
    });
    await expect(repo.refreshPublic(live, true)).rejects.toBeInstanceOf(RetainedFilesError);
    expect(
      (await checkOwnerOnly({ storage, ownerWebId: owner, url: extra.url, acpDialect: "css" }))
        .private,
    ).toBe(true);
    const before = await filesUnder(pod, folder);
    await repo.refreshPublic(live);
    expect(await filesUnder(pod, folder)).toEqual(before);
  });
});

it("retains unrecognised changes when a page is edited or deleted", async () => {
  const { repo, storage, live, page } = await ready();
  const folder = await storage.create(new URL("./", live.url).href, null, {
    kind: "container",
    name: "changes",
  });
  const text = await serializeSite(new URL("one.ttl", folder.url).href, siteData);
  const left = await storage.create(folder.url, text, {
    name: "one.ttl",
    contentType: "text/turtle",
  });
  await expect(repo.saveChanges(live, page, { ...page.data, body: "New" })).rejects.toThrow();
  expect(await (await storage.read(left.url)).text()).toBe(text);
  await repo.deletePage(live, page);
  expect(await (await storage.read(left.url)).text()).toBe(text);
});

it("checks a page is still deleted before undo writes its unpublished changes", async () => {
  const { repo, storage, live, page } = await ready();
  const changed = await repo.saveChanges(live, page, {
    ...page.data,
    body: "More",
    modified: new Date(Number(at) + 1000),
  });
  const gone = await repo.trashPage(live, changed);
  const back = await repo.restorePage(gone.site, gone.page);
  const other = await repo.publish(gone.site, back, { ...back.data, slug: "somewhere" }, true);
  const next = await repo.saveChanges(other.site, other.page, {
    ...back.data,
    body: "Keep these words",
    modified: new Date(Number(at) + 2000),
  });
  const url = next.changes?.url as string;
  const text = await (await storage.read(url)).text();
  await expect(repo.undoTrashPage(other.site, gone.page, gone.was)).rejects.toThrow();
  expect(await (await storage.read(url)).text()).toBe(text);
});

it("rechecks a closed folder before making its pages readable again", async () => {
  const { repo, live, storage, folder, fetch } = await ready();
  const options = { fetch, webId: owner, root, model: "wac" as const, kind: "folder" as const };
  const expected = await readGrants(folder, options);
  const only = expected.grants.filter(({ agent }) => agent.type === "webid");
  expect((await setGrants([folder], only, { ...options, expected, ownOnly: true })).failed).toEqual(
    [],
  );
  const extra = await storage.create(`${folder}${pageData.slug}/`, "private", {
    name: "notes.txt",
    contentType: "text/plain",
  });
  await expect(repo.refreshPublic(live, true)).rejects.toBeInstanceOf(RetainedFilesError);
  expect((await checkOwnerOnly({ storage, ownerWebId: owner, url: extra.url })).private).toBe(true);
});

it("respects a change of access while an update is being written", async () => {
  const pod = await ready();
  const { live, storage, folder, fetch } = pod;
  const options = { fetch, webId: owner, root, model: "wac" as const, kind: "folder" as const };
  const expected = await readGrants(folder, options);
  const only = expected.grants.filter(({ agent }) => agent.type === "webid");
  let closed = false;
  const racing = publishRepository(
    pod.wrap({
      write: async (url, body, opts) => {
        if (url === `${folder}feed.xml`) {
          expect(
            (await setGrants([folder], only, { ...options, expected, ownOnly: true })).failed,
          ).toEqual([]);
          closed = true;
        }
        return storage.write(url, body, opts);
      },
    }),
    fetch,
    owner,
  );
  const updated = await racing.refreshPublic(live);
  expect(closed).toBe(true);
  expect(await racing.isClosed(updated)).toBe(true);
});

it("reserves the site for permanent deletion before removing its first source", async () => {
  const pod = await ready();
  const { repo, live, page, storage } = pod;
  const { site } = await repo.trashSite(live);
  let raced = false;
  const interrupted = publishRepository(
    pod.wrap({
      async delete(url, options) {
        if (url === page.url) {
          raced = true;
          await expect(repo.restoreSite(site)).rejects.toThrow();
          throw new Error("Offline");
        }
        return storage.delete(url, options);
      },
    }),
    pod.fetch,
    owner,
  );
  await expect(interrupted.deleteSite(site)).rejects.toThrow(/didn't finish/);
  expect(raced).toBe(true);
  const [pending] = (await repo.listSites()).trash;
  expect(pending).toMatchObject({ erasing: true, data: site.data });
  if (!pending) throw new Error("Expected a deletion in progress");
  await expect(repo.restoreSite(pending)).rejects.toThrow(/deletion/);
  await repo.deleteSite(pending);
  expect((await repo.listSites()).trash).toEqual([]);
  await expect(storage.head(page.url)).rejects.toMatchObject({ code: "not-found" });
});

it("keeps a full month from the storage's deletion date when a device was behind", async () => {
  const pod = await ready();
  const gone = await pod.repo.trashSite(pod.live);
  const deleted = Number(gone.site.data.deleted);
  const day = 86_400_000;
  let now = deleted + 40 * day;
  const savedAt = new Date(now);
  const skewed = publishRepository(
    pod.wrap({
      async read(url, options) {
        return { ...(await pod.storage.read(url, options)), lastModified: savedAt };
      },
      async head(url, options) {
        return { ...(await pod.storage.head(url, options)), lastModified: new Date(now) };
      },
    }),
    async (input, init) => {
      const res = await pod.fetch(input, init);
      res.headers.set("date", new Date(now).toUTCString());
      return res;
    },
    owner,
  );
  const check = await skewed.expired(gone.site);
  expect(check.over).toBe(false);
  now += 31 * day;
  expect((await skewed.expired(check.record)).over).toBe(true);
});

it("limits retention checks to a known site or page address", async () => {
  const pod = await ready();
  const gone = await pod.repo.trashSite(pod.live);
  const file = await pod.storage.create(root, "personal", {
    name: "mine.ttl",
    contentType: "text/plain",
  });
  await expect(
    pod.repo.expired({ ...gone.site, url: file.url, etag: file.etag as string }),
  ).rejects.toThrow();
  expect((await pod.storage.head(file.url)).etag).toBe(file.etag);
});

it("leaves the address alone once a deleted site has given it up", async () => {
  const { repo, live, storage, folder } = await ready();
  const { site } = await repo.trashSite(live);
  const file = await storage.create(folder, "replacement", {
    name: "index.html",
    contentType: "text/html",
  });
  await repo.deleteSite(site);
  expect(await (await storage.read(file.url)).text()).toBe("replacement");
});

it("keeps an independent home page and feed in the public folder", async () => {
  const { repo, live, storage, folder } = await ready();
  for (const name of ["index.html", "feed.xml"]) {
    const url = folder + name;
    await storage.write(url, "written elsewhere", {
      ifMatch: (await storage.head(url)).etag as string,
      contentType: "text/plain",
    });
  }
  const { site } = await repo.trashSite(live);
  for (const name of ["index.html", "feed.xml"])
    expect(await (await storage.read(folder + name)).text()).toBe("written elsewhere");
  const back = await repo.restoreSite(site);
  await expect(repo.refreshPublic(back, true)).rejects.toBeInstanceOf(RetainedFilesError);
});

it("limits a site deletion to recognised public page folders", async () => {
  const { repo, live, storage, folder } = await ready();
  const neighbour = await storage.create(folder, null, { name: "records", kind: "container" });
  const file = await storage.create(neighbour.url, "mine", {
    name: "2986643a-7179-48f8-b4f2-f3953ca732da.png",
    contentType: "image/png",
  });
  const gone = await repo.trashSite(live);
  await repo.deleteSite(gone.site);
  expect(await (await storage.read(file.url)).text()).toBe("mine");
});

it.each([
  "wac",
  "acp",
] as const)("checks private sources before reporting a deletion on %s", async (model) => {
  const { fetch, storage, repo, live, draft } = await ready(model);
  const options = { fetch, webId: owner, root, model, kind: "resource" as const };
  const expected = await readGrants(draft.url, options);
  const shared = [
    ...expected.grants.filter(({ agent }) => agent.type === "webid"),
    {
      agent: { type: "public" as const },
      role: "viewer" as const,
      source: "",
      inherited: false,
    },
  ];
  expect(
    (await setGrants([draft.url], shared, { ...options, expected, ownOnly: true })).failed,
  ).toEqual([]);
  await expect(repo.trashPage(live, draft)).rejects.toThrow();
  await expect(repo.trashSite(live)).rejects.toThrow();
  expect((await repo.listSites()).trash).toEqual([]);
  expect(await storage.head(draft.url)).toBeDefined();
});

it("allows an interrupted Undo to reuse its own unpublished words", async () => {
  const pod = await ready();
  const { repo, live, draft, page, storage } = pod;
  const changed = await repo.saveChanges(live, page, {
    ...page.data,
    body: "Unpublished",
    modified: new Date(+at + 3000),
  });
  const gone = await repo.trashPage(live, changed);
  await expect(
    repo.undoTrashPage(gone.site, gone.page, { ...gone.was, page: draft }),
  ).rejects.toThrow();
  const interrupted = publishRepository(
    pod.wrap({
      async write(url, body, options) {
        if (url === page.url) throw new Error("Offline");
        return storage.write(url, body, options);
      },
    }),
    pod.fetch,
    owner,
  );
  await expect(interrupted.undoTrashPage(gone.site, gone.page, gone.was)).rejects.toThrow(
    "Offline",
  );
  const back = await repo.undoTrashPage(gone.site, gone.page, gone.was);
  expect(back.page.changes?.data.body).toBe("Unpublished");
  expect(back.page.data.body).toBe(page.data.body);
});

it("keeps edits made after a deletion alongside the entry in Trash", async () => {
  const pod = await ready();
  const { repo, live, page, storage } = pod;
  const changed = await repo.saveChanges(live, page, {
    ...page.data,
    body: "Unpublished",
    modified: new Date(+at + 3000),
  });
  const gone = await repo.trashPage(live, changed);
  const other = {
    ...page.data,
    status: "draft" as const,
    body: "More words",
    modified: new Date(+at + 6000),
  };
  const url = changed.changes?.url as string;
  const body = await serializePage(url, other);
  await storage.create(new URL("./", url).href, body, {
    name: "one.ttl",
    contentType: "text/turtle",
  });
  await expect(repo.undoTrashPage(gone.site, gone.page, gone.was)).rejects.toThrow(/another tab/);
  await expect(repo.deletePage(gone.site, gone.page)).rejects.toThrow(/another tab/);
  expect(await (await storage.read(url)).text()).toBe(body);
});

it("postpones automatic deletion when the storage time is unavailable", async () => {
  const pod = await ready();
  const site = (await pod.repo.trashSite(pod.live)).site;
  const uncertain = publishRepository(
    pod.wrap({
      async read(url, options) {
        return { ...(await pod.storage.read(url, options)), lastModified: at };
      },
    }),
    pod.fetch,
    owner,
  );
  expect(await uncertain.expired(site)).toEqual({ record: site, over: false });
});

describe("only generated copies belong to a page", () => {
  it("keeps independent files at a published page's address during deletion", async () => {
    const { repo, live, page, folder, storage } = await ready();
    const directory = `${folder + page.data.slug}/`;
    const index = `${directory}index.html`;
    await storage.write(index, "A separate page", {
      contentType: "text/html",
      ifMatch: (await storage.head(index)).etag as string,
    });
    const photo = await storage.create(directory, "A separate picture", {
      name: "2986643a-7179-48f8-b4f2-f3953ca732da.png",
      contentType: "image/png",
    });
    const gone = await repo.trashSite(live);
    await repo.deleteSite(gone.site);
    expect(await (await storage.read(index)).text()).toBe("A separate page");
    expect(await (await storage.read(photo.url)).text()).toBe("A separate picture");
    for (const url of [index, photo.url])
      expect((await checkOwnerOnly({ storage, ownerWebId: owner, url })).private).toBe(true);
  });

  it("takes down the published pages and leaves the address of a draft alone", async () => {
    const { repo, live, draft, page, folder, storage } = await ready();
    const dir = await storage.create(folder, null, { kind: "container", name: draft.data.slug });
    const independent = await storage.create(dir.url, "Independent", {
      name: "index.html",
      contentType: "text/html",
    });
    const original = await storage.head(independent.url);
    const gone = await repo.trashSite(live);
    await expect(storage.head(`${folder}${page.data.slug}/index.html`)).rejects.toMatchObject({
      code: "not-found",
    });
    expect((await storage.head(independent.url)).etag).toBe(original.etag);
    const back = await repo.restoreSite(gone.site);
    expect((await repo.listPages(back)).items).toContainEqual(draft);
    expect(back.data.publicUrl).toBeUndefined();
  });

  it("keeps an unrelated page that happens to have the same address as a draft", async () => {
    const { repo, live, draft, folder, storage } = await ready();
    const directory = await storage.create(folder, null, {
      name: draft.data.slug,
      kind: "container",
    });
    const independent = await storage.create(directory.url, "Own work", {
      name: "index.html",
      contentType: "text/html",
    });
    await repo.trashPage(live, draft);
    expect(await (await storage.read(independent.url)).text()).toBe("Own work");
  });

  it("leaves an independently replaced page and its version intact during refresh", async () => {
    const { repo, live, page, folder, storage } = await ready();
    const index = `${folder + page.data.slug}/index.html`;
    await storage.write(index, "Other work", {
      contentType: "text/html",
      ifMatch: (await storage.head(index)).etag as string,
    });
    await expect(repo.refreshPublic(live)).rejects.toBeInstanceOf(RetainedFilesError);
    expect(await (await storage.read(index)).text()).toBe("Other work");
  });

  async function replacedPicture() {
    const { repo, live, page, folder, storage, fetch } = await ready();
    const image = await repo.addPicture(live, new Blob(["First"], { type: "image/png" }));
    const { site } = await repo.publish(live, page, { ...page.data, image }, false);
    const options = { fetch, webId: owner, root, model: "wac" as const, kind: "folder" as const };
    const expected = await readGrants(folder, options);
    const only = expected.grants.filter(({ agent }) => agent.type === "webid");
    expect(
      (await setGrants([folder], only, { ...options, expected, ownOnly: true })).failed,
    ).toEqual([]);
    const file = `${folder + page.data.slug}/${image.split("/").at(-1)}`;
    await storage.write(file, "Second", {
      contentType: "image/png",
      ifMatch: (await storage.head(file)).etag as string,
    });
    return { site, repo, storage, file };
  }

  it("checks the bytes of a previously published picture before reopening its folder", async () => {
    const { site, repo, storage, file } = await replacedPicture();
    await expect(repo.refreshPublic(site, true)).rejects.toBeInstanceOf(RetainedFilesError);
    expect(await repo.isClosed(site)).toBe(true);
    expect(await (await storage.read(file)).text()).toBe("Second");
  });

  it("leaves a privately replaced picture alone when a site goes to Trash", async () => {
    const { site, repo, storage, file } = await replacedPicture();
    const gone = await repo.trashSite(site);
    await repo.deleteSite(gone.site);
    expect(await (await storage.read(file)).text()).toBe("Second");
    expect((await checkOwnerOnly({ storage, ownerWebId: owner, url: file })).private).toBe(true);
  });
});

it("takes down an old publication at a former address while keeping unknown bytes for its owner", async () => {
  const pod = await ready();
  const { repo, page, draft, live, storage, fetch, folder } = pod;
  const other = await repo.publish(live, draft, draft.data, false);
  const back = await repo.unpublish(other.site, page);
  const place = await storage.create(folder, null, {
    kind: "container",
    name: back.page.data.slug,
  });
  const bytes = new Uint8Array([0, 255, 50, 20, 255]);
  const old = await storage.create(place.url, bytes, {
    name: "index.html",
    contentType: "text/html",
  });
  const warnings = vi.fn();
  const interrupted = publishRepository(
    pod.wrap({
      async create(parent, body, options) {
        const made = await storage.create(parent, body, options);
        if (options?.name?.endsWith(".bin")) throw new Error("offline");
        return made;
      },
    }),
    fetch,
    owner,
    warnings,
  );
  await expect(interrupted.trashPage(back.site, back.page)).rejects.toThrow("offline");
  expect(await (await storage.read(old.url)).bytes()).toEqual(bytes);
  const changed = publishRepository(
    pod.wrap({
      async read(url, options) {
        const file = await storage.read(url, options);
        return url.endsWith(".bin") ? { ...file, bytes: async () => new Uint8Array([1]) } : file;
      },
    }),
    fetch,
    owner,
  );
  await expect(changed.trashPage(back.site, back.page)).rejects.toThrow(/another tab/);
  expect(await (await storage.read(old.url)).bytes()).toEqual(bytes);
  const gone = await repo.trashPage(back.site, back.page);
  await expect(storage.head(place.url)).rejects.toMatchObject({ code: "not-found" });
  await repo.deletePage(gone.site, gone.page);
  const saved = [];
  for await (const entry of storage.listAll(new URL("./", live.url).href)) {
    if (!entry.url.endsWith(".bin")) continue;
    saved.push(entry.url);
    expect((await checkOwnerOnly({ storage, ownerWebId: owner, url: entry.url })).private).toBe(
      true,
    );
    expect(await (await storage.read(entry.url)).bytes()).toEqual(bytes);
  }
  expect(saved).toHaveLength(1);
  expect(pod.warning).toHaveBeenCalledWith(expect.stringContaining(saved[0] as string));
});

it("writes over only the same generated file that it checked", async () => {
  const pod = await ready();
  const { storage, fetch, folder, live } = pod;
  const feed = `${folder}feed.xml`;
  const content = `${await (await storage.read(feed)).text()}\n`;
  const racing = publishRepository(
    pod.wrap({
      async head(url, options) {
        const result = await storage.head(url, options);
        if (url === feed)
          await storage.write(url, content, {
            ifMatch: result.etag as string,
            contentType: "application/rss+xml",
          });
        return result;
      },
    }),
    fetch,
    owner,
  );
  await expect(racing.refreshPublic(live)).rejects.toThrow(/changed/);
  expect(await (await storage.read(feed)).text()).toBe(content);
});

it("only follows direct site folders and publication files while checking reader access", async () => {
  const { live, folder, storage, wrap, fetch } = await ready();
  const home = new URL("../", live.url).href;
  const reads: string[] = [];
  const other = "https://elsewhere.invalid/";
  const repo = publishRepository(
    wrap({
      async *listAll(url, options) {
        const metadata = { size: null, modified: null, contentType: null, types: [] };
        if (url === home) {
          yield { ...metadata, kind: "container", url: `${url}malformed` };
          yield* storage.listAll(url, options);
        } else if (url === folder) {
          yield { ...metadata, kind: "resource", url: `${other}feed.xml` };
          yield { ...metadata, kind: "container", url: other };
          yield { ...metadata, kind: "container", url: `${folder}extra/sub/` };
          yield { ...metadata, kind: "container", url: `${folder}extra` };
        }
      },
      async head(url, options) {
        reads.push(url);
        return storage.head(url, options);
      },
      async readRdf(url, options) {
        reads.push(url);
        return storage.readRdf(url, options);
      },
    }),
    fetch,
    owner,
  );
  expect((await repo.listSites()).items).toEqual([live]);
  const down = await repo.isDown(live);
  expect(reads.sort()).toEqual(
    [
      live.url,
      new URL("look.ttl", live.url).href,
      `${root}profile/card`,
      `${root}settings/prefs.ttl`,
      `${root}settings/privateTypeIndex.ttl`,
    ].sort(),
  );
  expect(down).toBe(true);
});

it("keeps a separate web page and feed even when they mention the site's feed address", async () => {
  const { repo, live, storage, folder } = await ready();
  const extra = await storage.create(folder, null, { name: "links", kind: "container" });
  const html = `<!doctype html><html lang="en"><body><a href="${folder}feed.xml">Read the news</a></body></html>`;
  const page = await storage.create(extra.url, html, {
    name: "index.html",
    contentType: "text/html",
  });
  const feed = `<?xml version="1.0"?><feed><atom:link href="${folder}feed.xml" rel="self"/></feed>`;
  await storage.write(`${folder}feed.xml`, feed, {
    ifMatch: (await storage.head(`${folder}feed.xml`)).etag as string,
    contentType: "application/xml",
  });
  const gone = await repo.trashSite(live);
  await repo.deleteSite(gone.site);
  expect(await (await storage.read(page.url)).text()).toBe(html);
  expect(await (await storage.read(`${folder}feed.xml`)).text()).toBe(feed);
});

it("checks the private picture type before a permanent deletion", async () => {
  const { repo, live, storage } = await ready();
  const picture = await repo.addPicture(live, new Blob(["First"], { type: "image/png" }));
  await storage.write(picture, "Something else", {
    ifMatch: (await storage.head(picture)).etag as string,
    contentType: "text/plain",
  });
  const gone = await repo.trashSite(live);
  await repo.deleteSite(gone.site);
  expect(await (await storage.read(picture)).text()).toBe("Something else");
});

it("takes down known pictures even when the listing omits the copies", async () => {
  const { repo, live, storage, page, folder, wrap, fetch } = await ready();
  const picture = await repo.addPicture(live, new Blob(["First"], { type: "image/png" }));
  const styled = await repo.saveLook(live, { picture, modified: at });
  const updated = await repo.publish(styled, page, { ...page.data, image: picture }, false);
  const name = picture.split("/").at(-1);
  const files = [`${folder}header-${name}`, `${folder}${page.data.slug}/${name}`];
  for (const file of files) expect(await storage.head(file)).toBeDefined();
  const abridged = publishRepository(
    wrap({
      async *listAll(url, options) {
        for await (const entry of storage.listAll(url, options))
          if (!files.includes(entry.url)) yield entry;
      },
    }),
    fetch,
    owner,
  );
  const gone = await abridged.trashSite(updated.site);
  expect(gone.site.data.deleted).toBeDefined();
  for (const file of files)
    await expect(storage.head(file)).rejects.toMatchObject({ code: "not-found" });
  expect(await storage.head(picture)).toBeDefined();
});

it("leaves a picture with an unknown content type untouched while rewriting a page", async () => {
  const { repo, live, page, folder, storage, wrap, fetch } = await ready();
  const image = await repo.addPicture(live, new Blob(["first"], { type: "image/png" }));
  const published = await repo.publish(live, page, { ...page.data, image }, false);
  const url = `${folder + page.data.slug}/${image.split("/").at(-1)}`;
  const before = await storage.head(url);
  const unknown = publishRepository(
    wrap({
      async read(at, options) {
        const read = await storage.read(at, options);
        return at === url ? { ...read, contentType: null } : read;
      },
    }),
    fetch,
    owner,
  );
  const updated = await unknown.saveSite(published.site, { ...published.site.data, name: "Fresh" });
  await expect(unknown.refreshPublic(updated)).rejects.toBeInstanceOf(RetainedFilesError);
  expect((await storage.head(url)).etag).toBe(before.etag);
});

it("keeps the site out of Trash until every public document has been checked", async () => {
  const { live, storage, wrap, fetch, folder, repo } = await ready();
  const offline = publishRepository(
    wrap({
      async read(url, options) {
        if (url === `${folder}feed.xml`) throw new Error("offline");
        return storage.read(url, options);
      },
    }),
    fetch,
    owner,
  );
  await expect(offline.trashSite(live)).rejects.toThrow(/didn't finish/);
  const current = await repo.listSites();
  expect(current.trash).toHaveLength(0);
  const saved = current.items[0];
  if (!saved) throw new Error("Expected the original site");
  await repo.trashSite(saved);
  expect((await repo.listSites()).trash).toHaveLength(1);
});

it("opens a new publication with an unreadable neighbour only after checking its own files", async () => {
  const { repo, storage } = await ready();
  const site = await repo.createSite("more", siteData);
  const page = await repo.createPage(site, "item", pageData);
  const file = await storage.create(new URL("pages/", site.url).href, "another document", {
    name: "other.ttl",
    contentType: "text/plain",
  });
  const live = await repo.publish(site, page, page.data, true);
  expect(live.site.data.publicUrl).toBe(repo.publicUrl(site));
  expect((await checkOwnerOnly({ storage, url: file.url, ownerWebId: owner })).private).toBe(true);
});
