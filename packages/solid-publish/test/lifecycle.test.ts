// AUTHORED-BY Claude Opus 5.6
// Pictures, private edits to published pages, deletion, and keeping the public copy up to date.
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import {
  type PageData,
  type PublishRepository,
  publishRepository,
  type StoredPage,
  type StoredSite,
} from "../src/index.js";
import { at, owner, pageData, podFixture, root, siteData } from "./fixtures.js";

const later = new Date(at.getTime() + 60_000);
const PNG = new Uint8Array([137, 80, 78, 71]);
const png = () => new Blob([PNG], { type: "image/png" });
async function prepared() {
  const pod = await podFixture();
  const warning = vi.fn();
  const repo = publishRepository(pod.storage, pod.fetch, owner, warning);
  const site = await repo.createSite("field", siteData);
  return { ...pod, warning, repo, site };
}
type Pod = Awaited<ReturnType<typeof prepared>>;
const exists = (pod: Pod, url: string) =>
  pod.storage.head(url).then(
    () => true,
    () => false,
  );
const text = async (pod: Pod, url: string) => (await pod.storage.read(url)).text();
const only = async (repo: PublishRepository, site: StoredSite) =>
  (await repo.listPages(site)).items[0] as StoredPage;
const draft = (data: Partial<PageData>): PageData => ({ ...pageData, ...data });
/** A repository whose storage fails one kind of request to matching addresses. */
function failing(pod: Pod, method: "delete" | "write" | "create", match: (url: string) => boolean) {
  const real = pod.storage[method] as (url: string, ...rest: unknown[]) => Promise<unknown>;
  return publishRepository(
    pod.wrap({
      [method]: async (url: string, ...rest: unknown[]) => {
        if (match(url)) throw new Error("offline");
        return real(url, ...rest);
      },
    }),
    pod.fetch,
    owner,
    pod.warning,
  );
}

describe("pictures", () => {
  it("stay private with a draft, appear with its page, and leave when it is taken down", async () => {
    const pod = await prepared();
    const { repo, site } = pod;
    const cover = await repo.addPicture(site, png());
    const inside = await repo.addPicture(site, png());
    const unused = await repo.addPicture(site, png());
    expect(cover).toMatch(/^https:\/\/pod\.example\/publish\/field\/images\/[0-9a-f-]{36}\.png$/);
    expect(await text(pod, `${root}publish/field/images/.acl`)).not.toContain("foaf/0.1/Agent");
    const page = await repo.createPage(
      site,
      "first",
      draft({ body: `![A gate](${inside} "The gate")`, image: cover }),
    );
    const folder = `${repo.publicUrl(site)}${pageData.slug}/`;
    const publicFile = (url: string) => `${folder}${url.slice(url.lastIndexOf("/") + 1)}`;
    expect(await exists(pod, `${root}public/`)).toBe(false);

    const live = await repo.publish(site, page, page.data, true);
    const html = await text(pod, `${folder}index.html`);
    expect(html).toContain(`src="${publicFile(inside)}"`);
    expect(html).toContain(`property="og:image" content="${publicFile(cover)}"`);
    for (const file of [
      html,
      await text(pod, `${repo.publicUrl(site)}index.html`),
      await text(pod, `${repo.publicUrl(site)}feed.xml`),
    ])
      expect(file).not.toContain("/publish/field/");
    const copy = await pod.storage.read(publicFile(inside));
    expect(copy.contentType).toBe("image/png");
    expect(await copy.bytes()).toEqual(PNG);
    expect(await exists(pod, publicFile(cover))).toBe(true);
    expect(await exists(pod, publicFile(unused))).toBe(false);
    // The stored page keeps the private address, so it can be edited and published again.
    expect(live.page.data.image).toBe(cover);

    const { image: _image, ...plain } = live.page.data;
    const updated = await repo.publish(live.site, live.page, plain, false);
    expect(await exists(pod, publicFile(cover))).toBe(false);
    expect(await exists(pod, publicFile(inside))).toBe(true);

    await repo.unpublish(updated.site, updated.page);
    expect(await exists(pod, publicFile(inside))).toBe(false);
    expect(await exists(pod, folder)).toBe(false);
    expect(await exists(pod, inside)).toBe(true);
  });
  it("refuses active formats, a folder others may read, and an unexpected address", async () => {
    const pod = await prepared();
    await expect(
      pod.repo.addPicture(pod.site, new Blob(["<svg/>"], { type: "image/svg+xml" })),
    ).rejects.toThrow(/PNG, JPEG/);
    const moved = publishRepository(
      pod.wrap({
        create: async (parent, body, options) => {
          const made = await pod.storage.create(parent, body, options);
          return options?.name?.endsWith(".png") ? { ...made, url: `${root}else.png` } : made;
        },
      }),
      pod.fetch,
      owner,
    );
    await expect(moved.addPicture(pod.site, png())).rejects.toThrow(/picture path/);
    const acl = `${root}publish/field/images/.acl`;
    await pod.storage.write(
      acl,
      `${await text(pod, acl)} <#all> a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#agentClass> <http://xmlns.com/foaf/0.1/Agent>; <http://www.w3.org/ns/auth/acl#default> <${root}publish/field/images/>; <http://www.w3.org/ns/auth/acl#accessTo> <${root}publish/field/images/>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.`,
      { ifMatch: (await pod.storage.head(acl)).etag as string, contentType: "text/turtle" },
    );
    await expect(pod.repo.addPicture(pod.site, png())).rejects.toThrow(/owner-only/);
  });
  it("publishes without a picture that has gone missing, and stops when one can't be read", async () => {
    const pod = await prepared();
    const gone = await pod.repo.addPicture(pod.site, png());
    const kept = await pod.repo.addPicture(pod.site, png());
    const page = await pod.repo.createPage(
      pod.site,
      "first",
      draft({ body: `![b](${kept}) ![a](${gone})` }),
    );
    const unreadable = publishRepository(
      pod.wrap({
        read: async (url, options) => {
          if (url === kept)
            throw new StorageError("forbidden", { url, method: "GET", status: 403 });
          return pod.storage.read(url, options);
        },
      }),
      pod.fetch,
      owner,
    );
    await expect(unreadable.publish(pod.site, page, page.data, true)).rejects.toThrow(
      /did not finish/,
    );
    await pod.storage.delete(gone, {
      ifMatch: (await pod.storage.head(gone)).etag as string,
    });
    const again = await only(pod.repo, pod.site);
    const live = await pod.repo.publish(pod.site, again, again.data, true);
    expect(live.page.data.status).toBe("published");
    expect(pod.warning).toHaveBeenCalledWith(expect.stringContaining("is missing"));
  });
});

describe("edits to a published page", () => {
  async function published() {
    const pod = await prepared();
    const page = await pod.repo.createPage(pod.site, "first", pageData);
    const live = await pod.repo.publish(pod.site, page, pageData, true);
    return { ...pod, site: live.site, page: live.page };
  }
  const edit = (page: StoredPage, body: string, when = later) => ({
    ...page.data,
    body,
    modified: when,
  });
  it("are kept privately, survive a reload and go public only with an update", async () => {
    const pod = await published();
    const url = `${pod.repo.publicUrl(pod.site)}${pageData.slug}/index.html`;
    const before = await text(pod, url);
    const once = await pod.repo.saveChanges(pod.site, pod.page, edit(pod.page, "Quiet words"));
    const twice = await pod.repo.saveChanges(pod.site, once, edit(pod.page, "Better words"));
    expect(twice.data).toEqual(pod.page.data);
    expect(await text(pod, url)).toBe(before);
    const again = await only(pod.repo, pod.site);
    expect(again.changes?.data).toMatchObject({ body: "Better words", status: "draft" });
    expect(await pod.repo.isCurrent(pod.site, await pod.repo.listPages(pod.site))).toBe(true);
    const live = await pod.repo.publish(pod.site, again, edit(pod.page, "Better words"), false);
    expect(live.page.changes).toBeUndefined();
    expect(await text(pod, url)).toContain("Better words");
    expect((await only(pod.repo, live.site)).changes).toBeUndefined();
    await expect(
      pod.repo.saveChanges(
        live.site,
        { ...live.page, data: { ...live.page.data, status: "draft" } },
        pageData,
      ),
    ).rejects.toThrow(/published page/);
  });
  it("can be discarded, and carry on as the draft when the page is taken down", async () => {
    const pod = await published();
    let page = await pod.repo.saveChanges(pod.site, pod.page, edit(pod.page, "Not this"));
    page = await pod.repo.discardChanges(pod.site, page);
    expect(page.changes).toBeUndefined();
    expect((await only(pod.repo, pod.site)).changes).toBeUndefined();
    page = await pod.repo.saveChanges(pod.site, page, {
      ...edit(page, "The latest"),
      slug: "fresh",
    });
    const down = await pod.repo.unpublish(pod.site, page);
    expect(down.page.data).toMatchObject({ body: "The latest", slug: "fresh", status: "draft" });
    expect(await only(pod.repo, down.site)).toEqual(down.page);
  });
  it("keep the old address when their new one was taken meanwhile", async () => {
    const pod = await published();
    const page = await pod.repo.saveChanges(pod.site, pod.page, {
      ...edit(pod.page, "x"),
      slug: "fresh",
    });
    await pod.repo.createPage(pod.site, "second", draft({ slug: "fresh" }));
    const down = await pod.repo.unpublish(pod.site, page);
    expect(down.page.data.slug).toBe(pageData.slug);
  });
  it("ignore a leftover from an interrupted publish but never overwrite another device", async () => {
    const pod = await published();
    const page = await pod.repo.saveChanges(pod.site, pod.page, edit(pod.page, "Old words"));
    const stuck = failing(pod, "delete", (url) => url.includes("/changes/"));
    const live = await stuck.publish(pod.site, page, edit(pod.page, "Published words"), false);
    expect((await only(pod.repo, live.site)).changes).toBeUndefined();
    const newest = edit(live.page, "Newest", new Date(later.getTime() + 1));
    const saved = await pod.repo.saveChanges(live.site, live.page, newest);
    expect(saved.changes?.data.body).toBe("Newest");
    // The other device never saw those words: its own must not replace them.
    await expect(pod.repo.saveChanges(live.site, live.page, newest)).rejects.toThrow(
      /on another device/,
    );
    const stillStuck = await stuck.unpublish(live.site, saved);
    expect(stillStuck.page.data.body).toBe("Newest");
  });
  it("never hide their page when they can't be read", async () => {
    const pod = await published();
    const page = await pod.repo.saveChanges(pod.site, pod.page, edit(pod.page, "x"));
    const url = page.changes?.url as string;
    await pod.storage.write(url, "<#x> <#y> <#z>.", {
      ifMatch: page.changes?.etag as string,
      contentType: "text/turtle",
    });
    expect(await only(pod.repo, pod.site)).toEqual(pod.page);
    expect(pod.warning).toHaveBeenCalledWith(expect.stringContaining("unpublished changes"));
    const codes = { 401: "unauthenticated", 403: "forbidden", 404: "not-found" } as const;
    const refused = (status: 401 | 403 | 404 | 503) =>
      publishRepository(
        pod.wrap({
          readRdf: async (target, options) => {
            if (target === url)
              throw new StorageError(status === 503 ? "server" : codes[status], {
                url,
                method: "GET",
                status,
              });
            return pod.storage.readRdf(target, options);
          },
        }),
        pod.fetch,
        owner,
      );
    expect(await only(refused(404), pod.site)).toEqual(pod.page);
    await expect(refused(503).listPages(pod.site)).rejects.toThrow();
    await expect(refused(401).listPages(pod.site)).rejects.toThrow(/Reconnect/);
    // Without its edits a page could lose them, so it is not offered at all.
    expect(await refused(403).listPages(pod.site)).toMatchObject({
      items: [],
      invalid: [{ url: pod.page.url }],
    });
    const unlisted = publishRepository(
      pod.wrap({
        listAll: (target, options) => {
          if (target.endsWith("/changes/")) throw new Error("offline");
          return pod.storage.listAll(target, options);
        },
      }),
      pod.fetch,
      owner,
    );
    await expect(unlisted.listPages(pod.site)).rejects.toThrow("offline");
  });
});

describe("the public copy", () => {
  it("knows when it is behind, and an interrupted update is found and finished", async () => {
    const pod = await prepared();
    const current = async (site: StoredSite) =>
      pod.repo.isCurrent(site, await pod.repo.listPages(site));
    expect(await current(pod.site)).toBe(true);
    const page = await pod.repo.createPage(pod.site, "first", pageData);
    const second = await pod.repo.createPage(pod.site, "second", draft({ slug: "second" }));
    let { site } = await pod.repo.publish(pod.site, page, pageData, true);
    ({ site } = await pod.repo.publish(site, second, second.data, false));
    expect(await current(site)).toBe(true);
    site = await pod.repo.saveSite(site, { ...siteData, theme: "garden" });
    expect(await current(site)).toBe(false);
    // The tab closes after the first page: the front page still names the old state.
    const half = failing(pod, "write", (url) => url.endsWith("second/index.html"));
    await expect(half.refreshPublic(site)).rejects.toThrow("offline");
    expect(await current(site)).toBe(false);
    const writes: string[] = [];
    const counted = publishRepository(
      pod.wrap({
        write: async (url, body, options) => {
          if (url.includes("/public/")) writes.push(url.slice(pod.repo.publicUrl(site).length));
          return pod.storage.write(url, body, options);
        },
      }),
      pod.fetch,
      owner,
    );
    site = await counted.refreshPublic(site);
    // Only what the first attempt did not reach, and the front page last.
    expect(writes).toEqual(["second/index.html", "feed.xml", "index.html"]);
    expect(await current(site)).toBe(true);
    await pod.storage.delete(`${pod.repo.publicUrl(site)}index.html`, {
      ifMatch: (await pod.storage.head(`${pod.repo.publicUrl(site)}index.html`)).etag as string,
    });
    expect(await current(site)).toBe(false);
    pod.intercept((url) =>
      url.endsWith("/index.html") ? new Response(null, { status: 503 }) : undefined,
    );
    await expect(current(site)).rejects.toThrow();
    expect(await pod.repo.isCurrent(site, { items: [], invalid: [{ url: page.url }] })).toBe(true);
  });
  it("reports a first publish that stopped half way", async () => {
    const pod = await prepared();
    const page = await pod.repo.createPage(pod.site, "first", pageData);
    const half = failing(pod, "create", (url) => url.includes("/public/"));
    await expect(half.publish(pod.site, page, pageData, true)).rejects.toThrow(/did not finish/);
    const listing = await pod.repo.listPages(pod.site);
    expect(await pod.repo.isCurrent(pod.site, listing)).toBe(false);
  });
});

describe("deleting", () => {
  it("takes a published page, its edits and its own pictures, but not one another page uses", async () => {
    const pod = await prepared();
    const { repo } = pod;
    const [shared, own, added, elsewhere] = [
      await repo.addPicture(pod.site, png()),
      await repo.addPicture(pod.site, png()),
      await repo.addPicture(pod.site, png()),
      await repo.addPicture(await repo.createSite("other", siteData), png()),
    ];
    const first = await repo.createPage(
      pod.site,
      "first",
      draft({ body: `![](${shared}) ![](${own}) ![](${elsewhere})` }),
    );
    const second = await repo.createPage(pod.site, "second", draft({ slug: "second" }));
    let { site, page } = await repo.publish(pod.site, first, first.data, true);
    const other = await repo.publish(site, second, second.data, false);
    await repo.saveChanges(other.site, other.page, {
      ...other.page.data,
      body: `![](${shared})`,
      modified: later,
    });
    page = await repo.saveChanges(other.site, page, {
      ...page.data,
      body: `![](${added})`,
      modified: later,
    });
    await repo.createPage(other.site, "plain", draft({ slug: "unrelated" }));
    site = await repo.deletePage(other.site, page);
    expect((await repo.listPages(site)).items.map((p) => p.data.slug)).toEqual([
      "second",
      "unrelated",
    ]);
    expect(await exists(pod, `${repo.publicUrl(site)}${pageData.slug}/`)).toBe(false);
    expect(await exists(pod, own)).toBe(false);
    expect(await exists(pod, added)).toBe(false);
    expect(await exists(pod, shared)).toBe(true);
    expect(await exists(pod, elsewhere)).toBe(true);
    const third = await repo.createPage(site, "third", draft({ slug: "third" }));
    await repo.deletePage(site, third);
    await expect(repo.deletePage(site, third)).rejects.toThrow();
  });
  it("takes a whole site down and away, and can start again after an interruption", async () => {
    const pod = await prepared();
    const { repo } = pod;
    const picture = await repo.addPicture(pod.site, png());
    const page = await repo.createPage(pod.site, "first", draft({ body: `![](${picture})` }));
    const live = await repo.publish(pod.site, page, page.data, true);
    await repo.saveChanges(live.site, live.page, { ...live.page.data, modified: later });
    await pod.storage.create(`${root}publish/field/pages/`, "mine", {
      name: "kept.txt",
      contentType: "text/plain",
    });
    const half = failing(pod, "delete", (url) => url === picture);
    await expect(half.deleteSite(live.site)).rejects.toThrow(/nothing of it is public any more/);
    const publicRoot = repo.publicUrl(live.site);
    for (const file of ["index.html", "feed.xml", `${pageData.slug}/index.html`])
      expect(await exists(pod, publicRoot + file)).toBe(false);
    const [left] = (await repo.listSites()).items;
    expect(left?.data.publicUrl).toBeUndefined();
    await repo.deleteSite(left as StoredSite);
    expect((await repo.listSites()).items).toEqual([]);
    expect(await exists(pod, picture)).toBe(false);
    // Only files Publish made are deleted.
    expect(await exists(pod, `${root}publish/field/pages/kept.txt`)).toBe(true);
    expect(await text(pod, `${root}settings/privateTypeIndex.ttl`)).not.toContain(live.site.url);
  });
  it("deletes a site that was never published, whatever happens to its registration", async () => {
    const pod = await prepared();
    pod.intercept((url) =>
      url === owner.split("#")[0] ? new Response(null, { status: 503 }) : undefined,
    );
    const broken = publishRepository(
      pod.wrap({
        readRdf: async (url, options) => {
          if (url.includes("settings/") || url === owner.split("#")[0]) throw new Error("offline");
          return pod.storage.readRdf(url, options);
        },
      }),
      pod.fetch,
      owner,
    );
    await broken.deleteSite(pod.site);
    expect(await exists(pod, pod.site.url)).toBe(false);
    const again = await pod.repo.createSite("again", siteData);
    const denied = failing(pod, "delete", (url) => url.endsWith("/again/"));
    await expect(denied.deleteSite(again)).rejects.toMatchObject({ cause: { message: "offline" } });
  });
});
