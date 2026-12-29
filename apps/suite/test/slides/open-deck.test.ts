// AUTHORED-BY Claude Opus 5.6
import {
  type DeckRepository,
  InvalidDeckError,
  newDeck,
  type StoredDeck,
} from "@jeswr/solid-slides";
import { type ReactNode, useContext } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "../drive-ui-dom";

vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../src/apps/drive/lib/client/ownership", () => ({
  resolveItemOwner: async () => ({ label: "Alice Wilder" }),
}));
vi.mock("../../src/shell/share/request-props", () => ({
  accessRequestProps: () => ({ caps: { accessRequests: false } }),
}));
vi.mock("../../src/shell/share/request-access", () => ({ RequestAccess: () => null }));
vi.mock("../../src/apps/slides/lib/export", () => ({ downloadMarkdown: vi.fn() }));
let shared: { allowed: number; onPrivate?: (address: string) => void } | null;
vi.mock("../../src/apps/slides/components/deck-editor", () => ({
  DeckEditor: ({ item, notice }: { item: StoredDeck; notice: ReactNode }) => {
    shared = useContext(SharedDeckContext);
    return h("section", { "data-can-write": String(item.canWrite) }, notice);
  },
}));

import { plainFileHref } from "../../src/apps/drive/lib/files/urls";
import { OpenDeck } from "../../src/apps/slides/components/open-deck";
import { SharedDeckContext } from "../../src/apps/slides/components/slide-picture";
import { downloadMarkdown } from "../../src/apps/slides/lib/export";
import { SlidesContext } from "../../src/apps/slides/state/slides-context";
import { SlidesStore } from "../../src/apps/slides/state/slides-store";
import { readAgreements } from "../../src/lib/other-pods/agreements";
import { readOpenedItems } from "../../src/lib/other-pods/opened-items";
import { sharedTransport } from "../../src/lib/other-pods/transport";
import type { PodSession } from "../../src/lib/session/pod-session";

const url = "https://alice.example/slides/plan.ttl";
const comments = "https://alice.example/slides/comments/plan/";
const deck = newDeck("Plan", new Date(0));
const failed = (status: number) => Object.assign(new Error("no"), { status });
const read = vi.fn<(url: string) => Promise<StoredDeck>>();
const grant = vi.fn(async (_address: string) => ({ revoke: vi.fn() }));
let store: SlidesStore;
let reader: PodSession;
/** A pod that serves the deck without saying whether the reader may change it. */
const readSilently = async () => {
  await sharedTransport(reader)(url);
  return { url, etag: '"1"', deck };
};
async function open(mode = "solid", url = "https://alice.example/slides/plan.ttl") {
  const repository = {
    container: "https://bob.example/slides/",
    isOwn: (address: string) => address.startsWith("https://bob.example/"),
    read,
  } as unknown as DeckRepository;
  store = new SlidesStore(repository, [], vi.fn());
  const session = {
    mode,
    webId: "https://bob.example/card#me",
    storageUrl: "https://bob.example/",
    fetch: vi.fn(),
    publicFetch: vi.fn(),
    grantResource: grant,
  };
  reader = session as unknown as PodSession;
  const view = await mount(
    h(
      SlidesContext,
      {
        value: {
          store,
          repository,
          session,
          sharedKey: "shared",
          device: () => localStorage,
        } as never,
      },
      h(OpenDeck, { url, onBack: vi.fn(), onOpen: vi.fn() }),
    ),
  );
  await act(async () => {});
  const button = (name: string) =>
    [...document.querySelectorAll("button")].find((entry) => entry.textContent === name);
  const press = async (name: string) => {
    await click(button(name) as HTMLButtonElement);
    await act(async () => {});
  };
  const canWrite = () => view.host.querySelector("section")?.getAttribute("data-can-write");
  return { view, button, press, canWrite, session };
}
beforeEach(() => localStorage.clear());
afterEach(async () => {
  await store.dispose();
  read.mockReset();
  grant.mockClear();
});

it("asks before a private presentation learns who the reader is", async () => {
  read.mockRejectedValueOnce(failed(401)).mockResolvedValue({
    url,
    etag: '"1"',
    deck,
    canWrite: false,
  });
  const { view, press, canWrite } = await open();
  expect(view.host.textContent).toContain("This presentation is private");
  expect(grant).not.toHaveBeenCalled();
  await press("Open with your account");
  // Its comments are kept beside it, so one answer covers both.
  expect(grant.mock.calls).toEqual([
    [url, { exact: true }],
    [comments, { exact: true }],
  ]);
  expect(canWrite()).toBe("false");
  expect(view.host.textContent).toContain("Alice Wilder (alice.example) shared this presentation.");
  expect(readOpenedItems(() => localStorage, "shared")[0]).toMatchObject({
    url,
    name: "Plan",
    owner: "Alice Wilder",
  });
  await view.unmount();
  // The next page's request is sent with the account, so a pod that says nothing lets them try an
  // edit. The comments are a folder, which is never kept: their panel asks for it again.
  read.mockImplementation(readSilently);
  const next = await open();
  expect(next.canWrite()).toBe("true");
  expect(readAgreements(next.session)).toMatchObject([
    { url, kind: "presentation", name: "Plan", addresses: [url] },
  ]);
  await next.view.unmount();
  // Where the account could not be allowed this time, it is view only and the reader may ask again.
  grant.mockRejectedValueOnce(new TypeError("offline"));
  const refused = await open();
  expect(refused.canWrite()).toBe("false");
  await refused.press("Can you edit this? Open it with your account");
  await refused.press("Open with your account");
  expect(refused.canWrite()).toBe("true");
  await refused.view.unmount();
});
it("leads back to Drive from a file that isn't a presentation", async () => {
  read.mockRejectedValue(new InvalidDeckError(null));
  const { view } = await open();
  expect(view.host.textContent).toContain("This isn't a presentation");
  expect(view.host.querySelector("a")?.getAttribute("href")).toBe(plainFileHref(url));
  expect(plainFileHref(url)).toMatch(/^\/drive\/p\/[^?]+\?as=file&from=announced$/);
  await view.unmount();
});
it("shows a presentation anyone may read as view only, until the reader opens it as themselves", async () => {
  read.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ url, etag: '"1"', deck });
  const { view, button, press, canWrite } = await open();
  // Trying again after a failure is not agreeing to anything.
  await press("Try again");
  expect(canWrite()).toBe("false");
  store.edit(url, newDeck("Changed"));
  expect(store.getSnapshot().pending).toBe(0);
  await press("Can you edit this? Open it with your account");
  expect(canWrite()).toBe("false");
  await press("Open with your account");
  // Its comments are kept beside it, so one answer covers both.
  expect(grant.mock.calls).toEqual([
    [url, { exact: true }],
    [comments, { exact: true }],
  ]);
  expect(canWrite()).toBe("true");
  expect(view.host.textContent).toContain("Your changes are saved to their copy.");
  expect(button("Can you edit this? Open it with your account")).toBeUndefined();
  await view.unmount();
});
it("asks for private pictures by exact address, and for nothing where consent isn't possible", async () => {
  read.mockResolvedValue({ url, etag: '"1"', deck, canWrite: false });
  const { view, press } = await open();
  const pictures = ["https://alice.example/slides/a.png", "https://alice.example/slides/b.png"];
  await act(async () => {
    for (const address of [...pictures, pictures[0] as string]) shared?.onPrivate?.(address);
  });
  expect(shared?.allowed).toBe(0);
  await press("Open with your account");
  expect(grant.mock.calls.map(([address]) => address)).toEqual(pictures);
  expect(shared?.allowed).toBe(1);
  await view.unmount();
  const demo = await open("demo");
  expect(demo.button("Can you edit this? Open it with your account")).toBeUndefined();
  await demo.view.unmount();
});
it("asks nothing of an address that isn't public", async () => {
  const { view } = await open("solid", "http://192.168.0.1/slides/plan.ttl");
  expect(view.host.textContent).toContain("This link can't be opened");
  expect(read).not.toHaveBeenCalled();
  await view.unmount();
});
it("offers a local download of earlier changes when the original cannot be opened", async () => {
  for (const status of [401, 403, 404, 500]) {
    read.mockRejectedValueOnce(failed(status));
    const { view, button, press } = await open();
    const label = "Download my earlier changes";
    expect(button(label)).toBeUndefined();
    const earlier = newDeck("Kept here", new Date(0));
    await act(async () => store.restore(JSON.stringify([{ url, etag: '"1"', deck: earlier }])));
    expect(button(label)).toBeDefined();
    await press(label);
    expect(downloadMarkdown).toHaveBeenLastCalledWith(earlier);
    expect(store.parkedDraft(url)).toEqual(earlier);
    expect(grant).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
    read.mockClear();
    await view.unmount();
  }
});
it("can recover a presentation name even before the first slide", async () => {
  read.mockRejectedValueOnce(failed(403));
  const { view, button, press } = await open();
  const earlier = { ...newDeck("An idea", new Date(0)), slides: [] };
  await act(async () => store.restore(JSON.stringify([{ url, etag: '"1"', deck: earlier }])));
  expect(button("Download my earlier changes")).toBeUndefined();
  await press("Keep my earlier changes as a copy");
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("An idea (your copy)");
  await view.unmount();
});
it("explains a presentation that can't be opened", async () => {
  for (const [status, words] of [
    [403, "You don't have access to this presentation"],
    [404, "This presentation isn't here any more"],
    [500, "Couldn't open this presentation"],
  ] as const) {
    read.mockRejectedValueOnce(failed(status));
    const { view } = await open();
    expect(view.host.textContent).toContain(words);
    await view.unmount();
  }
  // Without a way to agree, a private one is simply not open to this account.
  read.mockRejectedValueOnce(failed(401));
  const { view } = await open("demo");
  expect(view.host.textContent).toContain("You don't have access to this presentation");
  await view.unmount();
});
