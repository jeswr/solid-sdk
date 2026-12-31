// AUTHORED-BY GPT-6.3 Astra
import { checkOwnerOnly } from "@jeswr/pod-access";
import { readGrants, setGrants } from "@jeswr/pod-access/roles";
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import { publishRepository, type StoredPage } from "../src/index.js";
import { filesUnder, owner, pageData, podFixture, root, siteData } from "./fixtures.js";

async function setup() {
  const pod = await podFixture();
  const warning = vi.fn();
  const repo = publishRepository(pod.storage, pod.fetch, owner, warning, { keepVersions: true });
  const site = await repo.createSite("notes", siteData);
  const first = await repo.createPage(site, "first", pageData);
  const other = await repo.createPage(site, "first-copy", { ...pageData, slug: "other" });
  const folder = new URL("versions/", site.url).href;
  return { ...pod, pod, repo, site, first, other, folder, warning };
}
const next = (page: StoredPage, body: string) => ({
  ...(page.changes ?? page).data,
  modified: new Date(+(page.changes ?? page).data.modified + 60000),
  body,
});

describe("earlier versions", () => {
  it("keeps a writer's alternative privately without changing the current draft or publication", async () => {
    const { pod, site, first, repo, folder } = await setup();
    const writer = publishRepository(pod.storage, pod.fetch, owner);
    const local = next(first, "On the train");
    await writer.archiveDraft(site,first,local);
    await writer.archiveDraft(site,first,local);
    expect((await repo.listPages(site)).items).toContainEqual(first);
    const list = await repo.listVersions(site,first);
    expect(list.items.map(({data})=>data)).toEqual([local]);
    const live=await repo.publish(site,first,first.data,true);
    const edits=await repo.saveChanges(live.site,live.page,next(live.page,"At home"));
    const readers=await filesUnder(pod,repo.publicUrl(live.site));
    const alternative=next(edits,"On the bus");
    await writer.archiveDraft(live.site,edits,{...alternative,status:"published"});
    const saved=(await repo.listVersions(live.site,edits)).items[0];
    expect(saved?.data).toEqual(alternative);
    expect(saved?.url.startsWith(folder)).toBe(true);
    expect((await checkOwnerOnly({ storage: pod.storage, url:saved!.url,ownerWebId: owner })).private).toBe(true);
    expect((await repo.listPages(live.site)).items).toContainEqual(edits);
    expect(await filesUnder(pod,repo.publicUrl(live.site))).toEqual(readers);
  });

  it("checks both records, the site and Trash before keeping an alternative", async () => {
    const { repo, site, first } = await setup();
    const live=await repo.publish(site,first,first.data,true);
    const draft=next(live.page,"At home");
    const edits=await repo.saveChanges(live.site,live.page,draft);
    await expect(repo.archiveDraft(live.site,first,draft)).rejects.toThrow(/another tab/);
    await expect(repo.archiveDraft(live.site,live.page,draft)).rejects.toThrow(/another tab/);
    const later=await repo.saveChanges(live.site,edits,next(edits,"At work"));
    await expect(repo.archiveDraft(live.site,edits,draft)).rejects.toThrow(/another tab/);
    const elsewhere=await repo.createSite("elsewhere",siteData);
    await expect(repo.archiveDraft(elsewhere,later,draft)).rejects.toThrow(/outside/);
    const gone=await repo.trashPage(live.site,later);
    await expect(repo.archiveDraft(gone.site,gone.page,draft)).rejects.toThrow(/Trash/);
  });

  it("confirms the same writing is still current after keeping a recovery copy", async()=>{
    const { pod, storage, repo, site, first,folder }=await setup();
    const second=publishRepository(pod.wrap({
      async create(parent, body, options){
        const made=await storage.create(parent,body,options);
        if(parent===folder)await repo.savePage(site,first,next(first,"A later edit"));
        return made;
      }
    }),pod.fetch,owner);
    await expect(second.archiveDraft(site,first,next(first,"Local words"))).rejects.toThrow(/another tab/);
    expect((await repo.listVersions(site,first)).items[0]?.data.body).toBe("Local words");
    expect((await repo.listPages(site)).items.find(({url})=>url===first.url)?.data.body).toBe("A later edit");
  });

  it("needs the exact private copy back before an editor can move on", async()=>{
    const { pod, storage,site,first,folder }=await setup();
    const changed=publishRepository(pod.wrap({
      async create(parent,body,options){
        return storage.create(parent,parent===folder?"Other words":body,options);
      }
    }),pod.fetch,owner);
    await expect(changed.archiveDraft(site,first,next(first,"Local words"))).rejects.toThrow(/another tab/);
  });

  it("keeps replaced drafts privately, newest first, and leaves reordering out", async () => {
    const { pod, repo, site, first, other, folder } = await setup();
    expect(await repo.listVersions(site, first)).toEqual({ items: [], invalid: [] });
    const moved = await repo.savePage(site, first, { ...first.data, position: 3 });
    expect((await repo.listVersions(site, moved)).items).toEqual([]);
    const two = await repo.savePage(site, moved, next(moved, "Second"));
    const three = await repo.savePage(site, two, next(two, "Third"));
    const others = await repo.savePage(site, other, next(other, "Separate"));
    const again = publishRepository(pod.storage, pod.fetch, owner);
    const list = await again.listVersions(site, three);
    expect(list.items.map(({ data }) => data)).toEqual([two.data, moved.data]);
    expect((await again.listVersions(site, others)).items.map(({ data }) => data)).toEqual([
      other.data,
    ]);
    for (const { url } of list.items) {
      expect(url.startsWith(folder)).toBe(true);
      expect((await checkOwnerOnly({ storage: pod.storage, url, ownerWebId: owner })).private).toBe(
        true,
      );
    }
    const gone = await repo.trashPage(site, three);
    expect((await repo.listVersions(site, await repo.restorePage(site, gone.page))).items).toEqual(
      list.items,
    );
    const otherSite = await repo.createSite("elsewhere", siteData);
    await expect(repo.listVersions(otherSite, first)).rejects.toThrow(/outside/);
  });

  it("keeps published words and superseded private edits apart from what readers see", async () => {
    const { pod, repo, site, first } = await setup();
    const live = await repo.publish(site, first, first.data, true);
    const before = await filesUnder(pod, repo.publicUrl(site));
    const draft = await repo.saveChanges(live.site, live.page, next(live.page, "A private draft"));
    const later = await repo.saveChanges(live.site, draft, next(draft, "A later draft"));
    await repo.discardChanges(live.site, later);
    const list = await repo.listVersions(live.site, live.page);
    expect(list.items.map(({ data }) => data.body)).toEqual([
      "A later draft",
      "A private draft",
      first.data.body,
    ]);
    expect(list.items.map(({ data }) => data.status)).toEqual(["draft", "draft", "published"]);
    expect(await filesUnder(pod, repo.publicUrl(site))).toEqual(before);
  });

  it("can retry a lost reply without duplicating history or replacing newer words", async () => {
    const { repo, pod, site, first, folder, storage } = await setup();
    const fail = publishRepository(
      pod.wrap({
        async create(parent, body, options) {
          const saved = await storage.create(parent, body, options);
          if (parent === folder) throw new Error("Offline");
          return saved;
        },
      }),
      pod.fetch,
      owner,
      undefined,
      { keepVersions: true },
    );
    await expect(fail.savePage(site, first, next(first, "Two"))).rejects.toThrow();
    expect((await repo.listPages(site)).items).toContainEqual(first);
    const two = await repo.savePage(site, first, next(first, "Two"));
    await expect(repo.savePage(site, first, next(first, "Stale"))).rejects.toThrow();
    expect((await repo.listPages(site)).items).toContainEqual(two);
    expect((await repo.listVersions(site, two)).items).toHaveLength(1);
  });

  it("stops before saving words in a version folder shared elsewhere", async () => {
    const { repo, site, first, folder, fetch } = await setup();
    const two = await repo.savePage(site, first, next(first, "Two"));
    const options = { fetch, root, webId: owner, model: "wac" as const, kind: "folder" as const };
    const expected = await readGrants(folder, options);
    const grants = [
      ...expected.grants,
      { agent: { type: "public" as const }, role: "viewer" as const, source: "", inherited: false },
    ];
    expect(
      (await setGrants([folder], grants, { ...options, expected, ownOnly: true })).failed,
    ).toEqual([]);
    await expect(repo.savePage(site, two, next(two, "Third"))).rejects.toThrow(/owner-only/);
    expect((await repo.listPages(site)).items).toContainEqual(two);
    expect((await repo.listVersions(site, two)).items).toHaveLength(1);
  });

  it("keeps pictures in earlier drafts and deletes only this page's copies", async () => {
    const { repo, site, first, other, storage, folder } = await setup();
    const image = await repo.addPicture(site, new Blob(["data"], { type: "image/png" }));
    const withPic = await repo.savePage(site, first, { ...next(first, "Picture"), image });
    const noPic = await repo.savePage(site, withPic, next(withPic, "Words"));
    const cleared = await repo.savePage(site, noPic, {
      ...next(noPic, "Cleared"),
      image: undefined,
    });
    const also = await repo.savePage(site, other, { ...next(other, "Shared"), image });
    const gone = await repo.trashPage(site, also);
    await repo.deletePage(site, gone.page);
    expect(await storage.head(image)).toBeDefined();
    expect((await repo.listVersions(site, other)).items).toHaveLength(0);
    const extra = await storage.create(folder, "mine", {
      name: "notes.ttl",
      contentType: "text/plain",
    });
    const main = await repo.trashPage(site, cleared);
    await repo.deletePage(site, main.page);
    await expect(storage.head(image)).rejects.toMatchObject({ code: "not-found" });
    expect((await repo.listVersions(site, first)).items).toHaveLength(0);
    expect(await storage.head(extra.url)).toBeDefined();
  });

  it("keeps an entry to finish deleting after an interrupted picture removal", async () => {
    const { repo, pod, site, first, storage } = await setup();
    const image = await repo.addPicture(site, new Blob(["data"], { type: "image/png" }));
    const edit = await repo.savePage(site, first, { ...next(first, "Picture"), image });
    const gone = await repo.trashPage(site, edit);
    const fail = publishRepository(
      pod.wrap({
        async delete(url, options) {
          if (url === image) throw new Error("Offline");
          return storage.delete(url, options);
        },
      }),
      pod.fetch,
      owner,
      undefined,
      { keepVersions: true },
    );
    await expect(fail.deletePage(site, gone.page)).rejects.toThrow("Offline");
    const [pending] = (await repo.listPages(site)).trash;
    expect(pending?.erasing).toBe(true);
    await expect(repo.restorePage(site, pending as StoredPage)).rejects.toThrow(/deletion/);
    await repo.deletePage(site, pending as StoredPage);
    await expect(storage.head(image)).rejects.toMatchObject({ code: "not-found" });
  });

  it("deletes the site's versions while preserving other files and unreadable documents", async () => {
    const { repo, site, first, folder, storage, warning } = await setup();
    const two = await repo.savePage(site, first, next(first, "Two"));
    const three = await repo.savePage(site, two, next(two, "Three"));
    const list = await repo.listVersions(site, three);
    const old = list.items[1] as StoredPage;
    await storage.write(old.url, "not a page", { contentType: "text/plain", ifMatch: old.etag });
    const file = await storage.create(folder, "keep", {
      name: "notes.txt",
      contentType: "text/plain",
    });
    expect((await repo.listVersions(site, three)).invalid).toEqual([{ url: old.url }]);
    const trash = await repo.trashSite(site);
    await repo.deleteSite(trash.site);
    await expect(storage.head(list.items[0]?.url as string)).rejects.toMatchObject({
      code: "not-found",
    });
    expect(await storage.head(old.url)).toBeDefined();
    expect(await storage.head(file.url)).toBeDefined();
    expect(warning).toHaveBeenCalled();
  });
});

it("loads older versions in groups of twenty without reading any twice", async () => {
  const { repo, site, first } = await setup();
  let previous = first;
  for (let i = 1; i <= 22; i++)
    previous = await repo.savePage(site, previous, next(previous, `Version ${i}`));
  const front = await repo.listVersions(site, previous);
  expect(front.items).toHaveLength(20);
  expect(front.items[0]?.data.body).toBe("Version 21");
  expect(front.more).toBeDefined();
  const older = await repo.listVersions(site, previous, front.more);
  expect(older.items.map(({ data }) => data.body)).toEqual(["Version 1", first.data.body]);
  expect(older.more).toBeUndefined();
});

it("saves only when the exact earlier words are confirmed at the right address", async () => {
  const { pod, site, first, folder, storage } = await setup();
  let at = "";
  const wrong = publishRepository(
    pod.wrap({
      async create(parent, body, options) {
        const made = await storage.create(parent, body, options);
        if (parent !== folder) return made;
        at = made.url;
        return { ...made, url: new URL("other.ttl", parent).href };
      },
    }),
    pod.fetch,
    owner,
    undefined,
    { keepVersions: true },
  );
  await expect(wrong.savePage(site, first, next(first, "Two"))).rejects.toThrow(
    /different address/,
  );
  await storage.write(at, "a different file", {
    ifMatch: (await storage.head(at)).etag as string,
    contentType: "text/plain",
  });
  await expect(wrong.savePage(site, first, next(first, "Two"))).rejects.toThrow(/another tab/);
  expect((await wrong.listPages(site)).items).toContainEqual(first);
  await wrong.deletePage(site, first);
  expect(await (await storage.read(at)).text()).toBe("a different file");
});

it("keeps the previous publication on an update made in one step", async () => {
  const { repo, site, first } = await setup();
  const live = await repo.publish(site, first, first.data, true);
  const updated = await repo.publish(live.site, live.page, next(live.page, "Second edition"), true);
  expect(
    (await repo.listVersions(updated.site, updated.page)).items.map(({ data }) => data),
  ).toEqual([live.page.data]);
});

it("keeps the current page when a version cannot be saved", async () => {
  const { pod, storage, folder, site, first, repo } = await setup();
  const full = publishRepository(
    pod.wrap({
      async create(parent, body, options) {
        if (parent === folder)
          throw new StorageError("server", { url: parent, method: "PUT", status: 507 });
        return storage.create(parent, body, options);
      },
    }),
    pod.fetch,
    owner,
    undefined,
    { keepVersions: true },
  );
  await expect(full.savePage(site, first, next(first, "Next"))).rejects.toMatchObject({
    status: 507,
  });
  expect((await repo.listPages(site)).items).toContainEqual(first);
  const live = await repo.publish(site, first, first.data, true);
  expect(await repo.discardChanges(live.site, live.page)).toEqual(live.page);
});
