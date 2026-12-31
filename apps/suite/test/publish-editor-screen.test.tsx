// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// The writing screen over a real repository and an in-memory storage: what is typed must be in
// storage, or on this device, whatever happens to the tab.
import type { PublishRepository } from "@jeswr/solid-publish";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PageEditor } from "../src/apps/publish/components/page-editor";
import { pageUrlFor } from "../src/apps/publish/lib/address";
import { draftKey, editorDraft, keepDraft, recoverDraft } from "../src/apps/publish/lib/editor";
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
vi.mock("../src/apps/publish/components/site-preview", () => ({
  PreviewDialog: () => null,
  useSiteHtml: () => "<p>Preview</p>",
}));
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
/** What the session's requests go through, so that a test can make some of them fail. */
let request: typeof globalThis.fetch;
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
  request = pod.fetch;
  const fetch: typeof globalThis.fetch = (...rest) => request(...rest);
  return {
    mode: "solid",
    fetch,
    publicFetch: fetch,
    webId: owner,
    displayName: "Robin Fiction",
    storageUrl: root,
    subscribe: pod.subscribe,
    reset: async () => {},
  } as PodSession;
}
let showEditor: (shown: boolean) => void;
function Screen() {
  const { snapshot, repository: opened } = usePublish();
  repository = opened;
  const site = snapshot.sites[0];
  const [shown, setShown] = useState(true);
  showEditor = setShown;
  if (snapshot.status !== "ready" || !site) return <p>loading</p>;
  if (!shown) return <p>the site</p>;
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
async function choose(item: string) {
  await act(async () =>
    button("More")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  const found = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
    (entry) => entry.textContent === item,
  );
  if (!found) throw new Error(`No “${item}” in the menu`);
  await act(async () => found.click());
}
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
async function revise(fields: { body?: string; title?: string; modified?: Date; summary?: string }) {
  const [site] = (await repository.listSites()).items;
  const page = await storedPage();
  if (!site || !page) throw new Error("Expected a page");
  return repository.savePage(site, page, { ...page.data, modified: new Date(+page.data.modified + 1), ...fields });
}

it("keeps a new title alongside another editor's text and summary", async () => {
  await open();
  await write("Before");
  await flush();
  await saved();
  await revise({ body: "A new paragraph", summary: "Outside" });
  await write("New title");
  await flush();
  await saved();
  expect(host.querySelector(".pub-conflict")).toBeNull();
  expect(host.querySelector("output")?.textContent).toBe("A new paragraph");
  expect(title().value).toBe("New title");
  expect((await storedPage())?.data).toMatchObject({ title: "New title", slug: "new-title", body: "A new paragraph", summary: "Outside" });
  expect(localStorage.getItem(key())).toBeNull();
  expect(leavingNeedsWarning()).toBe(false);
  await write("New name");
  await flush();
  await saved();
  expect((await storedPage())?.data.body).toBe("A new paragraph");
});

it("combines a change of words with the title from a different tab", async () => {
  await open();
  await write("Before");
  await flush();
  await saved();
  await revise({ title: "An updated title" });
  await press("type");
  await flush();
  await saved();
  expect(title().value).toBe("An updated title");
  expect((await storedPage())?.data).toMatchObject({ title: "An updated title", body: "Typed words" });
});

it("identifies two different saves even when their dates coincide", async () => {
  await open();
  await write("Morning");
  await flush();
  await saved();
  await close();
  await revise({ modified: new Date("2100-01-01T12:00:00.000Z") });
  await open();
  // Both devices choose exactly one millisecond after the last version.
  await revise({ title: "Afternoon" });
  await write("Evening");
  await flush();
  await conflict();
  expect(host.querySelector(".pub-conflict")?.textContent).toContain("Afternoon");
  expect(host.querySelector(".pub-conflict")?.textContent).toContain("Evening");
  expect((await storedPage())?.data.title).toBe("Afternoon");
  expect(recoverDraft(localStorage,key())?.draft.title).toBe("Evening");
});

it("keeps both writers' words in private history on choosing the saved version", async () => {
  await open();
  await write("Morning");
  await flush();
  await saved();
  await revise({ title: "Afternoon" });
  await write("Evening");
  await press("type");
  await flush();
  await conflict();
  await press("Use the other version");
  await saved();
  const [site] = (await repository.listSites()).items;
  const page = await storedPage();
  if (!site || !page) throw new Error("Expected a page");
  expect(page.data.title).toBe("Afternoon");
  const versions = await repository.listVersions(site, page);
  expect(versions.items.map(({ data }) => data)).toContainEqual(expect.objectContaining({title:"Evening",body:"Typed words", status:"draft"}));
  expect(localStorage.getItem(key())).toBeNull();
});

it("keeps a full device's last words in view until they can be saved", async () => {
  await open();
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Full") });
  try {
    net.online = false;
    await write("Waiting on storage");
    await flush();
    expect(leavingNeedsWarning()).toBe(true);
    expect(host.textContent).toContain("This device can't keep a copy");
    expect(title().value).toBe("Waiting on storage");
  } finally {
    full.mockRestore();
    net.online = true;
  }
  await write("Back online");
  await flush();
  await saved();
  expect(leavingNeedsWarning()).toBe(false);
  expect((await storedPage())?.data.title).toBe("Back online");
});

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
/** From now on every change to storage that matches fails. */
function failWrites(match: (url: string, method: string) => boolean) {
  const real = request;
  request = async (input, init) => {
    const address = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? "GET";
    if (!["GET", "HEAD"].includes(method) && match(address, method))
      throw new TypeError("Failed to fetch");
    return real(input, init);
  };
  return () => {
    request = real;
  };
}
const conflict = () =>
  vi.waitFor(async () => {
    await settle();
    expect(host.querySelector(".pub-conflict")?.textContent).toContain("another device");
  });
async function publishNow(words: string) {
  await write(words);
  await press("Publish");
  await press("Publish now");
  await vi.waitFor(async () => {
    await settle();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("is live");
  });
  await press("Keep writing");
}
// A failed Publish used to fetch the other device's version and then save over it.
it("asks before saving over another device's words after Publish failed", async () => {
  await open();
  await write("Mine");
  await flush();
  await saved();
  await changeElsewhere("Theirs");
  await press("Publish");
  await press("Publish now");
  await conflict();
  await write("Mine, and more");
  await flush();
  await settle(20);
  expect((await storedPage())?.data).toMatchObject({ title: "Theirs", status: "draft" });
  await press("Keep this version");
  await saved();
  expect((await storedPage())?.data.title).toBe("Mine, and more");
});
it("asks before Update replaces what another device has published", async () => {
  await open();
  await publishNow("First");
  const [site] = (await repository.listSites()).items;
  const page = await storedPage();
  if (!site || !page) throw new Error("Not published");
  await repository.publish(
    site,
    page,
    { ...page.data, body: "Theirs", modified: new Date() },
    false,
  );
  await write("Mine");
  await press("Update");
  await conflict();
  expect((await storedPage())?.data.body).toBe("Theirs");
  expect((await storedPage())?.changes).toBeUndefined();
});
it("keeps unsaved words when going back to the published version fails", async () => {
  await open();
  await publishNow("First");
  await write("Second");
  await flush();
  await saved();
  const recover = failWrites((address) => address.includes("/changes/"));
  await write("Third");
  await choose("Go back to the published version");
  await press("Drop changes");
  await flush();
  await vi.waitFor(async () => {
    await settle();
    expect(state()).toBe("Not saved");
  });
  expect(title().value).toBe("Third");
  recover();
  await flush();
  await saved();
  expect((await storedPage())?.changes?.data.title).toBe("Third");
  await choose("Go back to the published version");
  await press("Drop changes");
  await vi.waitFor(() => expect(title().value).toBe("First"));
  expect((await storedPage())?.changes).toBeUndefined();
});
// The words it was still saving looked like another device's.
it("starts again from its own last words when reopened while they are being saved", async () => {
  await open();
  await write("One");
  await flush();
  await saved();
  const real = request;
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  request = async (input, init) => {
    if (init?.method === "PUT") await held;
    return real(input, init);
  };
  await write("One, two");
  await flush();
  await write("One, two, three");
  await act(async () => showEditor(false));
  await act(async () => showEditor(true));
  await settle();
  expect(host.querySelector(".pub-conflict")).toBeNull();
  release();
  await vi.waitFor(async () => {
    await settle();
    expect(title()?.value).toBe("One, two, three");
  });
  expect(host.querySelector(".pub-conflict")).toBeNull();
  await saved();
  expect((await storedPage())?.data.title).toBe("One, two, three");
});
it("asks for a title beside the title, until there is one", async () => {
  await open();
  await press("Publish");
  expect(host.querySelector("[role=alert]")?.textContent).toBe("Give it a title first.");
  expect(document.activeElement).toBe(title());
  expect(title().getAttribute("aria-describedby")).toBe("pub-title-missing");
  await write("Tides");
  expect(host.querySelector("[role=alert]")).toBeNull();
});
it("takes the last words into Trash with the page, or deletes nothing", async () => {
  await open();
  await write("One");
  await flush();
  await saved();
  const recover = failWrites((address) => address.includes("/pages/"));
  await write("One, two");
  await choose("Delete");
  await vi.waitFor(async () => {
    await settle();
    expect(state()).toBe("Not saved");
  });
  expect(title().value).toBe("One, two");
  recover();
  await choose("Delete");
  const trash = async () => {
    const { items, trash: gone } = await repository.listPages(
      (await repository.listSites()).items[0] as never,
    );
    return [items.length, gone.map(({ data }) => data.title)];
  };
  await vi.waitFor(async () => {
    await settle();
    expect(await trash()).toEqual([0, ["One, two"]]);
  });
  expect(localStorage.getItem(key())).toBeNull();
});

it("restores a version while keeping another tab's offline words and the prior saved draft", async () => {
  await open();
  await write("First version");
  await flush();
  await saved();
  await write("Second version");
  await flush();
  await saved();
  const before = await storedPage();
  if (!before) throw new Error("Expected a saved page");
  await choose("Version history");
  const original = () =>
    [...document.querySelectorAll<HTMLButtonElement>(".pub-history-list button")].find((one) =>
      one.textContent?.includes("First version"),
    );
  await vi.waitFor(async () => {
    await settle();
    expect(original()).toBeTruthy();
  });
  await act(async () => original()?.click());
  // The second tab finishes typing while the first tab is reading the history.
  const offline = { ...editorDraft(before.data), body: "Still on the train" };
  expect(keepDraft(localStorage, key(), offline, before.data.modified)).toBe(true);
  await press("Restore as draft");
  await vi.waitFor(async () => {
    await settle();
    expect(title().value).toBe("First version");
  });
  expect(recoverDraft(localStorage, key())?.draft.body).toBe(offline.body);
  const [site] = (await repository.listSites()).items;
  const restored = await storedPage();
  if (!site || !restored) throw new Error("Expected the restored page");
  const versions = await repository.listVersions(site, restored);
  expect(versions.items.map(({ data }) => data.title)).toContain("Second version");
  await close();
  await open();
  await conflict();
  expect(host.querySelector("output")?.textContent).toBe(offline.body);
  await press("Keep this version");
  await saved();
  expect((await storedPage())?.data.body).toBe(offline.body);
});

it("finishes a save without clearing a later draft placed on the device", async () => {
  await open();
  await write("Before");
  await flush();
  await saved();
  const before = await storedPage();
  if (!before) throw new Error("Expected a page");
  await write("Changed here");
  const offline = { ...editorDraft(before.data), title: "Changed in a different tab" };
  expect(keepDraft(localStorage, key(), offline, before.data.modified)).toBe(true);
  await flush();
  await saved();
  expect((await storedPage())?.data.title).toBe("Changed here");
  expect(recoverDraft(localStorage, key())?.draft).toEqual(offline);
});
