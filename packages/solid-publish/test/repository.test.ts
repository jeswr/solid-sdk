// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
import { checkOwnerOnly, readWac } from "@jeswr/pod-access";
import { readGrants, setGrants } from "@jeswr/pod-access/roles";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import {
  openPublishRepository,
  parsePage,
  publishRepository,
  RetainedFilesError,
  SiteClosedError,
  type StoredPage,
  type StoredSite,
} from "../src/index.js";
import { at, editSourceDirectly, owner, pageData, podFixture, root, siteData } from "./fixtures.js";

async function prepared() {
  const pod = await podFixture();
  const repo = publishRepository(pod.storage, pod.fetch, owner);
  const site = await repo.createSite("field", siteData);
  const page = await repo.createPage(site, "first", pageData);
  return { ...pod, repo, site, page };
}
describe("pod source, Type Index and public artifacts", () => {
  it("opens through shared capability discovery and storage APIs", async () => {
    const pod = await podFixture();
    const repo = await openPublishRepository(pod.fetch, root, owner);
    expect((await repo.listSites()).items).toEqual([]);
    const known = await openPublishRepository(pod.fetch, root, owner, { protocol: "solid" });
    expect((await known.listSites()).items).toEqual([]);
  });
  it("opens a pod whose root the public may list but not read inside", async () => {
    // The Community Solid Server gives every new pod these rules; Publish could not open at all.
    const pod = await podFixture();
    const acl = `${root}.acl`;
    const current = await pod.storage.read(acl);
    const body = `${await current.text()} <#public> a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#agentClass> <http://xmlns.com/foaf/0.1/Agent>; <http://www.w3.org/ns/auth/acl#accessTo> <${root}>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.`;
    await pod.storage.write(acl, body, {
      ifMatch: current.etag as string,
      contentType: "text/turtle",
    });
    const repo = await openPublishRepository(pod.fetch, root, owner, { protocol: "solid" });
    expect((await repo.listSites()).items).toEqual([]);
  });
  it("publishes on an ACP pod: the pages are public, their sources stay the owner's", async () => {
    // Publish only knew WAC, so it refused every pod on a server set up with ACP.
    const pod = await podFixture(owner, "acp");
    const repo = await openPublishRepository(pod.fetch, root, owner, { protocol: "solid" });
    const site = await repo.createSite("field", siteData);
    const page = await repo.createPage(site, "first", pageData);
    await repo.publish(site, page, pageData, true);
    const access = (url: string) =>
      checkOwnerOnly({ storage: pod.storage, url, ownerWebId: owner, acpDialect: "css" });
    expect(await access(page.url)).toEqual({ private: true });
    expect(await access(`${repo.publicUrl(site)}index.html`)).toMatchObject({ private: false });
    expect((await repo.listSites()).items).toHaveLength(1);
    const discovered = await openPublishRepository(pod.fetch, root, owner);
    expect((await discovered.listSites()).items).toHaveLength(1);
  });
  it("says what is left in an unpublished folder stays readable on ACP, and never reuses it", async () => {
    // The site's public rule reaches every folder below it, whatever a folder's own rules say,
    // so Publish used to call files owner-only that anyone could still read.
    const pod = await podFixture(owner, "acp");
    const warning = vi.fn();
    const repo = publishRepository(pod.storage, pod.fetch, owner, warning);
    let site = await repo.createSite("field", siteData);
    const pages = [];
    for (const slug of ["one", "two"]) {
      const page = await repo.createPage(site, slug, { ...pageData, slug });
      const published = await repo.publish(site, page, page.data, true);
      site = published.site;
      pages.push(published.page);
    }
    const folder = `${repo.publicUrl(site)}two/`;
    await pod.storage.create(folder, "mine", { name: "extra.txt", contentType: "text/plain" });
    const left = await repo.unpublish(site, pages[1] as (typeof pages)[number]);
    expect(
      await checkOwnerOnly({
        ...{ storage: pod.storage, url: `${folder}extra.txt`, ownerWebId: owner },
        acpDialect: "css",
      }),
    ).toMatchObject({ private: false });
    expect(warning.mock.calls.flat().join()).toContain("others may still be able to read");
    expect(warning.mock.calls.flat().join()).not.toContain("now owner-only");
    await expect(repo.publish(left.site, left.page, left.page.data, true)).rejects.toBeInstanceOf(
      RetainedFilesError,
    );
  });
  it("keeps updating an ACP site whose live page folder has sharing of its own", async () => {
    const pod = await podFixture(owner, "acp");
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    const created = await repo.createSite("field", siteData);
    const page = await repo.createPage(created, "first", pageData);
    const live = await repo.publish(created, page, page.data, true);
    const folder = `${repo.publicUrl(live.site)}${pageData.slug}/`;
    const options = {
      ...{ fetch: pod.fetch, webId: owner, root, model: "acp" as const },
      kind: "folder" as const,
    };
    const expected = await readGrants(folder, options);
    const agent = (id: string, role: "manager" | "editor") => ({
      ...{ agent: { type: "webid" as const, id }, role, inherited: false, source: "" },
    });
    const shared = [agent(owner, "manager"), agent("https://bob.example/#me", "editor")];
    const result = await setGrants([folder], shared, { ...options, expected, ownOnly: true });
    expect(result.failed).toEqual([]);
    const before = pod.calls.length;
    const changed = { ...live.page.data, title: "A new title" };
    await repo.publish(live.site, live.page, changed, true);
    const html = await (await pod.fetch(`${folder}index.html`)).text();
    expect(html).toContain("A new title");
    expect(pod.calls.slice(before).filter(({ method }) => method === "PUT")).toEqual([]);
    expect((await readGrants(folder, options)).grants).toContainEqual(
      expect.objectContaining({
        agent: { type: "webid", id: "https://bob.example/#me" },
        role: "editor",
        inherited: false,
      }),
    );
  });
  it("keeps updating a site whose page folder is open to everyone by a rule of its own", async () => {
    const pod = await podFixture();
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    const created = await repo.createSite("field", siteData);
    const page = await repo.createPage(created, "first", pageData);
    const live = await repo.publish(created, page, page.data, true);
    const folder = `${repo.publicUrl(live.site)}${pageData.slug}/`;
    const options = {
      ...{ fetch: pod.fetch, webId: owner, root, model: "wac" as const },
      kind: "folder" as const,
    };
    const grant = (agent: { type: "webid"; id: string } | { type: "public" }, role: string) => ({
      ...{ agent, role: role as "manager" | "viewer", inherited: false, source: "" },
    });
    const own = [
      grant({ type: "webid", id: owner }, "manager"),
      grant({ type: "webid", id: "https://bob.example/#me" }, "editor"),
      grant({ type: "public" }, "viewer"),
    ];
    const expected = await readGrants(folder, options);
    const result = await setGrants([folder], own, { ...options, expected, ownOnly: true });
    expect(result.failed).toEqual([]);
    const before = pod.calls.length;
    const changed = { ...live.page.data, title: "A new title" };
    await repo.publish(live.site, live.page, changed, true);
    const html = await (await pod.fetch(`${folder}index.html`)).text();
    expect(html).toContain("A new title");
    expect(pod.calls.slice(before).filter(({ method }) => method === "PUT")).toEqual([]);
    expect((await readGrants(folder, options)).grants).toContainEqual(
      expect.objectContaining({
        agent: { type: "webid", id: "https://bob.example/#me" },
        role: "editor",
        inherited: false,
      }),
    );
  });
  it.each([
    "wac",
    "acp",
  ] as const)("keeps a site closed that its owner made private elsewhere, until told to reopen it (%s)", async (model) => {
    // Any later change, even of the site's name, made it public again without a word.
    const pod = await podFixture(owner, model);
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    const created = await repo.createSite("field", siteData);
    expect(await repo.isClosed(created)).toBe(false);
    const pages = [];
    let site = created;
    for (const slug of ["one", "two", "three"]) {
      const page = await repo.createPage(site, slug, { ...pageData, slug });
      if (slug === "three") {
        pages.push(page);
        continue;
      }
      const live = await repo.publish(site, page, page.data, true);
      site = live.site;
      pages.push(live.page);
    }
    const [one, two, three] = pages as [StoredPage, StoredPage, StoredPage];
    const front = repo.publicUrl(site);
    const makePrivate = async (url: string) => {
      const options = {
        ...{ fetch: pod.fetch, webId: owner, root, model },
        kind: "folder" as const,
      };
      const expected = await readGrants(url, options);
      const mine = {
        ...{ agent: { type: "webid" as const, id: owner }, role: "manager" as const },
        ...{ inherited: false, source: "" },
      };
      const done = await setGrants([url], [mine], { ...options, expected, ownOnly: true });
      expect(done.failed).toEqual([]);
    };
    const isPublic = async (path: string) =>
      !(
        await checkOwnerOnly({
          ...{ storage: pod.storage, url: `${front}${path}`, ownerWebId: owner },
          ...(model === "acp" ? { acpDialect: "css" as const } : {}),
        })
      ).private;
    expect(await repo.isClosed(site)).toBe(false);
    expect(await isPublic("one/index.html")).toBe(true);
    await makePrivate(front);
    await makePrivate(`${front}one/`);
    expect(await repo.isClosed(site)).toBe(true);
    // A new name still reaches the files, but not the readers.
    site = await repo.refreshPublic(await repo.saveSite(site, { ...siteData, name: "Renamed" }));
    expect(await (await pod.fetch(`${front}two/index.html`)).text()).toContain("Renamed");
    for (const path of ["index.html", "one/index.html", "two/index.html"])
      expect(await isPublic(path), path).toBe(false);
    await expect(repo.publish(site, three, three.data, true)).rejects.toBeInstanceOf(
      SiteClosedError,
    );
    const left = await repo.unpublish(site, two);
    expect(await repo.isClosed(left.site)).toBe(true);
    // Asked for: everything that is published can be read again.
    const back = await repo.publish(left.site, three, three.data, "reopen");
    expect(await repo.isClosed(back.site)).toBe(false);
    for (const path of ["index.html", "one/index.html", "three/index.html"])
      expect(await isPublic(path), path).toBe(true);
    expect(one.data.status).toBe("published");
    // An unpublish that stopped part of the way is finished first, and doesn't stop the reopening.
    await makePrivate(front);
    const write: typeof pod.storage.write = async (url, ...rest) => {
      if (url === back.page.url) throw new Error("offline");
      return pod.storage.write(url, ...rest);
    };
    const failing = publishRepository(pod.wrap({ write }), pod.fetch, owner);
    await expect(failing.unpublish(back.site, back.page)).rejects.toThrow("didn't finish");
    const [current] = (await repo.listSites()).items as [StoredSite];
    const reopened = await repo.refreshPublic(current, true);
    expect(await repo.isClosed(reopened)).toBe(false);
    expect(await isPublic("one/index.html")).toBe(true);
  });
  it.each([
    "wac",
    "acp",
  ] as const)("checks the edited source's own permissions once per publish (%s)", async (model) => {
    const pod = await podFixture(owner, model);
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    const created = await repo.createSite("field", siteData);
    const page = await repo.createPage(created, "first", pageData);
    const live = await repo.publish(created, page, page.data, true);
    const policy = live.page.url + (model === "acp" ? ".acr" : ".acl");
    const before = pod.calls.length;
    await repo.publish(live.site, live.page, { ...live.page.data, title: "New title" }, false);
    const checks = pod.calls
      .slice(before)
      .filter(({ method, url }) => method === "GET" && url === policy);
    expect(checks).toHaveLength(1);
  });
  it.each([
    "wac",
    "acp",
  ] as const)("never reopens a site closed while its public files are being refreshed (%s)", async (model) => {
    const pod = await podFixture(owner, model);
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    const created = await repo.createSite("field", siteData);
    const page = await repo.createPage(created, "first", pageData);
    const { site } = await repo.publish(created, page, page.data, true);
    const front = repo.publicUrl(site);
    const options = { fetch: pod.fetch, webId: owner, root, model, kind: "folder" as const };
    let closedAt = 0;
    const write: typeof pod.storage.write = async (url, ...args) => {
      const result = await pod.storage.write(url, ...args);
      if (url === `${front}index.html`) {
        const expected = await readGrants(front, options);
        const done = await setGrants(
          [front],
          expected.grants.filter(({ agent }) => agent.type === "webid" && agent.id === owner),
          { ...options, expected, ownOnly: true },
        );
        expect(done.failed).toEqual([]);
        closedAt = pod.calls.length;
      }
      return result;
    };
    const editing = publishRepository(pod.wrap({ write }), pod.fetch, owner);
    const updated = await editing.refreshPublic(
      await repo.saveSite(site, { ...siteData, name: "Our new site" }),
    );
    expect(closedAt).toBeGreaterThan(0);
    expect(await repo.isClosed(updated)).toBe(true);
    expect(pod.calls.slice(closedAt).filter(({ method }) => method === "PUT")).toEqual([]);
    expect(
      await checkOwnerOnly({
        storage: pod.storage,
        url: `${front}${pageData.slug}/index.html`,
        ownerWebId: owner,
        ...(model === "acp" ? { acpDialect: "css" as const } : {}),
      }),
    ).toEqual({ private: true });
  });

  it("lets go of a public address whose files were all deleted in another app", async () => {
    const pod = await podFixture(owner);
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    const site = await repo.createSite("field", siteData);
    const page = await repo.createPage(site, "one", { ...pageData, slug: "one" });
    const live = await repo.publish(site, page, page.data, true);
    const erase = async (url: string, recursive = false) => {
      const { etag } = await pod.storage.head(url);
      await pod.storage.delete(url, { recursive, ifMatch: etag as string });
    };
    await erase(repo.publicUrl(site), true);
    expect(await repo.isClosed(live.site)).toBe(false);
    await erase(live.page.url);
    expect((await repo.refreshPublic(live.site)).data.publicUrl).toBeUndefined();
  });
  it("saves on a server that sends no version with a write, unless another writer got in", async () => {
    // Community Solid Server's PUT has no ETag, so no site could be created there at all.
    const pod = await podFixture();
    let interfere = false;
    const repo = publishRepository(
      pod.wrap({
        write: async (url, body, options) => {
          const saved = await pod.storage.write(url, body, options);
          if (interfere)
            await pod.storage.write(url, `${body} `, { ...options, ifMatch: saved.etag as string });
          return { ...saved, etagSource: "follow-up" };
        },
      }),
      pod.fetch,
      owner,
    );
    const site = await repo.createSite("field", siteData);
    expect((await repo.listSites()).items).toEqual([site]);
    const page = await repo.createPage(site, "first", pageData);
    const saved = await repo.savePage(site, page, { ...pageData, title: "Second thoughts" });
    expect((await repo.listPages(site)).items).toEqual([saved]);
    const renamed = await repo.saveSite(site, { ...siteData, name: "Renamed" });
    interfere = true;
    await expect(repo.saveSite(renamed, siteData)).rejects.toThrow(/confirm its own version/);
  });
  it("keeps RDF owner-only, registers WebSite privately and publishes only rendered resources", async () => {
    const { storage, repo, site, page, calls } = await prepared();
    expect((await repo.listSites()).items.map((s) => s.url)).toEqual([site.url]);
    expect((await repo.listPages(site)).items.map((p) => p.url)).toEqual([page.url]);
    const indexBody = await (await storage.read(`${root}settings/privateTypeIndex.ttl`)).text();
    expect(indexBody).toContain("https://schema.org/WebSite");
    expect(indexBody).toContain(site.url);
    for (const url of [
      `${root}publish/`,
      `${root}publish/field/`,
      site.url,
      page.url,
      `${root}settings/privateTypeIndex.ttl`,
      `${root}settings/prefs.ttl`,
    ]) {
      const policy = readWac(
        await storage.readRdf(`${url}.acl`).then((r) => r.dataset),
        url,
        `${url}.acl`,
      );
      expect(policy.grants).toHaveLength(1);
      expect(policy.grants[0]?.who).toEqual([[{ kind: "agent", webId: owner }]]);
      expect(policy.grants[0]?.modes).toContain("control");
    }
    const before = calls.length;
    await expect(repo.publish(site, page, pageData, false)).rejects.toThrow(/Confirm/);
    expect(calls).toHaveLength(before);
    await expect(storage.head(repo.publicUrl(site))).rejects.toMatchObject({ code: "not-found" });
    const result = await repo.publish(site, page, { ...pageData, published: at }, true);
    const publicRoot = repo.publicUrl(site);
    expect(result.site.data.publicUrl).toBe(publicRoot);
    expect(result.page.data.status).toBe("published");
    const html = await storage.read(`${publicRoot}${pageData.slug}/index.html`);
    expect(html.contentType).toBe("text/html; charset=utf-8");
    expect(await html.text()).toContain("<strong>Hello</strong>");
    expect(await (await storage.read(`${publicRoot}index.html`)).text()).toContain(pageData.title);
    expect((await storage.read(`${publicRoot}feed.xml`)).contentType).toBe(
      "application/rss+xml; charset=utf-8",
    );
    const publicPolicy = readWac(
      (await storage.readRdf(`${publicRoot}.acl`)).dataset,
      publicRoot,
      `${publicRoot}.acl`,
    );
    const publicGrant = publicPolicy.grants.find((g) => g.who[0]?.[0]?.kind === "public");
    expect(publicGrant?.modes).toEqual(new Set(["read"]));
    expect(publicGrant?.appliesTo).toBe("both");
    expect(
      calls
        .filter((c) => c.method === "PUT" && String(c.body).includes("foaf/0.1/Agent"))
        .map((c) => c.url),
    ).toEqual([`${publicRoot}.acl`]);
    expect(parsePage(page.url, (await storage.readRdf(page.url)).dataset)?.status).toBe(
      "published",
    );
    expect(await storage.head(`${root}publish/.acl`)).toBeDefined();
    await expect(storage.head(`${root}public/.acl`)).rejects.toMatchObject({ code: "not-found" });
    await expect(storage.head(`${root}public/sites/.acl`)).rejects.toMatchObject({
      code: "not-found",
    });
    const update = await repo.publish(
      result.site,
      result.page,
      { ...result.page.data, body: "Updated **words**", slug: "a-new-title" },
      false,
    );
    await expect(storage.head(`${publicRoot}${pageData.slug}/index.html`)).rejects.toMatchObject({
      code: "not-found",
    });
    expect(await (await storage.read(`${publicRoot}a-new-title/index.html`)).text()).toContain(
      "Updated <strong>words</strong>",
    );
    const unpublished = await repo.unpublish(update.site, update.page);
    expect(unpublished.site.data.publicUrl).toBeUndefined();
    expect(unpublished.page.data.status).toBe("draft");
    for (const path of ["index.html", "feed.xml", "a-new-title/", "a-new-title/index.html"])
      await expect(storage.head(`${publicRoot}${path}`)).rejects.toMatchObject({
        code: "not-found",
      });
    await expect(
      repo.publish(unpublished.site, unpublished.page, unpublished.page.data, false),
    ).rejects.toThrow(/Confirm/);
    // Unpublishing again is idempotent for absent output bytes.
    const again = await repo.unpublish(unpublished.site, unpublished.page);
    expect(again.page.data.status).toBe("draft");
  });
  it("includes only published pages in navigation and only posts in RSS; refreshes settings", async () => {
    const { repo, storage, site, page } = await prepared();
    let result = await repo.publish(site, page, { ...pageData, published: at }, true);
    const about = await repo.createPage(result.site, "about", {
      ...pageData,
      slug: "about",
      title: "About",
      kind: "page",
      position: 1,
    });
    result = await repo.publish(result.site, about, { ...about.data, published: at }, false);
    await repo.createPage(result.site, "secret", {
      ...pageData,
      slug: "secret",
      title: "Hidden",
      position: 2,
    });
    const savedSite = await repo.saveSite(result.site, {
      ...siteData,
      name: "Renamed",
      theme: "garden",
      publicUrl: "https://evil.example/",
    });
    expect(savedSite.data.publicUrl).toBe(repo.publicUrl(site));
    const refreshed = await repo.refreshPublic(savedSite);
    expect(refreshed.data.name).toBe("Renamed");
    const index = await (await storage.read(`${repo.publicUrl(site)}index.html`)).text();
    expect(index).toContain('class="garden"');
    expect(index).toContain(">About</a>");
    expect(index).not.toContain("Hidden");
    const feed = await (await storage.read(`${repo.publicUrl(site)}feed.xml`)).text();
    expect(feed).not.toContain("<title>About</title>");
    const unpublished = await repo.unpublish(refreshed, result.page);
    expect(unpublished.site.data.publicUrl).toBeDefined();
    expect(await (await storage.read(`${repo.publicUrl(site)}index.html`)).text()).not.toContain(
      ">About</a>",
    );
  });
  it("lists multiple websites in name order", async () => {
    const { repo } = await prepared();
    await repo.createSite("another", { ...siteData, name: "A new site" });
    expect((await repo.listSites()).items.map((site) => site.data.name)).toEqual([
      "A new site",
      "Field notes",
    ]);
  });
  it("validates duplicate slugs, invalid ids and all site/page scope boundaries before writes", async () => {
    const { repo, site, page, storage, calls } = await prepared();
    await expect(repo.createPage(site, "second", pageData)).rejects.toThrow(/already uses/);
    const second = await repo.createPage(site, "second", { ...pageData, slug: "second" });
    await expect(repo.savePage(site, second, pageData)).rejects.toThrow(/already uses/);
    const count = calls.length;
    const foreignSite = { ...site, url: "https://evil.example/publish/field/site.ttl" };
    expect(() => repo.publicUrl(foreignSite)).toThrow();
    await expect(repo.saveSite(foreignSite, siteData)).rejects.toThrow();
    await expect(repo.listPages(foreignSite)).rejects.toThrow();
    await expect(repo.createSite("../x", siteData)).rejects.toThrow();
    await expect(repo.createPage(site, "bad/id", pageData)).rejects.toThrow();
    await expect(
      repo.savePage(site, { ...page, url: `${root}private.ttl` }, pageData),
    ).rejects.toThrow();
    await expect(repo.unpublish(site, { ...page, url: `${root}private.ttl` })).rejects.toThrow();
    await expect(
      repo.publish(site, { ...page, url: `${root}private.ttl` }, pageData, true),
    ).rejects.toThrow();
    expect(calls).toHaveLength(count);
    await expect(repo.refreshPublic(site)).rejects.toThrow(/Confirm/);
    const edited = await repo.savePage(site, page, { ...pageData, body: "A private edit" });
    expect(edited.data.body).toBe("A private edit");
    await expect(repo.savePage(site, page, pageData)).rejects.toMatchObject({
      code: "precondition-failed",
    });
    const version = await storage.head(site.url);
    await storage.write(site.url, "", {
      ifMatch: version.etag as string,
      contentType: "text/turtle",
    });
    expect(await repo.listSites()).toEqual({ items: [], trash: [], invalid: [{ url: site.url }] });
  });
  it("refuses unsupported protocols and unavailable/changed access controls without source content", async () => {
    expect(() =>
      publishRepository(createMemoryStorage({ protocol: "lws", root }), globalThis.fetch, owner),
    ).toThrow(/stable/);
    const pod = await podFixture();
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    pod.intercept((url, init) =>
      init.method === "PUT" && url.endsWith(".acl")
        ? new Response(null, { status: 412 })
        : undefined,
    );
    await expect(repo.createSite("refused", siteData)).rejects.toThrow(/permissions/);
    await expect(pod.storage.head(`${root}publish/refused/site.ttl`)).rejects.toMatchObject({
      code: "not-found",
    });
    pod.intercept((url, init) =>
      init.method === "HEAD" && url === `${root}publish/` ? new Response(null) : undefined,
    );
    await expect(repo.listSites()).resolves.toMatchObject({ items: [] });
  });
  it("propagates permission and listing errors, refuses missing/weak validators and ignores foreign members", async () => {
    const pod = await podFixture();
    const noVersions = publishRepository(
      pod.wrap({
        readRdf: async (url, options) => ({
          ...(await pod.storage.readRdf(url, options)),
          etag: null,
        }),
      }),
      pod.fetch,
      owner,
    );
    const repo = publishRepository(pod.storage, pod.fetch, owner);
    const site = await repo.createSite("field", siteData);
    expect(await noVersions.listSites()).toEqual({
      items: [],
      trash: [],
      invalid: [{ url: site.url }],
    });
    const weakVersions = publishRepository(
      pod.wrap({
        readRdf: async (url, options) => ({
          ...(await pod.storage.readRdf(url, options)),
          etag: 'W/"1"',
        }),
      }),
      pod.fetch,
      owner,
    );
    expect(await weakVersions.listSites()).toEqual({
      items: [],
      trash: [],
      invalid: [{ url: site.url }],
    });
    await expect(repo.listPages(site)).resolves.toEqual({ items: [], trash: [], invalid: [] });
    await pod.storage.create(`${root}publish/`, "ignored", {
      name: "not-a-site.txt",
      contentType: "text/plain",
    });
    await pod.storage.create(`${root}publish/`, null, { name: "BadKey", kind: "container" });
    await pod.storage.create(`${root}publish/`, null, { name: "empty", kind: "container" });
    expect((await repo.listSites()).items).toHaveLength(1);
    const broken = publishRepository(
      pod.wrap({
        // biome-ignore lint/correctness/useYield: the listing fails before its first member
        listAll: async function* () {
          throw new StorageError("forbidden", { url: root, method: "GET", status: 403 });
        },
      }),
      pod.fetch,
      owner,
    );
    await expect(broken.listSites()).rejects.toMatchObject({ code: "forbidden" });
    const deniedPages = publishRepository(
      pod.wrap({
        listAll: (url) => {
          if (url.endsWith("pages/")) throw new Error("offline");
          return pod.storage.listAll(url);
        },
      }),
      pod.fetch,
      owner,
    );
    await expect(deniedPages.listPages(site)).rejects.toThrow("offline");
  });
  it("reports partial publication failures and can recover from the authoritative source", async () => {
    const { storage, fetch, site, page } = await prepared();
    const broken = publishRepository(
      {
        ...storage,
        write: async (url, body, options) => {
          if (url.includes("/public/")) throw new Error("offline");
          return storage.write(url, body, options);
        },
        create: async (parent, body, options) => {
          if (options?.name === "index.html") throw new Error("offline");
          return storage.create(parent, body, options);
        },
      },
      fetch,
      owner,
    );
    await expect(broken.publish(site, page, pageData, true)).rejects.toThrow(/source was saved/);
    const repo = publishRepository(storage, fetch, owner);
    const recoveredSite = (await repo.listSites()).items[0];
    const recoveredPage = (await repo.listPages(site)).items[0];
    expect(recoveredSite).toBeDefined();
    expect(recoveredPage?.data.status).toBe("published");
    const published = await repo.publish(
      recoveredSite as typeof site,
      recoveredPage as typeof page,
      pageData,
      true,
    );
    const noDelete = publishRepository(
      {
        ...storage,
        delete: async () => {
          throw new Error("offline");
        },
      },
      fetch,
      owner,
    );
    await expect(noDelete.unpublish(published.site, published.page)).rejects.toMatchObject({
      cause: { message: "offline" },
    });
    expect(parsePage(page.url, (await storage.readRdf(page.url)).dataset)?.status).toBe(
      "published",
    );
    const done = await repo.unpublish(published.site, published.page);
    expect(done.page.data.status).toBe("draft");
  });
  it("requires current site/page versions before publication side effects", async () => {
    const { repo, storage, site, page } = await prepared();
    const result = await repo.publish(site, page, pageData, true);
    const next = await editSourceDirectly(storage, result.page, {
      ...result.page.data,
      body: "newer",
    });
    await expect(repo.unpublish(result.site, result.page)).rejects.toThrow();
    expect((await storage.read(`${repo.publicUrl(site)}${pageData.slug}/index.html`)).status).toBe(
      200,
    );
    expect(next.etag).not.toBe(result.page.etag);
  });
});
