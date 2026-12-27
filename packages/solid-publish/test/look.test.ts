// AUTHORED-BY GPT-6.3 Astra
import { checkOwnerOnly } from "@jeswr/pod-access";
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import { entities } from "../src/generated/model.js";
import {
  ACCENTS,
  footerAddress,
  footerLinks,
  footerText,
  type LookData,
  parseLook,
  publicationFingerprint,
  publishRepository,
  renderIndex,
  renderPage,
  type StoredSite,
  serializeLook,
  validateLook,
} from "../src/index.js";
import { at, filesUnder, owner, pageData, podFixture, root, siteData } from "./fixtures.js";

const details: LookData = {
  accent: "teal",
  footerLinks:
    "[Contact](mailto:hello@example.org)\n[Read more](https://example.org/read?one=1&two=2)\n[Call](tel:+44123456789)",
  modified: at,
};
async function setup() {
  const pod = await podFixture();
  const warning = vi.fn();
  const repo = publishRepository(pod.storage, pod.fetch, owner, warning);
  const site = await repo.createSite("notes", siteData);
  const lookUrl = new URL("look.ttl", site.url).href;
  const first = await repo.createPage(site, "first", pageData);
  const picture = await repo.addPicture(site, new Blob(["image"], { type: "image/png" }));
  const header = new URL(`header-${picture.split("/").at(-1)}`, repo.publicUrl(site)).href;
  return { ...pod, pod, repo, site, first, picture, header, lookUrl, warning };
}

describe("the site's look", () => {
  it("round trips plain labels, brackets, query strings and telephone links", () => {
    const links = [
      { label: "Hello [there] & <today>", href: "https://example.org/a_(b)?q=a&n=b" },
      { label: "Write", href: "mailto:hello@example.org" },
      { label: "Call", href: "tel:+1234-567" },
    ];
    expect(footerLinks(footerText(links))).toEqual(links);
    expect(footerLinks(undefined)).toEqual([]);
    expect(footerText([])).toBeUndefined();
    expect(footerText(footerLinks(details.footerLinks))).toEqual(details.footerLinks);
    expect(validateLook(details)).toEqual(details);
    expect(() => validateLook({ ...details, accent: "other" } as unknown as LookData)).toThrow();
    for (const href of [
      "",
      "//elsewhere",
      "http://example.org",
      "https://",
      "https://user@evil.test",
      "https://bad\\.example",
      "javascript:alert(1)",
      "mailto:test",
      "mailto:a@b.co%0ACc:c@d.co",
      "tel:",
      "tel:code",
      "https://example.org\n[Extra](https://elsewhere.test)",
    ]) {
      expect(() => footerText([{ label: "More", href }])).toThrow();
    }
    for (const footerLinks of [
      "[ ](tel:1)",
      "one",
      "[Show](javascript:alert(1))",
      "[]()",
      "[There](https://example.org)\n<a>",
    ])
      expect(() => validateLook({ modified: at, footerLinks })).toThrow();
    for (const label of [" ", "one\ntwo"])
      expect(() => footerText([{ label, href: "tel:123" }])).toThrow();
  });

  it("uses contrast pairs from the palette and escapes every label and address", async () => {
    const base = { ...siteData, publicUrl: root };
    const picture = `${root}header.jpg`;
    const look = {
      ...details,
      picture,
      footerLinks: footerText([{ label: "News & <img>", href: "https://example.org/?a=1&b=2" }]),
    };
    const html = renderIndex({ ...base, look }, []);
    expect(html).toContain(`class="banner" src="${picture}" alt=""`);
    expect(html).toContain('href="https://example.org/?a=1&amp;b=2"');
    expect(html).toContain("News &amp; &lt;img&gt;");
    for (const [accent, [day, night]] of Object.entries(ACCENTS)) {
      const shown = renderPage({ ...base, look: { ...look, accent } as LookData }, pageData);
      expect(shown).toContain(`--accent:${day}`);
      expect(shown).toContain(`--accent:${night}`);
      expect(shown).toContain("News &amp; &lt;img&gt;");
    }
    expect(
      renderPage(
        { ...base, look: { ...look, picture: "https://other.example/image.png" } },
        pageData,
      ),
    ).not.toContain("other.example");
    expect(
      renderPage({ ...base, look: { ...look, picture: "javascript:alert()" } }, pageData),
    ).not.toContain("javascript:");
    expect(renderPage(base, pageData)).not.toContain('class="banner"');
    const mark = await publicationFingerprint({ ...base, look }, []);
    for (const change of [
      { accent: "blue" as const },
      { picture: undefined },
      { footerLinks: undefined },
    ])
      expect(await publicationFingerprint({ ...base, look: { ...look, ...change } }, [])).not.toBe(
        mark,
      );
    expect(
      await publicationFingerprint({ ...base, look: { ...look, modified: new Date() } }, []),
    ).toBe(mark);
  });

  it("keeps appearance beside the site, checks its own version and preserves it on settings saves", async () => {
    const { repo, site, first, picture, header, lookUrl, storage } = await setup();
    const look = { ...details, picture };
    const styled = await repo.saveLook(site, look);
    expect(styled.look?.data).toEqual(look);
    expect(styled.look?.url).toBe(lookUrl);
    expect((await checkOwnerOnly({ storage, url: lookUrl, ownerWebId: owner })).private).toBe(true);
    expect((await repo.listSites()).items).toEqual([styled]);
    expect(await repo.saveLook(site, look)).toEqual(styled);
    await expect(repo.saveLook(site, details)).rejects.toThrow(/another tab/);
    await expect(repo.publish(site, first, first.data, true)).rejects.toThrow(/another tab/);
    const renamed = await repo.saveSite(styled, { ...site.data, name: "Later" });
    expect(renamed.look).toEqual(styled.look);
    const live = await repo.publish(renamed, first, first.data, true);
    const listing = await repo.listPages(live.site);
    expect(await repo.isCurrent(live.site, listing)).toBe(true);
    for (const path of ["index.html", `${first.data.slug}/index.html`]) {
      const html = await (await storage.read(new URL(path, repo.publicUrl(site)).href)).text();
      expect(html).toContain(header);
      expect(html).not.toContain(picture);
      expect(html).toContain("mailto:hello@example.org");
      expect(html).toContain("tel:+44123456789");
    }
    expect(await (await storage.read(header)).text()).toBe("image");
    const cleared = await repo.saveLook(live.site, { modified: at });
    expect(await repo.isCurrent(cleared, listing)).toBe(false);
    await expect(repo.saveLook(live.site, details)).rejects.toThrow(/another tab/);
    const updated = await repo.refreshPublic(cleared);
    expect(await repo.isCurrent(updated, listing)).toBe(true);
    await expect(storage.head(header)).rejects.toMatchObject({ code: "not-found" });
    expect((await repo.listSites()).items[0]?.look?.data).toEqual({ modified: at });
  });

  it("only takes a header from the same site's own pictures", async () => {
    const { repo, site, picture, storage } = await setup();
    const other = await repo.createSite("other", siteData);
    const elsewhere = await repo.addPicture(other, new Blob(["image"], { type: "image/png" }));
    const read = vi.spyOn(storage, "read");
    for (const url of [
      elsewhere,
      `${picture}?query`,
      `${picture}/more`,
      picture.replace("images/", "images/../images/"),
      "https://external.example/a.jpg",
      "data:text/plain,test",
    ]) {
      await expect(repo.saveLook(site, { ...details, picture: url })).rejects.toThrow();
      expect(read).not.toHaveBeenCalledWith(url);
    }
    await storage.delete(picture, { ifMatch: (await storage.head(picture)).etag as string });
    await expect(repo.saveLook(site, { ...details, picture })).rejects.toThrow();
  });

  it("leaves an unreadable look unchanged and makes the site available for writing", async () => {
    const { repo, site, first, storage, lookUrl, warning } = await setup();
    const body = await serializeLook(lookUrl, {
      ...details,
      picture: "https://external.example/image.png",
    });
    await storage.create(new URL("./", site.url).href, body, {
      name: "look.ttl",
      contentType: "text/turtle",
    });
    const [stored] = (await repo.listSites()).items;
    expect(stored?.look).toBeNull();
    expect(warning).toHaveBeenCalled();
    expect(
      await repo.savePage(stored as StoredSite, first, { ...first.data, title: "After" }),
    ).toBeDefined();
    await expect(repo.saveLook(stored as StoredSite, details)).rejects.toThrow();
    await expect(repo.publish(stored as StoredSite, first, first.data, true)).rejects.toThrow();
    expect(await (await storage.read(lookUrl)).text()).toBe(body);
    const gone = await repo.trashSite(stored as StoredSite);
    await repo.deleteSite(gone.site);
    expect(await (await storage.read(lookUrl)).text()).toBe(body);
  });

  it("takes the header down with the site, restores privately and removes only its own files", async () => {
    const { repo, site, first, storage, picture, header, lookUrl, pod } = await setup();
    const styled = await repo.saveLook(site, { ...details, picture });
    const page = await repo.savePage(styled, first, { ...first.data, image: picture });
    const removed = await repo.trashPage(styled, page);
    await repo.deletePage(styled, removed.page);
    expect(await storage.head(picture)).toBeDefined();
    const post = await repo.createPage(styled, "post", pageData);
    const live = await repo.publish(styled, post, post.data, true);
    const publicUrl = repo.publicUrl(live.site);
    const gone = await repo.trashSite(live.site);
    await expect(storage.head(header)).rejects.toMatchObject({ code: "not-found" });
    const restored = await repo.restoreSite(gone.site);
    // The memory pod exposes the root's owner-only access document as a file.
    const left = await filesUnder(pod, publicUrl);
    expect([...left.keys()]).toEqual([new URL(".acl", publicUrl).href]);
    expect((await checkOwnerOnly({ storage, url: publicUrl, ownerWebId: owner })).private).toBe(
      true,
    );
    left.delete(new URL(".acl", publicUrl).href);
    expect(left).toEqual(new Map());
    expect(restored.look).toEqual(styled.look);
    const again = await repo.refreshPublic(restored, true);
    expect(await storage.head(header)).toBeDefined();
    const unrelated = await storage.create(publicUrl, "mine", {
      name: "header-my-own.jpg",
      contentType: "image/jpeg",
    });
    const trash = await repo.trashSite(again);
    await repo.deleteSite(trash.site);
    for (const url of [header, picture, lookUrl])
      await expect(storage.head(url)).rejects.toMatchObject({ code: "not-found" });
    expect(await storage.head(unrelated.url)).toBeDefined();
  });
});

it.each([
  "remove",
  "replace",
])("finishes a request to %s a header after a failed delete", async (action) => {
  const { repo, site, first, picture, header, storage, wrap, fetch } = await setup();
  const draft = await repo.createPage(site, "draft", {
    ...pageData,
    slug: "draft",
    image: picture,
  });
  const gone = await repo.trashPage(site, draft);
  const styled = await repo.saveLook(site, { ...details, picture });
  const live = await repo.publish(styled, first, first.data, true);
  const next =
    action === "replace"
      ? await repo.addPicture(live.site, new Blob(["new"], { type: "image/png" }))
      : undefined;
  const saved = await repo.saveLook(live.site, { ...details, ...(next && { picture: next }) });
  const interrupted = publishRepository(
    wrap({
      async delete(url, options) {
        if (url === header) throw new Error("offline");
        await storage.delete(url, options);
      },
    }),
    fetch,
    owner,
  );
  await expect(interrupted.refreshPublic(saved)).rejects.toThrow("offline");
  // An older draft in Trash shared the picture. Its expiry must leave
  // the original available to identify the public copy on retry.
  await repo.deletePage(saved, gone.page);
  expect(await storage.head(picture)).toBeDefined();
  const reopened = publishRepository(storage, fetch, owner);
  const current = (await reopened.listSites()).items[0] as StoredSite;
  expect(await reopened.isCurrent(current, await reopened.listPages(current))).toBe(false);
  const finished = await reopened.refreshPublic(current);
  await expect(storage.head(header)).rejects.toMatchObject({ code: "not-found" });
  expect(await storage.head(picture)).toBeDefined();
  if (next) {
    const replacement = new URL(`header-${next.split("/").at(-1)}`, repo.publicUrl(site)).href;
    expect(await (await storage.read(replacement)).text()).toBe("new");
    await reopened.unpublish(finished, live.page);
    await expect(storage.head(replacement)).rejects.toMatchObject({ code: "not-found" });
  }
  expect(finished.etag).toBe(saved.etag);
});

it("uses only the current look when unpublishing one of several pages", async () => {
  const { repo, site, first, picture, header, storage } = await setup();
  const styled = await repo.saveLook(site, { ...details, picture });
  const live = await repo.publish(styled, first, first.data, true);
  const second = await repo.createPage(live.site, "second", { ...pageData, slug: "second" });
  const both = await repo.publish(live.site, second, second.data, false);
  const cleared = await repo.refreshPublic(await repo.saveLook(both.site, details));
  await expect(repo.unpublish(both.site, both.page)).rejects.toThrow(/another tab/);
  await repo.unpublish(cleared, both.page);
  await expect(storage.head(header)).rejects.toMatchObject({ code: "not-found" });
});

it("keeps and reports independent files at former header and page picture addresses", async () => {
  const { repo, site, first, picture, header, storage, warning } = await setup();
  const styled = await repo.saveLook(site, { ...details, picture });
  const live = await repo.publish(styled, first, { ...first.data, image: picture }, true);
  const pageCopy = `${repo.publicUrl(site)}${first.data.slug}/${picture.split("/").at(-1)}`;
  for (const url of [header, pageCopy])
    await storage.write(url, "other", {
      ifMatch: (await storage.head(url)).etag as string,
      contentType: "image/png",
    });
  const cleared = await repo.saveLook(live.site, details);
  await repo.publish(cleared, live.page, first.data, false);
  for (const url of [header, pageCopy]) {
    expect(await (await storage.read(url)).text()).toBe("other");
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(url));
  }
});

it("keeps a file replaced independently at a former header address", async () => {
  const { repo, site, first, picture, header, storage } = await setup();
  const styled = await repo.saveLook(site, { ...details, picture });
  const live = await repo.publish(styled, first, first.data, true);
  await storage.write(header, "other", {
    ifMatch: (await storage.head(header)).etag as string,
    contentType: "image/png",
  });
  await expect(repo.refreshPublic(live.site)).rejects.toThrow(/files left/);
  const trash = await repo.trashSite(live.site);
  await repo.deleteSite(trash.site);
  expect(await (await storage.read(header)).text()).toBe("other");
});

it("checks the content type before reusing or removing a header", async () => {
  const { repo, site, first, picture, header, storage } = await setup();
  const styled = await repo.saveLook(site, { ...details, picture });
  const live = await repo.publish(styled, first, first.data, true);
  await storage.write(header, "image", {
    ifMatch: (await storage.head(header)).etag as string,
    contentType: "text/plain",
  });
  await expect(repo.refreshPublic(live.site)).rejects.toThrow(/files left/);
  const trash = await repo.trashSite(live.site);
  await repo.deleteSite(trash.site);
  expect((await storage.read(header)).contentType).toBe("text/plain");
});

it("limits email links to a single address with optional subject and body", () => {
  const href = "mailto:hello@example.org?subject=Meet%20up&body=Friday";
  expect(footerLinks(footerText([{ label: "Write", href }]))[0]?.href).toBe(href);
  for (const suffix of [
    "?bcc=another@example.org",
    "?%63c=another@example.org",
    "?subject=News&cc=other",
    "%2cother%40example.org",
    ";other",
  ]) {
    expect(() =>
      footerText([{ label: "Write", href: `mailto:hello@example.org${suffix}` }]),
    ).toThrow();
  }
});

it("leaves other documents and unsupported links intact at the appearance address", async () => {
  const { storage, repo, site, lookUrl, warning } = await setup();
  expect(footerAddress("https://[")).toBe(false);
  expect(
    parseLook(
      lookUrl,
      entities.Look.build(lookUrl, {
        modified: at,
        footerLinks: "[One](file:///private)",
      }),
    ),
  ).toBeUndefined();
  const original = await entities.Site.serialize(lookUrl, siteData);
  await storage.create(new URL("./", site.url).href, original, {
    name: "look.ttl",
    contentType: "text/turtle",
  });
  expect((await repo.listSites()).items[0]?.look).toBeNull();
  expect(warning).toHaveBeenCalled();
  await expect(repo.saveLook(site, details)).rejects.toThrow();
  expect(await (await storage.read(lookUrl)).text()).toBe(original);
});

it("keeps unreadable settings separate from a lost connection", async () => {
  const { pod, storage, lookUrl, warning } = await setup();
  let fault: Error = new StorageError("forbidden", { url: lookUrl, method: "GET", status: 403 });
  const repo = publishRepository(
    pod.wrap({
      async readRdf(url, options) {
        if (url === lookUrl) throw fault;
        return storage.readRdf(url, options);
      },
    }),
    pod.fetch,
    owner,
    warning,
  );
  expect((await repo.listSites()).items[0]?.look).toBeNull();
  expect(warning).toHaveBeenCalledOnce();
  fault = new Error("offline");
  await expect(repo.listSites()).rejects.toThrow("offline");
});

it("accepts only the exact addresses it chose for the appearance and header", async () => {
  const { pod, storage, site, first, picture, lookUrl, header, repo } = await setup();
  const moved = publishRepository(
    pod.wrap({
      async create(parent, body, options) {
        const result = await storage.create(parent, body, options);
        if (result.url === header || result.url === lookUrl)
          return { ...result, url: `${parent}other` };
        return result;
      },
    }),
    pod.fetch,
    owner,
  );
  await expect(moved.saveLook(site, { ...details, picture })).rejects.toThrow(
    /different appearance/,
  );
  const exact = await repo.saveLook(site, { ...details, picture });
  await expect(moved.publish(exact, first, first.data, true)).rejects.toThrow(/did not finish/);
  expect((await checkOwnerOnly({ storage, url: header, ownerWebId: owner })).private).toBe(true);
  const live = await repo.refreshPublic(exact, true);
  const before = (await storage.head(header)).etag;
  const refreshed = await repo.refreshPublic(live);
  expect((await storage.head(header)).etag).toBe(before);
  const other = header.replace(/header-./, (value) =>
    value.endsWith("a") ? "header-b" : "header-a",
  );
  await storage.create(repo.publicUrl(live), "untouched", {
    name: other.split("/").at(-1) as string,
    contentType: "image/png",
  });
  await repo.trashSite(refreshed);
  expect(await (await storage.read(other)).text()).toBe("untouched");
});
