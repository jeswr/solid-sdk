// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Deleting to the trash and back: what is public, and what is kept, wherever any of it stops.
import type { StorageClient } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import {
  erasedAfter,
  type PageData,
  type PublishRepository,
  publishRepository,
  type StoredPage,
  type StoredSite,
} from "../src/index.js";
import {
  at,
  editSourceDirectly,
  filesUnder,
  owner,
  type Pod,
  pageData,
  podFixture,
  root,
  siteData,
  stopping,
} from "./fixtures.js";

vi.setConfig({ testTimeout: 60_000 });
const later = new Date(at.getTime() + 60_000);
const png = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
const open = (pod: Pod, storage: StorageClient = pod.storage, fetch = pod.fetch) =>
  publishRepository(storage, fetch, owner, () => {});
const stoppingAfter = (pod: Pod, changes: number) => {
  const { storage, fetch } = stopping(pod, changes);
  return open(pod, storage, fetch);
};
/** Two published pages, or one, the first with a picture and private edits. */
async function published(alone = false) {
  const pod = await podFixture();
  const repo = open(pod);
  const site = await repo.createSite("field", siteData);
  const picture = await repo.addPicture(site, png());
  const first = await repo.createPage(site, "first", {
    ...pageData,
    body: `Secret words ![](${picture})`,
  });
  const second = await repo.createPage(site, "second", {
    ...pageData,
    slug: "second",
    position: 1,
  });
  const one = await repo.publish(site, first, first.data, true);
  const two = alone
    ? { site: one.site, page: second }
    : await repo.publish(one.site, second, second.data, false);
  const page = await repo.saveChanges(two.site, one.page, {
    ...one.page.data,
    body: "Edited since",
    slug: "new-address",
    modified: later,
  });
  return { ...pod, pod, repo, site: two.site, page, second: two.page, picture };
}
const publicFiles = async (pod: Pod) =>
  new Map([...(await filesUnder(pod, `${root}public/`))].filter(([url]) => !url.endsWith(".acl")));
const shown = async (pod: Pod) => [...(await publicFiles(pod)).values()].join();
/** What the app does by itself whenever Publish opens. */
async function reopen(repo: PublishRepository) {
  for (const site of (await repo.listSites()).items) {
    if (!site.data.publicUrl) continue;
    if (!(await repo.isCurrent(site, await repo.listPages(site)))) await repo.refreshPublic(site);
  }
}
const siteOf = async (repo: PublishRepository) => {
  const { items, trash } = await repo.listSites();
  return [...items, ...trash][0] as StoredSite;
};
const pageOf = async (repo: PublishRepository, site: StoredSite, id = "first") => {
  const { items, trash } = await repo.listPages(site);
  return [...items, ...trash].find((page) => page.url.endsWith(`/${id}.ttl`)) as StoredPage;
};
/** The owner makes the site private with another app. */
async function close(pod: Pod, site: StoredSite) {
  const acl = `${open(pod).publicUrl(site)}.acl`;
  await pod.storage.write(
    acl,
    `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#owner> a acl:Authorization; acl:agent <${owner}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.`,
    { ifMatch: (await pod.storage.head(acl)).etag as string, contentType: "text/turtle" },
  );
}

describe("a page in the trash", () => {
  it("is off the public site, with its newest words, and is left out of everything", async () => {
    const { pod, repo, site, page, picture } = await published();
    const { site: after, page: gone, was } = await repo.trashPage(site, page);
    expect(was).toEqual({ page, open: true });
    expect(gone.data).toMatchObject({ status: "draft", body: "Edited since", slug: "new-address" });
    expect(gone.data.deleted).toBeInstanceOf(Date);
    expect(await shown(pod)).not.toContain("Secret words");
    const listing = await repo.listPages(after);
    expect(listing.items.map(({ data }) => data.slug)).toEqual(["second"]);
    expect(listing.trash).toEqual([gone]);
    expect(await repo.isCurrent(after, listing)).toBe(true);
    // Its words and pictures are kept, and nothing publishes or changes it.
    expect(await pod.storage.head(picture)).toBeDefined();
    const { deleted: _deleted, ...data } = gone.data;
    for (const attempt of [
      () => repo.publish(after, gone, data, true),
      () => repo.publish(after, gone, data, "reopen"),
      () => repo.unpublish(after, gone),
      () => repo.savePage(after, gone, data),
      () => repo.savePage(after, { ...gone, data }, data),
      () => repo.savePage(after, { ...gone, data }, gone.data),
      () => repo.saveChanges(after, gone, data),
      () => repo.trashPage(after, gone),
    ])
      await expect(attempt()).rejects.toThrow(/in Trash/);
    await repo.refreshPublic(after);
    expect(await shown(pod)).not.toContain("Edited since");
  });
  it("comes back as a private draft, at another address if its own was taken", async () => {
    const { pod, repo, site, page } = await published();
    const { site: after, page: gone } = await repo.trashPage(site, page);
    const back = await repo.restorePage(after, gone);
    const { deleted: _deleted, ...data } = gone.data;
    expect(back.data).toEqual(data);
    expect(await shown(pod)).not.toContain("Edited since");
    const again = await repo.trashPage(after, back);
    expect(again.was).toEqual({ page: back, open: true });
    const taken = await repo.createPage(after, "third", { ...pageData, slug: "new-address" });
    const live = await repo.publish(after, taken, taken.data, false);
    await repo.saveChanges(live.site, live.page, {
      ...live.page.data,
      slug: "new-address-2",
      modified: later,
    });
    const { data: moved } = await repo.restorePage(live.site, again.page);
    expect(moved).toMatchObject({ slug: "new-address-3", status: "draft" });
  });
  it.each([
    true,
    false,
  ])("is as it was after Undo, unpublished changes and all (last page: %s)", async (alone) => {
    const { pod, repo, site, page, second } = await published(alone);
    const before = await publicFiles(pod);
    const gone = await repo.trashPage(site, page);
    expect((await publicFiles(pod)).size).toBe(alone ? 0 : 3);
    const back = await repo.undoTrashPage(gone.site, gone.page, gone.was);
    expect(back.page.data).toEqual(page.data);
    expect(back.page.changes?.data).toEqual(page.changes?.data);
    expect(await pageOf(repo, back.site)).toEqual(back.page);
    expect(await publicFiles(pod)).toEqual(before);
    // The changes that the page had left behind because deleting them failed are its own.
    const flaky = open(
      pod,
      pod.wrap({
        delete: async (url, options) => {
          if (url.includes("/changes/")) throw new Error("offline");
          return pod.storage.delete(url, options);
        },
      }),
    );
    const stuck = await flaky.trashPage(back.site, back.page);
    const whole = await repo.undoTrashPage(stuck.site, stuck.page, stuck.was);
    expect(whole.page.changes?.data).toEqual(page.changes?.data);
    // One without changes, and a draft.
    const plain = alone ? second : (await repo.unpublish(whole.site, second)).page;
    const site2 = await siteOf(repo);
    const drafted = await repo.trashPage(site2, plain);
    const draft = await repo.undoTrashPage(drafted.site, drafted.page, drafted.was);
    expect(draft.page.data).toEqual(plain.data);
    const live = await repo.publish(draft.site, draft.page, draft.page.data, false);
    const once = await repo.trashPage(live.site, live.page);
    const twice = await repo.undoTrashPage(once.site, once.page, once.was);
    expect(twice.page).toMatchObject({ data: live.page.data });
    expect(twice.page.changes).toBeUndefined();
  });
  it("comes back as a draft from Undo when its address has gone to another page", async () => {
    const { pod, repo, site, page } = await published();
    const gone = await repo.trashPage(site, page);
    await repo.createPage(gone.site, "third", pageData);
    const back = await repo.undoTrashPage(gone.site, gone.page, gone.was);
    expect(back.page.data).toMatchObject({ status: "draft", body: "Edited since" });
    expect(await shown(pod)).not.toContain("Edited since");
  });
  it.each([
    true,
    false,
  ])("never opens a site its owner had closed (last page: %s)", async (alone) => {
    const { pod, repo, site, page } = await published(alone);
    await close(pod, site);
    const gone = await repo.trashPage(site, page);
    expect(gone.was.open).toBe(false);
    const back = await repo.undoTrashPage(gone.site, gone.page, gone.was);
    expect(back.page.data.status).toBe("published");
    const access = await filesUnder(pod, `${root}public/sites/field/`);
    for (const [url, text] of access)
      if (url.endsWith(".acl")) expect(text).not.toContain("foaf/0.1/Agent");
    expect(back.site.data.publicUrl === undefined).toBe(alone);
  });
  it("is deleted for good with its pictures, unless it was restored somewhere else", async () => {
    const { pod, repo, site, page, picture } = await published();
    const { site: after, page: gone } = await repo.trashPage(site, page);
    const restored = await repo.restorePage(after, gone);
    await expect(repo.deletePage(after, gone)).rejects.toThrow(/another tab or on another device/);
    // A picture used by something in the trash is not deleted with another page.
    const user = await repo.createPage(after, "user", { ...pageData, image: picture });
    const kept = await repo.trashPage(after, user);
    const again = await repo.trashPage(after, {
      ...restored,
      data: { ...restored.data },
    });
    const words: PageData = { ...again.page.data, body: `![](${picture})` };
    const edited = await editSourceDirectly(pod.storage, again.page, words);
    await repo.deletePage(after, edited);
    expect(await pod.storage.head(picture)).toBeDefined();
    await repo.deletePage(after, kept.page);
    await expect(pod.storage.head(picture)).rejects.toMatchObject({ code: "not-found" });
    expect((await repo.listPages(after)).trash).toEqual([]);
  });
});

describe("a site in the trash", () => {
  it("is taken down whole and comes back closed, until its owner opens it again", async () => {
    const { pod, repo, site, picture } = await published();
    const before = await publicFiles(pod);
    const { site: gone, open: was } = await repo.trashSite(site);
    expect(was).toBe(true);
    expect((await publicFiles(pod)).size).toBe(0);
    const listing = await repo.listSites();
    expect(listing).toEqual({ items: [], invalid: [], trash: [gone] });
    expect(await pod.storage.head(picture)).toBeDefined();
    for (const attempt of [
      () => repo.saveSite(gone, siteData),
      () => repo.createPage(gone, "new", { ...pageData, slug: "new" }),
      () => repo.refreshPublic(gone, true),
      () => repo.trashSite(gone),
    ])
      await expect(attempt()).rejects.toThrow(/in Trash/);
    const page = await pageOf(repo, gone);
    await expect(repo.publish(gone, page, page.data, true)).rejects.toThrow(/in Trash/);

    const back = await repo.restoreSite(gone);
    expect(back.data).toEqual({ ...siteData });
    expect(await repo.isDown(back)).toBe(true);
    await reopen(repo);
    expect((await publicFiles(pod)).size).toBe(0);
    await expect(repo.refreshPublic(back)).rejects.toThrow(/Confirm/);
    const live = await repo.refreshPublic(back, true);
    expect(live.data.publicUrl).toBe(site.data.publicUrl);
    expect(await publicFiles(pod)).toEqual(before);
    expect((await pageOf(repo, live)).changes?.data.body).toBe("Edited since");
  });
  it("opens again with every page when one of them is published on purpose", async () => {
    const { pod, repo, site } = await published();
    const back = await repo.restoreSite((await repo.trashSite(site)).site);
    const page = await pageOf(repo, back);
    const words = { ...page.data, body: "Now", modified: new Date(later.getTime() + 1) };
    await repo.publish(back, page, words, "reopen");
    expect([...(await publicFiles(pod)).keys()].some((url) => url.includes("/second/"))).toBe(true);
    expect(await shown(pod)).toContain("Now");
  });
  it("is as it was after Undo, and a site that was private or closed stays so", async () => {
    const { pod, repo, site } = await published();
    const before = await publicFiles(pod);
    const gone = await repo.trashSite(site);
    const back = await repo.undoTrashSite(gone.site, gone.open);
    expect(back.data).toEqual(site.data);
    expect(await publicFiles(pod)).toEqual(before);
    await close(pod, back);
    const shut = await repo.trashSite(back);
    expect(shut.open).toBe(false);
    const closed = await repo.undoTrashSite(shut.site, shut.open);
    expect(closed.data.publicUrl).toBeUndefined();
    expect((await publicFiles(pod)).size).toBe(0);
    const empty = await repo.createSite("empty", siteData);
    const none = await repo.trashSite(empty);
    expect((await repo.undoTrashSite(none.site, true)).data).toEqual(siteData);
  });
  it("lists the last one deleted first, and is deleted for good with everything in it", async () => {
    const { pod, repo, site } = await published();
    const other = await repo.createSite("other", siteData);
    const one = await repo.trashSite(site);
    vi.useFakeTimers({ now: Date.now() + 1000, toFake: ["Date"] });
    const two = await repo.trashSite(other);
    vi.useRealTimers();
    expect((await repo.listSites()).trash).toEqual([two.site, one.site]);
    await repo.deleteSite(one.site);
    expect((await repo.listSites()).trash).toEqual([two.site]);
    const left = [...(await filesUnder(pod, `${root}publish/field/`)).keys()];
    expect(left.filter((url) => !url.endsWith(".acl"))).toEqual([]);
  });
  it("is down only when nothing is left for a reader to open", async () => {
    const { pod, repo, site } = await published();
    expect(await repo.isDown(site)).toBe(false);
    const front = `${repo.publicUrl(site)}index.html`;
    const feed = `${repo.publicUrl(site)}feed.xml`;
    for (const url of [front, feed])
      await pod.storage.delete(url, { ifMatch: (await pod.storage.head(url)).etag as string });
    expect(await repo.isDown(site)).toBe(false);
    await repo.trashSite(site);
    // Its folder stayed because it holds something else.
    await pod.storage.create(repo.publicUrl(site), null, { name: "kept", kind: "container" });
    expect(await repo.isDown(site)).toBe(true);
  });
});

describe("stopping part of the way", () => {
  it.each([
    false,
    true,
  ])("a page being deleted ends up private and whole (last page: %s)", async (alone) => {
    let finished = false;
    for (let stop = 1; !finished; stop++) {
      const { pod, repo, site, page } = await published(alone);
      finished = await stoppingAfter(pod, stop)
        .trashPage(site, page)
        .then(
          () => true,
          () => false,
        );
      // Never in the trash while a reader can still open it.
      const early = await pageOf(repo, site);
      if (early.data.deleted) expect(await shown(pod)).not.toContain("Secret words");
      await reopen(repo);
      expect(await shown(pod)).not.toContain("Secret words");
      const now = await pageOf(repo, await siteOf(repo));
      expect(now.data).toMatchObject({ status: "draft", body: "Edited since" });
      if (finished) expect(now.data.deleted).toBeInstanceOf(Date);
    }
  });
  it("a site being deleted is never in the trash and public, nor put back by itself", async () => {
    let finished = false;
    for (let stop = 0; !finished; stop++) {
      const { pod, repo, site } = await published();
      finished = await stoppingAfter(pod, stop)
        .trashSite(site)
        .then(
          () => true,
          (error) => {
            expect(String(error)).toMatch(/Delete it again to finish/);
            return false;
          },
        );
      const left = await publicFiles(pod);
      const now = await siteOf(repo);
      expect(Boolean(now.data.deleted)).toBe(finished);
      if (finished) expect(left.size).toBe(0);
      if (!now.data.publicUrl) {
        expect(await repo.isDown(now)).toBe(left.size === 0);
        await reopen(repo);
        expect(await publicFiles(pod)).toEqual(left);
      }
      if (!finished) await repo.trashSite(now);
      expect((await publicFiles(pod)).size).toBe(0);
    }
  });
  it("a page whose unpublish had stopped is not public again when its site comes back", async () => {
    const { pod, repo, site, page } = await published();
    await expect(stoppingAfter(pod, 2).unpublish(site, page)).rejects.toThrow();
    const gone = await repo.trashSite(site);
    await repo.undoTrashSite(gone.site, gone.open);
    expect(await shown(pod)).not.toContain("Secret words");
    expect((await pageOf(repo, await siteOf(repo))).data.body).toBe("Edited since");
  });
  it("Undo loses no words and shows nothing that wasn't public", async () => {
    let finished = false;
    for (let stop = 0; !finished; stop++) {
      const { pod, repo, site, page } = await published();
      const before = await publicFiles(pod);
      const gone = await repo.trashPage(site, page);
      finished = await stoppingAfter(pod, stop)
        .undoTrashPage(gone.site, gone.page, gone.was)
        .then(
          () => true,
          () => false,
        );
      const now = await pageOf(repo, await siteOf(repo));
      expect(now.changes?.data.body ?? now.data.body).toBe("Edited since");
      expect(await shown(pod)).not.toContain("Edited since");
      if (!now.data.deleted) {
        await reopen(repo);
        expect(await publicFiles(pod)).toEqual(before);
      }
    }
  });
});

describe("time in the trash", () => {
  it("is told by the storage's clock, never this device's", async () => {
    const { pod, repo, site, page } = await published();
    // HTTP Date is precise to the second. The save time remains fixed as the clock advances.
    vi.useFakeTimers({ now: at, toFake: ["Date"] });
    const gone = await repo.trashPage(site, page).finally(() => vi.useRealTimers());
    const deleted = gone.page.data.deleted as Date;
    const saying = (now: Date | null) =>
      open(
        pod,
        pod.wrap({
          head: async (url, options) => ({
            ...(await pod.storage.head(url, options)),
            lastModified: deleted,
          }),
        }),
        async (input, options) => {
          const response = await pod.fetch(input, options);
          if (now) response.headers.set("date", now.toUTCString());
          return response;
        },
      );
    let { record, over } = await saying(new Date(erasedAfter(deleted).getTime() - 1)).expired(
      gone.page,
    );
    expect(over).toBe(false);
    ({ record, over } = await saying(null).expired(record));
    expect(over).toBe(false);
    ({ record, over } = await saying(erasedAfter(deleted)).expired(record));
    expect(over).toBe(true);
    expect(record).toEqual(gone.page);
    expect(await pageOf(repo, gone.site)).toEqual(record);
    const back = await repo.restorePage(gone.site, record);
    expect((await saying(erasedAfter(deleted)).expired(back)).over).toBe(false);
    await expect(saying(erasedAfter(deleted)).expired(record)).rejects.toThrow();
  });
  it("takes a site that was never public in and out again", async () => {
    const pod = await podFixture();
    const repo = open(pod);
    const site = await repo.createSite("field", siteData);
    const gone = await repo.trashSite(site);
    expect(gone.open).toBe(false);
    const back = await repo.restoreSite(gone.site);
    expect(back.data).toEqual(site.data);
    expect(await repo.isDown(back)).toBe(true);
  });
});
