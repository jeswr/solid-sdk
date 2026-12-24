// AUTHORED-BY Claude Opus 5.6
// What stays public, and what is kept, when an operation stops part of the way or meets old data.
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import {
  type PageData,
  type PublishRepository,
  publishRepository,
  type StoredPage,
  type StoredSite,
} from "../src/index.js";
import { at, editSourceDirectly, owner, pageData, podFixture, root, siteData } from "./fixtures.js";

const later = new Date(at.getTime() + 60_000);
const png = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
type Pod = Awaited<ReturnType<typeof podFixture>>;
const open = (pod: Pod, storage: StorageClient = pod.storage, fetch = pod.fetch) =>
  publishRepository(storage, fetch, owner, () => {});

/** Two published pages, or one, the first with a picture and private edits. */
async function published(alone = false) {
  const pod = await podFixture();
  const repo = open(pod);
  let site = await repo.createSite("field", siteData);
  const picture = await repo.addPicture(site, png());
  const first = await repo.createPage(site, "first", {
    ...pageData,
    body: `Secret words ![](${picture})`,
  });
  const second = await repo.createPage(site, "second", { ...pageData, slug: "second" });
  const one = await repo.publish(site, first, first.data, true);
  const two = alone
    ? { site: one.site, page: second }
    : await repo.publish(one.site, second, second.data, false);
  site = two.site;
  const page = await repo.saveChanges(site, one.page, {
    ...one.page.data,
    body: "Edited since",
    modified: later,
  });
  return { ...pod, pod, repo, site, page, second: two.page, picture };
}
/** The connection drops for good after this many changes to the pod. */
function stoppingAfter(pod: Pod, changes: number) {
  let left = changes;
  const step = () => {
    if (left-- <= 0) throw new TypeError("Failed to fetch");
  };
  const alive = () => {
    if (left < 0) throw new TypeError("Failed to fetch");
  };
  const storage: StorageClient = {
    ...pod.storage,
    write: async (...rest) => {
      step();
      return pod.storage.write(...rest);
    },
    create: async (...rest) => {
      step();
      return pod.storage.create(...rest);
    },
    delete: async (...rest) => {
      step();
      return pod.storage.delete(...rest);
    },
    head: async (...rest) => {
      alive();
      return pod.storage.head(...rest);
    },
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "PUT") step();
    else alive();
    return pod.fetch(input, init);
  };
  return open(pod, storage, fetch);
}
async function filesUnder(pod: Pod, folder: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  try {
    for await (const entry of pod.storage.listAll(folder)) {
      if (entry.kind === "container")
        for (const [url, text] of await filesUnder(pod, entry.url)) found.set(url, text);
      else found.set(entry.url, await (await pod.storage.read(entry.url)).text());
    }
  } catch (error) {
    if (!(error instanceof StorageError && error.code === "not-found")) throw error;
  }
  return found;
}
const editUnreadable = async (pod: Pod, { url, etag }: { url: string; etag: string }) =>
  pod.storage.write(url, "<#x> <#y> <#z>.", { ifMatch: etag, contentType: "text/turtle" });
const publicFiles = async (pod: Pod) =>
  new Map([...(await filesUnder(pod, `${root}public/`))].filter(([url]) => !url.endsWith(".acl")));
/** What the app does by itself whenever Publish opens. */
async function reopen(repo: PublishRepository) {
  const { items } = await repo.listSites();
  for (const site of items) {
    if (!site.data.publicUrl) continue;
    if (!(await repo.isCurrent(site, await repo.listPages(site)))) await repo.refreshPublic(site);
  }
}
const pageOf = async (repo: PublishRepository, site: StoredSite, id: string) =>
  (await repo.listPages(site)).items.find((page) => page.url.endsWith(`/${id}.ttl`)) as StoredPage;
const siteOf = async (repo: PublishRepository) =>
  (await repo.listSites()).items.find((site) => site.url.includes("/field/")) as StoredSite;

// Each stop is a pod of its own, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

describe("a delete that stops part of the way", () => {
  it("never puts anything back by itself, wherever it stopped, and can be finished", async () => {
    let finished = false;
    let stop = 1;
    for (; !finished; stop++) {
      const pod = await published();
      const before = await publicFiles(pod.pod);
      try {
        await stoppingAfter(pod.pod, stop).deleteSite(pod.site);
        finished = true;
      } catch (error) {
        expect(String(error)).toMatch(/Delete it again to finish/);
        const left = await publicFiles(pod.pod);
        expect(left.size).toBeLessThanOrEqual(before.size);
        await reopen(pod.repo);
        expect(await publicFiles(pod.pod)).toEqual(left);
        const site = await siteOf(pod.repo);
        if (site) await pod.repo.deleteSite(site);
      }
      expect((await publicFiles(pod.pod)).size).toBe(0);
      expect((await pod.repo.listSites()).items).toEqual([]);
    }
    expect(stop).toBeGreaterThan(12);
  });
});

describe("a site whose delete stopped", () => {
  it.each([
    "unpublish",
    "deletePage",
  ] as const)("is never made public again by %s, only by publishing", async (operation) => {
    let finished = false;
    for (let stop = 1; !finished; stop++) {
      const pod = await published();
      finished = await stoppingAfter(pod.pod, stop)
        .deleteSite(pod.site)
        .then(
          () => true,
          () => false,
        );
      const site = await siteOf(pod.repo);
      const page = site && (await pageOf(pod.repo, site, "first"));
      if (!page || site.data.publicUrl) continue;
      await pod.repo[operation](site, page);
      expect((await publicFiles(pod.pod)).size).toBe(0);
      await reopen(pod.repo);
      expect((await publicFiles(pod.pod)).size).toBe(0);
      const closed = await siteOf(pod.repo);
      expect(closed.data.publicUrl).toBeUndefined();
      const other = await pageOf(pod.repo, closed, "second");
      if (!other) continue;
      await expect(pod.repo.publish(closed, other, other.data, false)).rejects.toThrow(/Confirm/);
      const live = await pod.repo.publish(closed, other, other.data, true);
      expect(live.site.data.publicUrl).toBeDefined();
      expect([...(await publicFiles(pod.pod)).values()].join()).not.toContain("Secret words");
    }
  });
  it("only shows the page that was confirmed when it is published again", async () => {
    // With and without an earlier unpublish that stopped too.
    for (const leaving of [false, true])
      for (let stop = 1; stop <= 6; stop++) {
        const pod = await published();
        if (leaving)
          await expect(stoppingAfter(pod.pod, 2).unpublish(pod.site, pod.page)).rejects.toThrow();
        await expect(stoppingAfter(pod.pod, stop).deleteSite(pod.site)).rejects.toThrow();
        const site = await siteOf(pod.repo);
        const second = await pageOf(pod.repo, site, "second");
        const live = await pod.repo.publish(site, second, second.data, true);
        const files = await publicFiles(pod.pod);
        expect([...files.keys()].map((url) => url.split("/sites/field/")[1]).sort()).toEqual([
          "feed.xml",
          "index.html",
          "second/index.html",
        ]);
        expect(live.site.data.publicUrl).toBeDefined();
        // The other is a draft that still has its newest words.
        expect((await pageOf(pod.repo, live.site, "first")).data).toMatchObject({
          status: "draft",
          body: "Edited since",
        });
      }
  });
});

describe("an unpublish that stops part of the way", () => {
  it("can't undo publishing the page again, wherever that stops", async () => {
    let finished = false;
    for (let stop = 0; !finished; stop++) {
      const pod = await published();
      await expect(stoppingAfter(pod.pod, 2).unpublish(pod.site, pod.page)).rejects.toThrow();
      const words = { ...pod.page.data, body: "Again", modified: new Date(later.getTime() + 1) };
      finished = await stoppingAfter(pod.pod, stop)
        .publish(pod.site, pod.page, words, false)
        .then(
          () => true,
          () => false,
        );
      await reopen(pod.repo);
      const page = await pageOf(pod.repo, pod.site, "first");
      // Until the new words are stored and the unpublish is called off, the page stays private.
      expect(page.data.status).toBe(stop < 2 ? "draft" : "published");
      const shown = [...(await publicFiles(pod.pod)).values()].join();
      expect(shown).not.toContain("Secret words");
      expect(shown.includes("Again")).toBe(stop >= 2);
    }
  });
  it.each([
    false,
    true,
  ])("is finished on the next opening, keeping the newest writing (last page: %s)", async (alone) => {
    let finished = false;
    let stop = 1;
    for (; !finished; stop++) {
      const pod = await published(alone);
      try {
        await stoppingAfter(pod.pod, stop).unpublish(pod.site, pod.page);
        finished = true;
      } catch (error) {
        expect(String(error)).toMatch(/may still be public/);
        // The front page is the first thing to lose it.
        const front = `${pod.repo.publicUrl(pod.site)}index.html`;
        expect((await publicFiles(pod.pod)).get(front) ?? "").not.toContain(pageData.slug);
        await reopen(pod.repo);
      }
      const files = await publicFiles(pod.pod);
      expect([...files.keys()].map((url) => url.split("/sites/field/")[1]).sort()).toEqual(
        alone ? [] : ["feed.xml", "index.html", "second/index.html"],
      );
      for (const text of files.values()) expect(text).not.toContain("Secret words");
      const site = await siteOf(pod.repo);
      expect((await pageOf(pod.repo, site, "first")).data).toMatchObject({
        status: "draft",
        body: "Edited since",
      });
      expect(await pod.repo.isCurrent(site, await pod.repo.listPages(site))).toBe(true);
    }
    expect(stop).toBeGreaterThan(6);
  });
  it("is finished before another page is unpublished or deleted", async () => {
    for (const operation of ["unpublish", "deletePage"] as const)
      for (let stop = 1; stop <= 6; stop++) {
        const pod = await published();
        await expect(stoppingAfter(pod.pod, stop).unpublish(pod.site, pod.page)).rejects.toThrow();
        const site = await siteOf(pod.repo);
        await pod.repo[operation](site, await pageOf(pod.repo, site, "second"));
        const files = await publicFiles(pod.pod);
        expect([...files.values()].join()).not.toContain("Secret words");
        expect((await pageOf(pod.repo, site, "first")).data).toMatchObject({
          status: "draft",
          body: "Edited since",
        });
      }
  });
  it("is finished by publishing another page, unless this one is published again", async () => {
    const stopped = async () => {
      const pod = await published();
      await expect(stoppingAfter(pod.pod, 2).unpublish(pod.site, pod.page)).rejects.toThrow();
      return pod;
    };
    const other = await stopped();
    await other.repo.publish(other.site, other.second, other.second.data, false);
    expect((await pageOf(other.repo, other.site, "first")).data.status).toBe("draft");
    const again = await stopped();
    const live = await again.repo.publish(
      again.site,
      again.page,
      { ...(again.page.changes?.data as PageData), modified: new Date(later.getTime() + 1) },
      false,
    );
    expect((await pageOf(again.repo, live.site, "first")).data.status).toBe("published");
    expect(await again.repo.isCurrent(live.site, await again.repo.listPages(live.site))).toBe(true);
  });
});

describe("answers kept by the browser", () => {
  it("never decide what is taken down", async () => {
    const pod = await published();
    const folder = `${pod.repo.publicUrl(pod.site)}${pageData.slug}/`;
    const absent = (url: string) => {
      throw new StorageError("not-found", { url, method: "HEAD", status: 404 });
    };
    // The browser remembers the site from before this page was published.
    const cached = open(
      pod.pod,
      pod.wrap({
        head: async (url, options) =>
          !options?.revalidate && url.startsWith(folder)
            ? absent(url)
            : pod.storage.head(url, options),
        listAll: async function* (url, options) {
          for await (const entry of pod.storage.listAll(url, options))
            if (options?.revalidate) yield entry;
        },
      }),
    );
    await cached.unpublish(pod.site, pod.page);
    expect(
      [...(await publicFiles(pod.pod)).keys()].filter((url) => url.startsWith(folder)),
    ).toEqual([]);
  });
  it.each([
    "unpublish",
    "deletePage",
  ] as const)("%s removes the page's own address whatever the folder listing says", async (operation) => {
    const pod = await published();
    const site = pod.repo.publicUrl(pod.site);
    const blind = open(
      pod.pod,
      pod.wrap({
        listAll: async function* (url, options) {
          for await (const entry of pod.storage.listAll(url, options))
            if (url !== site) yield entry;
        },
      }),
    );
    await blind[operation](pod.site, pod.page);
    expect(
      [...(await publicFiles(pod.pod)).keys()].some((url) => url.includes(pageData.slug)),
    ).toBe(false);
  });
  it("a draft goes alone while another page has its address, or may have", async () => {
    const pod = await published();
    const address = `${pod.repo.publicUrl(pod.site)}second/index.html`;
    const clash = async (id: string) => {
      const page = await pod.repo.createPage(pod.site, id, { ...pageData, slug: id });
      return editSourceDirectly(pod.storage, page, { ...page.data, slug: "second" });
    };
    await pod.repo.deletePage(pod.site, await clash("same"));
    expect(await pod.storage.head(address)).toBeDefined();
    const unsure = await clash("unsure");
    await editUnreadable(pod.pod, pod.second);
    await pod.repo.deletePage(pod.site, unsure);
    expect(await pod.storage.head(address)).toBeDefined();
  });
  it("nothing public disappears for a page source that can't be read", async () => {
    const pod = await published();
    await pod.repo.saveSite(pod.site, siteData);
    await editUnreadable(pod.pod, pod.second);
    const before = [...(await publicFiles(pod.pod)).keys()];
    await pod.repo.refreshPublic(await siteOf(pod.repo));
    expect([...(await publicFiles(pod.pod)).keys()]).toEqual(before);
  });
  it("a draft whose page was left public is taken down when it is deleted", async () => {
    const pod = await published();
    const { site, page } = await pod.repo.unpublish(pod.site, pod.page);
    const folder = await pod.storage.create(pod.repo.publicUrl(site), null, {
      name: pageData.slug,
      kind: "container",
    });
    await pod.storage.create(folder.url, "left", { name: "index.html", contentType: "text/html" });
    await pod.repo.deletePage(site, page);
    await expect(pod.storage.head(folder.url)).rejects.toMatchObject({ code: "not-found" });
  });
});

describe("pictures taken out of a page", () => {
  it("are removed by the next rebuild when removing them failed the first time", async () => {
    const pod = await published();
    const copy = `${pod.repo.publicUrl(pod.site)}${pageData.slug}/${pod.picture.split("/").at(-1)}`;
    let failing = true;
    const flaky = open(
      pod.pod,
      pod.wrap({
        delete: async (url, options) => {
          if (failing && url === copy) throw new Error("offline");
          return pod.storage.delete(url, options);
        },
      }),
    );
    const words = { ...pod.page.data, body: "No picture", modified: new Date(later.getTime() + 1) };
    await expect(flaky.publish(pod.site, pod.page, words, false)).rejects.toThrow(/did not finish/);
    expect(await pod.storage.head(copy)).toBeDefined();
    failing = false;
    await reopen(flaky);
    await expect(pod.storage.head(copy)).rejects.toMatchObject({ code: "not-found" });
  });
});

describe("unpublished edits", () => {
  it("stay with a page that is moved in the menu", async () => {
    const pod = await published();
    const moved = await pod.repo.savePage(pod.site, pod.page, { ...pod.page.data, position: 7 });
    expect(moved.changes).toEqual(pod.page.changes);
    const { page } = await pod.repo.unpublish(pod.site, moved);
    expect(page.data).toMatchObject({ body: "Edited since", position: 7 });
  });
  it.each([
    [
      "written elsewhere",
      (page: StoredPage): StoredPage => ({ ...page, changes: undefined as never }),
    ],
    [
      "newer elsewhere",
      (page: StoredPage): StoredPage => ({
        ...page,
        changes: { ...(page.changes as NonNullable<StoredPage["changes"]>), etag: '"old"' },
      }),
    ],
  ])("are never dropped by a tab that hasn't seen them: %s", async (_name, older) => {
    const pod = await published();
    const stale = older(pod.page);
    const words = { ...pod.page.data, body: "Older tab", modified: new Date(later.getTime() + 5) };
    const before = await publicFiles(pod.pod);
    for (const attempt of [
      () => pod.repo.publish(pod.site, stale, words, false),
      () => pod.repo.unpublish(pod.site, stale),
      () => pod.repo.discardChanges(pod.site, stale),
      () => pod.repo.deletePage(pod.site, stale),
    ])
      await expect(attempt()).rejects.toThrow(/changed in another tab or on another device/);
    expect(await publicFiles(pod.pod)).toEqual(before);
    expect(await pageOf(pod.repo, pod.site, "first")).toEqual(pod.page);
  });
  it("aren't saved over a page that was updated elsewhere", async () => {
    const pod = await published();
    const words = { ...pod.page.data, body: "Theirs", modified: new Date(later.getTime() + 5) };
    await pod.repo.publish(pod.site, pod.page, words, false);
    await expect(
      pod.repo.saveChanges(pod.site, pod.page, {
        ...pod.page.data,
        modified: new Date(later.getTime() + 9),
      }),
    ).rejects.toThrow(/changed in another tab or on another device/);
  });
  it("survive finishing an update that had stopped, and edits that can't be read are left", async () => {
    const pod = await published();
    const live = await pod.repo.publish(pod.site, pod.page, pod.page.data, false);
    expect(live.page.changes).toEqual(pod.page.changes);
    expect((await pageOf(pod.repo, live.site, "first")).changes).toEqual(pod.page.changes);
    const url = pod.page.changes?.url as string;
    await editUnreadable(pod.pod, pod.page.changes as NonNullable<StoredPage["changes"]>);
    const unread = await pageOf(pod.repo, live.site, "first");
    await pod.repo.unpublish(live.site, unread);
    expect(await (await pod.storage.read(url)).text()).toBe("<#x> <#y> <#z>.");
  });
});

describe("a picture in use somewhere", () => {
  async function shared() {
    const pod = await podFixture();
    const warning = vi.fn();
    const repo = publishRepository(pod.storage, pod.fetch, owner, warning);
    const site = await repo.createSite("field", siteData);
    const other = await repo.createSite("other", siteData);
    const picture = await repo.addPicture(site, png());
    const page = await repo.createPage(site, "first", { ...pageData, body: `![](${picture})` });
    const kept = () =>
      pod.storage.head(picture).then(
        () => true,
        () => false,
      );
    return { ...pod, pod, warning, repo, site, other, picture, page, kept };
  }
  it.each([
    "deletePage",
    "deleteSite",
  ] as const)("outlives %s while another site shows it", async (operation) => {
    const pod = await shared();
    const user = await pod.repo.createPage(pod.other, "user", { ...pageData, image: pod.picture });
    await pod.repo[operation](pod.site, pod.page);
    expect(await pod.kept()).toBe(true);
    await pod.repo.deletePage(pod.other, user);
  });
  it.each([
    "site",
    "page",
    "edits",
    "offline",
  ] as const)("outlives its page when it can't be told who uses it: %s", async (unreadable) => {
    const pod = await shared();
    const folder = new URL("./", pod.other.url).href;
    if (unreadable === "site") {
      await pod.storage.write(pod.other.url, "<#x> <#y> <#z>.", {
        ifMatch: pod.other.etag,
        contentType: "text/turtle",
      });
    } else if (unreadable !== "offline") {
      const name = unreadable === "page" ? "pages" : "changes";
      await pod.storage.create(folder, null, { name, kind: "container" });
      await pod.storage.create(`${folder}${name}/`, "<#x> <#y> <#z>.", {
        name: "odd.ttl",
        contentType: "text/turtle",
      });
    }
    const repo = publishRepository(
      pod.wrap({
        listAll: (url, options) => {
          if (unreadable === "offline" && url === `${folder}pages/`) throw new Error("offline");
          return pod.storage.listAll(url, options);
        },
      }),
      pod.fetch,
      owner,
      pod.warning,
    );
    await repo.deletePage(pod.site, pod.page);
    expect(await pod.kept()).toBe(true);
    if (unreadable !== "page") return;
    await repo.deleteSite(pod.site);
    expect(await pod.kept()).toBe(true);
    expect(pod.warning).toHaveBeenCalledWith(expect.stringMatching(/pictures were kept/));
  });
});
