// AUTHORED-BY Claude Opus 5.6
// The whole app's state over a real repository, when the connection drops half way through.
import { openPublishRepository, type PageData } from "@jeswr/solid-publish";
import { expect, it, vi } from "vitest";
import { createPublishWorkspace } from "../src/apps/publish/state/workspace";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://interrupted.example/";
const owner = `${root}profile/card#me`;
const siteUrl = `${root}publish/notes/site.ttl`;
const url = `${root}publish/notes/pages/first.ttl`;
const at = new Date("2026-11-10T10:00:00Z");
const page: PageData = {
  title: "First",
  slug: "first",
  body: "Secret words",
  summary: "",
  kind: "post",
  status: "draft",
  position: 0,
  modified: at,
};
const open = async (fetch: typeof globalThis.fetch) => {
  const failure = vi.fn();
  const repository = await openPublishRepository(fetch, root, owner, {
    protocol: "solid",
    onWarning: () => {},
  });
  const workspace = createPublishWorkspace(repository, root, failure);
  await workspace.load();
  return { repository, workspace, failure };
};
async function published() {
  const { fetch } = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: `<${owner}> <http://www.w3.org/ns/pim/space#storage> <${root}>.`,
      },
      {
        path: ".acl",
        contentType: "text/turtle",
        body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#owner> a acl:Authorization; acl:agent <${owner}>; acl:accessTo <${root}>; acl:default <${root}>; acl:mode acl:Read,acl:Write,acl:Control.`,
      },
    ],
  });
  const { workspace } = await open(fetch);
  await workspace.createSite("notes", {
    name: "Notes",
    description: "",
    author: "Robin",
    theme: "paper",
    inLanguage: "en-GB",
    created: at,
    modified: at,
  }).saved;
  for (const [id, data] of [
    ["first", page],
    ["second", { ...page, title: "Second", slug: "second", body: "Other" }],
  ] as const) {
    const made = workspace.createPage(siteUrl, id, data);
    await made.saved;
    expect(await workspace.savePage(siteUrl, made.url, data, "publish", true)).toBe(true);
  }
  workspace.dispose();
  const readable = async () => {
    const files = ["index.html", "feed.xml", "first/index.html", "second/index.html"];
    const found = await Promise.all(
      files.map(async (file) => (await fetch(`${root}public/sites/notes/${file}`)).ok && file),
    );
    return found.filter(Boolean);
  };
  return { fetch, readable };
}
/** Everything fails once this many changes have been made. */
function stoppingAfter(fetch: typeof globalThis.fetch, changes: number) {
  let left = Number.POSITIVE_INFINITY;
  const stopping: typeof globalThis.fetch = async (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (!["GET", "HEAD"].includes(method)) left--;
    if (left < 0) throw new TypeError("Failed to fetch");
    return fetch(input, init);
  };
  return { stopping, start: () => (left = changes) };
}
const idle = (workspace: Awaited<ReturnType<typeof open>>["workspace"]) =>
  vi.waitFor(() =>
    expect(workspace.getSnapshot()).toMatchObject({ status: "ready", pending: 0, outdated: [] }),
  );

it("never publishes a site again when its deletion stopped, wherever that was", async () => {
  let deleted: unknown;
  let stop = 1;
  for (; !deleted; stop++) {
    const { fetch, readable } = await published();
    const { stopping, start } = stoppingAfter(fetch, stop);
    const first = await open(stopping);
    start();
    deleted = await first.workspace.trashSite(siteUrl);
    first.workspace.dispose();
    const left = await readable();
    const again = await open(fetch);
    await new Promise((done) => setTimeout(done, 20));
    await idle(again.workspace);
    expect(await readable()).toEqual(left);
    if (deleted) expect(left).toEqual([]);
    else expect(first.failure).toHaveBeenCalledWith(expect.stringMatching(/Delete it again/));
    if (again.workspace.getSnapshot().sites.length)
      expect(await again.workspace.trashSite(siteUrl)).toBeDefined();
    expect(again.workspace.getSnapshot().sites).toEqual([]);
    expect(again.workspace.getSnapshot().trash.sites).toHaveLength(1);
    expect(await readable()).toEqual([]);
  }
  expect(stop).toBeGreaterThan(8);
}, 60_000);

it("finishes an unpublish that stopped, and shows that page as a draft", async () => {
  const { fetch, readable } = await published();
  const { stopping, start } = stoppingAfter(fetch, 2);
  const first = await open(stopping);
  start();
  expect(await first.workspace.savePage(siteUrl, url, page, "unpublish")).toBe(false);
  expect(first.failure).toHaveBeenCalledWith(expect.stringMatching(/may still be public/));
  expect(first.workspace.getSnapshot().outdated).toEqual([siteUrl]);
  first.workspace.dispose();
  const { workspace } = await open(fetch);
  await vi.waitFor(async () => {
    expect(await readable()).toEqual(["index.html", "feed.xml", "second/index.html"]);
    const shown = workspace.getSnapshot().pages[siteUrl]?.find((entry) => entry.url === url);
    expect(shown?.data.status).toBe("draft");
  });
  await idle(workspace);
});
