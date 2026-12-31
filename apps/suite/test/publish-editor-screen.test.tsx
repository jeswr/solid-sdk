// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// The writing screen over a real repository and an in-memory storage: what is typed must be in
// storage, or on this device, whatever happens to the tab.
import type { PublishRepository } from "@jeswr/solid-publish";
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
it("keeps writing available when the browser blocks device storage", async () => {
  const unavailable = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  try {
    await open();
    await write("A sheltered corner");
    expect(button("Download writing")).toBeTruthy();
    await flush();
    await saved();
    expect((await storedPage())?.data.title).toBe("A sheltered corner");
  } finally {
    unavailable.mockRestore();
  }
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

it("compares saved versions even when the clocks show the same time", async () => {
  await open();
  await write("Opening words");
  await flush();
  await saved();
  const [site] = (await repository.listSites()).items;
  const page = await storedPage();
  if (!site || !page) throw new Error("Expected a page");
  const time = Date.now() + 10_000;
  await repository.savePage(site, page, {
    ...page.data,
    title: "A title from another tab",
    modified: new Date(time),
  });
  const clock = vi.spyOn(Date, "now").mockReturnValue(time);
  try {
    await press("type");
    await flush();
    await settle();
  } finally {
    clock.mockRestore();
  }
  await conflict();
  expect(recoverDraft(localStorage, key())?.draft.body).toBe("Typed words");
  expect((await storedPage())?.data.body).toBe("");
  await press("Compare versions");
  const dialog = document.querySelector("[role=dialog]");
  expect(dialog?.textContent).toContain("A title from another tab");
  expect(dialog?.textContent).toContain("Typed words");
  await press("Save combination");
  await saved();
  expect((await storedPage())?.data).toMatchObject({
    title: "A title from another tab",
    body: "Typed words",
    status: "draft",
  });
  expect(title().value).toBe("A title from another tab");
  expect(host.querySelector("output")?.textContent).toBe("Typed words");
  expect(localStorage.getItem(key())).toBeNull();
});

it("compares the stored revision on return even when its date stayed the same", async () => {
  await open();
  await write("Opening words");
  await flush();
  await saved();
  const [site] = (await repository.listSites()).items;
  const page = await storedPage();
  if (!site || !page) throw new Error("Expected a page");
  net.online = false;
  await press("type");
  await close();
  await repository.savePage(site, page, { ...page.data, body: "Saved on a different device" });
  net.online = true;
  await open();
  await conflict();
  await press("Compare versions");
  expect(button("Save combination")?.disabled).toBe(true);
  await press("Save mine as a copy");
  await saved();
  const pages = (await repository.listPages(site)).items;
  expect(pages.find((other) => other.url !== url)?.data).toMatchObject({
    title: "Copy of Opening words",
    body: "Typed words",
    status: "draft",
  });
  expect((await storedPage())?.data.body).toBe("Saved on a different device");
  expect(host.querySelector("output")?.textContent).toBe("Saved on a different device");
  expect(localStorage.getItem(key())).toBeNull();
});

it("keeps writing in view when neither storage nor this device can keep it", async () => {
  await open();
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  try {
    net.online = false;
    await write("Waiting for a connection");
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    expect(host.textContent).toContain("This device can't keep a copy");
    await press("Back to Notes");
    expect(document.querySelector("[role=alertdialog]")?.textContent).toContain(
      "Leave without saving",
    );
    await press("Cancel");
    expect(title().value).toBe("Waiting for a connection");
    net.online = true;
    await press("type");
    await flush();
    await saved();
    const safe = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(safe);
    expect(safe.defaultPrevented).toBe(false);
  } finally {
    blocked.mockRestore();
  }
});

it("keeps both versions available when saving a separate draft is interrupted", async () => {
  await open();
  await write("First");
  await flush();
  await saved();
  await changeElsewhere("Their name");
  await write("My name");
  await flush();
  await conflict();
  await press("Compare versions");
  const stop = failWrites((address) => address.includes("/pages/"));
  await press("Save mine as a copy");
  await vi.waitFor(async () => {
    await settle();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain(
      "Both versions are still here",
    );
  });
  stop();
  expect(recoverDraft(localStorage, key())?.draft.title).toBe("My name");
  expect((await storedPage())?.data.title).toBe("Their name");
  expect(button("Save combination")?.disabled).toBe(true);
  const choice = document.querySelector<HTMLInputElement>('input[name="title"]');
  expect(choice?.checked).toBe(false);
  await act(async () => choice?.click());
  await press("Save combination");
  await saved();
  expect((await storedPage())?.data.title).toBe("My name");
});

it("offers a new draft after a page is moved to Trash elsewhere", async () => {
  await open();
  await write("First");
  await flush();
  await saved();
  const [site] = (await repository.listSites()).items;
  const page = await storedPage();
  if (!site || !page) throw new Error("Expected a page");
  await repository.trashPage(site, page);
  await write("Writing to keep");
  await flush();
  await vi.waitFor(async () => {
    await settle();
    expect(button("Save as a new draft")).toBeTruthy();
  });
  expect(recoverDraft(localStorage, key())?.draft.title).toBe("Writing to keep");
  await press("Save as a new draft");
  await vi.waitFor(async () => {
    await settle();
    const listing = await repository.listPages(site);
    expect(listing.trash[0]?.data.title).toBe("First");
    expect(listing.items[0]?.data.title).toBe("Copy of Writing to keep");
  });
});

it("offers a newer version on return without moving the cursor or writing it back", async () => {
  await open();
  await write("Last summer");
  await flush();
  await saved();
  await changeElsewhere("This autumn");
  const textarea = title();
  textarea.focus();
  textarea.setSelectionRange(1, 3);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  await act(async () => window.dispatchEvent(new Event("focus")));
  await settle(300);
  await vi.waitFor(async () => {
    await settle(20);
    expect(button("Load changes")).toBeTruthy();
  });
  expect(title()).toBe(textarea);
  expect(title().value).toBe("Last summer");
  expect(textarea.selectionStart).toBe(1);
  expect(textarea.selectionEnd).toBe(3);
  expect(button("Publish")?.disabled).toBe(true);
  await press("Load changes");
  expect(title().value).toBe("This autumn");
  expect(document.activeElement).toBe(title());
  expect(state()).toBe("Saved");
  expect((await storedPage())?.data.title).toBe("This autumn");
  await changeElsewhere("In winter");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await settle(300);
  await vi.waitFor(async () => {
    await settle(20);
    expect(button("Load changes")).toBeTruthy();
  });
  await press("type");
  await conflict();
  expect(button("Load changes")).toBeUndefined();
  await press("Compare versions");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("In winter");
  await press("Save combination");
  await saved();
  expect((await storedPage())?.data).toMatchObject({ title: "In winter", body: "Typed words" });
});

it("reviews another save made during comparison before keeping a combination", async () => {
  await open();
  await write("A draft");
  await flush();
  await saved();
  await changeElsewhere("First revision");
  await press("type");
  await flush();
  await conflict();
  await press("Compare versions");
  const dialog = document.querySelector("[role=dialog]");
  expect(dialog?.textContent).toContain("First revision");
  await changeElsewhere("Second revision");
  expect(dialog?.textContent).toContain("First revision");
  await press("Save combination");
  await conflict();
  expect((await storedPage())?.data).toMatchObject({ title: "Second revision", body: "" });
  expect(recoverDraft(localStorage, key())?.draft.body).toBe("Typed words");
  await press("Compare versions");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Second revision");
  await press("Save combination");
  await saved();
  expect((await storedPage())?.data).toMatchObject({
    title: "Second revision",
    body: "Typed words",
  });
});
