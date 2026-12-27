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
