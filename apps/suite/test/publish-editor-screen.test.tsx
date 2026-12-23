// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// The writing screen over a real repository and an in-memory storage: what is typed must be in
// storage, or on this device, whatever happens to the tab.
import type { PublishRepository } from "@jeswr/solid-publish";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PageEditor } from "../src/apps/publish/components/page-editor";
import { draftKey } from "../src/apps/publish/lib/editor";
import { pageUrlFor } from "../src/apps/publish/lib/route";
import { PublishProvider, usePublish } from "../src/apps/publish/state/publish-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const net = vi.hoisted(() => ({ online: true }));
vi.mock("@/shell/sync/connection-state", () => ({
  useConnectionState: () => (net.online ? "online" : "offline"),
}));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ context, actions, children }: Record<string, ReactNode>) => (
    <div>
      {context}
      {actions}
      {children}
    </div>
  ),
}));
vi.mock("../src/apps/publish/components/site-preview", () => ({ PreviewDialog: () => null }));
vi.mock("../src/apps/publish/components/body-editor", () => ({ BodyEditor: BodyStandIn }));
/** The real editor needs a layout; the browser specs drive it. */
function BodyStandIn(props: {
  before: ReactNode;
  opened: { markdown: string };
  onChange(text: string): void;
}) {
  return (
    <>
      {props.before}
      <output data-testid="opened">{props.opened.markdown}</output>
      <button type="button" onClick={() => props.onChange("Typed words")}>
        type
      </button>
    </>
  );
}

const root = "https://editor.demo.example/";
const owner = `${root}profile/card#me`;
const siteUrl = `${root}publish/notes/site.ttl`;
const url = pageUrlFor(siteUrl, "first");
let session: PodSession;
let repository: PublishRepository;
let view: Root;
let host: HTMLElement;
function podSession(): PodSession {
  const pod = createDemoPod({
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
  return {
    mode: "solid",
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    webId: owner,
    displayName: "Robin Fiction",
    storageUrl: root,
    subscribe: pod.subscribe,
    reset: async () => {},
  } as PodSession;
}
function Screen() {
  const { snapshot, repository: opened } = usePublish();
  repository = opened;
  const site = snapshot.sites[0];
  if (snapshot.status !== "ready" || !site) return <p>loading</p>;
  const pages = snapshot.pages[site.url] ?? [];
  return (
    <PageEditor
      site={site}
      pages={pages}
      url={url}
      stored={pages.find((page) => page.url === url)}
      fresh="post"
    />
  );
}
const settle = (ms = 0) =>
  act(async () => void (await new Promise((done) => setTimeout(done, ms))));
async function open() {
  host = document.createElement("div");
  document.body.append(host);
  view = createRoot(host);
  await act(async () =>
    view.render(
      <PublishProvider session={session} fallback={() => <p>connecting</p>}>
        <Screen />
      </PublishProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await settle();
    expect(title()).toBeTruthy();
  });
}
async function close() {
  await act(async () => view.unmount());
  host.remove();
}
const title = () => host.querySelector<HTMLTextAreaElement>("#pub-title") as HTMLTextAreaElement;
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (entry) => entry.textContent === name || entry.getAttribute("aria-label") === name,
  );
const press = (name: string) => act(async () => button(name)?.click());
async function write(words: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      title(),
      words,
    );
    title().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const flush = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));
const state = () => host.querySelector(".pub-save-state")?.textContent;
const saved = () =>
  vi.waitFor(async () => {
    await settle();
    expect(state()).toBe("Saved");
  });
async function storedPage() {
  const [site] = (await repository.listSites()).items;
  if (!site) throw new Error("No site");
  return (await repository.listPages(site)).items.find((page) => page.url === url);
}
const key = () => draftKey(owner, `solid:${root}`, url);

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  net.online = true;
  localStorage.clear();
  session = podSession();
  const { openPublishRepository } = await import("@jeswr/solid-publish");
  repository = await openPublishRepository(session.fetch, root, owner, { protocol: "solid" });
  const at = new Date("2026-11-10T10:00:00Z");
  await repository.createSite("notes", {
    name: "Notes",
    description: "",
    author: "Robin",
    theme: "paper",
    inLanguage: "en-GB",
    created: at,
    modified: at,
  });
});
afterEach(async () => {
  await close();
});

it("stores nothing for a page nobody wrote in, then everything written, and reopens it", async () => {
  await open();
  await flush();
  expect(await storedPage()).toBeUndefined();
  await write("Tides");
  await press("type");
  expect(localStorage.getItem(key())).toContain("Typed words");
  await flush();
  await saved();
  expect((await storedPage())?.data).toMatchObject({
    title: "Tides",
    slug: "tides",
    body: "Typed words",
    status: "draft",
  });
  expect(localStorage.getItem(key())).toBeNull();
  await close();
  await open();
  expect(title().value).toBe("Tides");
  expect(host.querySelector("output")?.textContent).toBe("Typed words");
});
it("saves the last words when the screen closes at once", async () => {
  await open();
  await write("Gone in a second");
  await close();
  await vi.waitFor(async () => expect((await storedPage())?.data.title).toBe("Gone in a second"));
  await open();
});
it("keeps words on this device while offline, brings them back, and then saves them", async () => {
  await open();
  net.online = false;
  await write("Written on a train");
  await flush();
  expect(state()).toBe("Offline");
  expect(host.textContent).toContain("Your writing is kept on this device until you reconnect.");
  await close();
  expect(await storedPage()).toBeUndefined();
  net.online = true;
  await open();
  expect(title().value).toBe("Written on a train");
  await flush();
  await saved();
  expect((await storedPage())?.data.title).toBe("Written on a train");
});
async function changeElsewhere(words: string) {
  const [site] = (await repository.listSites()).items;
  const page = await storedPage();
  if (!site || !page) throw new Error("Nothing to change");
  await repository.savePage(site, page, { ...page.data, title: words, modified: new Date() });
}
it.each([
  ["Keep this version", "Mine"],
  ["Use the other version", "Theirs"],
])("never overwrites another device's words without asking: %s", async (choice, kept) => {
  await open();
  await write("Start");
  await flush();
  await saved();
  await changeElsewhere("Theirs");
  await write("Mine");
  await flush();
  await vi.waitFor(async () => {
    await settle();
    expect(host.querySelector(".pub-conflict")).toBeTruthy();
  });
  expect((await storedPage())?.data.title).toBe("Theirs");
  // Typing on doesn't slip past the question.
  await write("Mine");
  await flush();
  expect((await storedPage())?.data.title).toBe("Theirs");
  await press(choice);
  await saved();
  expect(title().value).toBe(kept);
  expect((await storedPage())?.data.title).toBe(kept);
  expect(host.querySelector(".pub-conflict")).toBeNull();
});
it("publishes, keeps later edits private until Update, and can drop them", async () => {
  await open();
  await press("Publish");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await write("Public words");
  await press("Publish");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Anyone on the web");
  await press("Publish now");
  await vi.waitFor(async () => {
    await settle();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("is live");
  });
  await press("Keep writing");
  const address = `${root}public/sites/notes/public-words/index.html`;
  const live = async () => (await session.fetch(address)).text();
  expect(await live()).toContain("Public words");
  await write("Second thoughts");
  await flush();
  await saved();
  expect(await live()).not.toContain("Second thoughts");
  expect((await storedPage())?.changes?.data.title).toBe("Second thoughts");
  // The address was given to readers, so a new title leaves it alone.
  expect((await storedPage())?.changes?.data.slug).toBe("public-words");
  await press("Update");
  await vi.waitFor(async () => expect(await live()).toContain("Second thoughts"));
  await vi.waitFor(async () => {
    await settle();
    expect(button("Update")?.disabled).toBe(true);
  });
  expect((await storedPage())?.changes).toBeUndefined();
});
