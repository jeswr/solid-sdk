// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
import { DeckConflictError, type DeckRepository, newDeck } from "@jeswr/solid-slides";
import { afterEach, expect, it, vi } from "vitest";
import {
  allowDeviceWrites,
  discardUnsavedKeys,
  purgeDeviceKeys,
} from "../../src/lib/session/device-storage";
import { closeOpenCopies } from "../../src/lib/session/open-copies";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, h, mount } from "../drive-ui-dom";

const fixtures = vi.hoisted(() => ({
  connect: vi.fn(),
  seed: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("../../src/apps/slides/lib/data/connect", () => ({ connectSlides: fixtures.connect }));
// Reading what a save replaces has its own tests (versions.test.ts); here only the saves are timed.
vi.mock("../../src/apps/slides/lib/data/versions", () => ({
  DeckVersions: class {},
  keepingVersions: (repository: unknown) => repository,
}));
vi.mock("../../src/apps/slides/demo/sample", () => ({ seedSlides: fixtures.seed }));
vi.mock("@jeswr/suite-ui", () => ({ toast: { error: fixtures.error, warning: fixtures.warning } }));

import { SlidesProvider, useSlides } from "../../src/apps/slides/state/slides-context";
import { leavingNeedsWarning } from "../../src/shell/lib/leave-warning";
import { beforeSignOut } from "../../src/shell/session/sign-out-cleanup";
import type { SuiteAccount } from "../../src/shell/session/types";

const session = {
  mode: "demo",
  webId: "https://pod.example/profile#me",
  storageUrl: "https://pod.example/",
  fetch: vi.fn(),
} as unknown as PodSession;
const key = `solid-slides:drafts:${session.mode}:${session.webId}:${session.storageUrl}`;
let current: ReturnType<typeof useSlides>;
function Reader() {
  current = useSlides();
  return h("output", null, current.decks.map((entry) => entry.deck.name).join(","));
}
function node(given: PodSession | null = session) {
  return h(SlidesProvider, {
    session: given,
    children: (opening) =>
      opening
        ? h(
            "button",
            { onClick: opening.retry },
            opening.error ? `Retry ${opening.error}` : "Opening",
          )
        : h(Reader),
  });
}
function repository(registration: { state: string; reason?: string } = { state: "registered" }) {
  return {
    container: "https://pod.example/slides/",
    registration,
    registered: Promise.resolve(),
    initialise: vi.fn(async () => {}),
    list: vi.fn(async () => ({ decks: [], broken: [] })),
    save: vi.fn(
      async (
        item: import("@jeswr/solid-slides").StoredDeck,
        deck: import("@jeswr/solid-slides").Deck,
      ) => ({ ...item, deck }),
    ),
    create: vi.fn(async (deck: import("@jeswr/solid-slides").Deck) => ({
      url: "https://pod.example/slides/new.ttl",
      etag: '"1"',
      deck,
    })),
    remove: vi.fn(async () => {}),
  } as unknown as DeckRepository;
}
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  fixtures.connect.mockReset();
  fixtures.seed.mockReset();
  fixtures.warning.mockReset();
});
it("requires a provider", async () => {
  await expect(mount(h(Reader))).rejects.toThrow("provider");
});
it("keeps the page open when a conflict has no backup on this device", async () => {
  const repo = repository();
  const url = "https://pod.example/slides/a.ttl";
  const file = { url, etag: '"1"', deck: newDeck("One") };
  vi.mocked(repo.list).mockResolvedValue({ decks: [file], broken: [] } as never);
  vi.mocked(repo.save).mockImplementationOnce(async (_, deck) => {
    throw new DeckConflictError(deck, { url, etag: '"2"', deck: newDeck("Two") });
  });
  fixtures.connect.mockResolvedValue(repo);
  const view = await mount(node());
  vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw Error("no space");
  });
  await act(async () => {
    current.store.edit(url, newDeck("Mine"));
    await current.store.flush();
  });
  expect(current).toMatchObject({
    pending: 0,
    deviceError: true,
    conflict: { local: { name: "Mine" } },
  });
  const event = new Event("beforeunload", { cancelable: true });
  await act(async () => window.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
  expect(leavingNeedsWarning()).toBe(true);
  await view.unmount();
  expect(leavingNeedsWarning()).toBe(false);
});
it("boots, restores drafts, exposes optimistic state and flushes on hidden/pagehide/online", async () => {
  const repo = repository();
  fixtures.connect.mockResolvedValue(repo);
  fixtures.seed.mockResolvedValue(undefined);
  localStorage.setItem(
    key,
    JSON.stringify([
      { url: "https://pod.example/slides/old.ttl", etag: '"1"', deck: newDeck("Recovered") },
    ]),
  );
  const view = await mount(node());
  expect(view.host.textContent).toContain("Recovered");
  await act(async () => {
    current.store.edit("https://pod.example/slides/old.ttl", newDeck("Edited"));
  });
  expect(view.host.textContent).toContain("Edited");
  await act(async () => window.dispatchEvent(new Event("pagehide")));
  expect(repo.save).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ name: "Edited" }),
    true,
  );
  await act(async () => {
    current.store.edit("https://pod.example/slides/old.ttl", newDeck("Again"));
    window.dispatchEvent(new Event("online"));
  });
  expect(repo.save).toHaveBeenCalledTimes(2);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  visibility.mockReturnValue("hidden");
  await act(async () => {
    current.store.edit("https://pod.example/slides/old.ttl", newDeck("Background"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(repo.save).toHaveBeenCalledTimes(3);
  await act(async () => {
    current.store.edit("https://pod.example/slides/old.ttl", newDeck("Leaving"));
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
  await act(async () => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await view.unmount();
});
const account: SuiteAccount = {
  id: "a",
  name: "Alice",
  webId: session.webId,
  storageUrl: session.storageUrl,
  kind: "demo",
};
it("forgets other people's presentations at sign-out, and keeps only unsaved work", async () => {
  const repo = repository();
  vi.mocked(repo.save).mockRejectedValue(new Error("offline"));
  vi.mocked(repo.list).mockResolvedValue({
    decks: [{ url: "https://pod.example/slides/a.ttl", etag: '"1"', deck: newDeck("Mine") }],
    broken: [],
  });
  fixtures.connect.mockResolvedValue(repo);
  const view = await mount(node());
  await act(async () => {
    current.store.edit("https://pod.example/slides/a.ttl", newDeck("Private"));
  });
  const { sharedKey } = current;
  localStorage.setItem(sharedKey, "[]");
  await beforeSignOut({ ...account, webId: "https://bob.example/#me" });
  expect(localStorage.getItem(sharedKey)).toBe("[]");
  expect(current.device()).toBe(localStorage);
  await beforeSignOut(account);
  expect(Object.keys(localStorage)).toEqual([key]);
  expect(localStorage.getItem(key)).toContain("Private");
  expect(() => current.device()).toThrow();
  await view.unmount();
  await vi.waitFor(() => expect(repo.save).toHaveBeenCalled());
  await act(async () => {});
  expect(Object.keys(localStorage)).toEqual([key]);
  // Closed for good: a later sign-out has nothing to do here.
  expect(beforeSignOut(account)).toBeUndefined();
});
it("still signs out when browser storage is blocked", async () => {
  fixtures.connect.mockResolvedValue(repository());
  const view = await mount(node());
  vi.spyOn(Object.getPrototypeOf(localStorage), "removeItem").mockImplementation(() => {
    throw Error("blocked");
  });
  await expect(beforeSignOut(account)).resolves.toBeUndefined();
  await view.unmount();
});
it("waits without a session, and shows nothing of the last one when it changes", async () => {
  const opened = repository();
  vi.mocked(opened.list).mockResolvedValue({
    decks: [{ url: "https://pod.example/slides/a.ttl", etag: '"1"', deck: newDeck("Mine") }],
    broken: [],
  });
  fixtures.connect.mockResolvedValueOnce(opened).mockReturnValue(new Promise(() => {}));
  const view = await mount(node());
  expect(view.host.textContent).toBe("Mine");
  await view.render(node({ ...session }));
  expect(view.host.textContent).toBe("Opening");
  await view.render(node(null));
  expect(view.host.textContent).toBe("Opening");
  expect(fixtures.connect).toHaveBeenCalledTimes(2);
  await view.unmount();
});
// A refusal used to read as a lost connection, so people were told to reconnect.
it("tells being turned away from being offline", async () => {
  for (const [failure, shown] of [
    [Object.assign(new Error("no"), { code: "forbidden" }), "Retry forbidden"],
    [Object.assign(new Error("no"), { status: 403 }), "Retry forbidden"],
    [Object.assign(new Error("no"), { status: 401 }), "Retry forbidden"],
    [Object.assign(new Error("failed"), { status: 500 }), "Retry unreachable"],
    [new Error("offline"), "Retry unreachable"],
  ] as const) {
    fixtures.connect.mockRejectedValueOnce(failure);
    const view = await mount(node());
    expect(view.host.textContent).toBe(shown);
    await view.unmount();
  }
});
it("surfaces boot errors, retries and cleans up an opening session", async () => {
  fixtures.connect.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(repository());
  const view = await mount(node());
  expect(view.host.textContent).toContain("Retry");
  await act(async () => view.host.querySelector("button")?.click());
  expect(view.host.textContent).not.toContain("Retry");
  await view.unmount();
  let finish!: (repo: DeckRepository) => void;
  fixtures.connect.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const opening = await mount(node());
  expect(opening.host.textContent).toBe("Opening");
  await opening.unmount();
  await act(async () => finish(repository()));
});
it("can open the pod if browser storage is unavailable, and ignores late boot failures", async () => {
  fixtures.connect.mockResolvedValue(repository());
  const storage = vi
    .spyOn(Object.getPrototypeOf(localStorage), "getItem")
    .mockImplementation(() => {
      throw Error("blocked");
    });
  const view = await mount(node());
  expect(view.host.textContent).not.toContain("Retry");
  storage.mockRestore();
  await view.unmount();
  let reject!: (error: Error) => void;
  fixtures.connect.mockImplementationOnce(
    () =>
      new Promise((_, no) => {
        reject = no;
      }),
  );
  const opening = await mount(node());
  await opening.unmount();
  await act(async () => reject(new Error("late")));
});
it("reports a corrupt retained draft through the shared toast", async () => {
  fixtures.connect.mockResolvedValue(repository());
  localStorage.setItem(key, "corrupt");
  const view = await mount(node());
  expect(fixtures.error).toHaveBeenCalledWith(expect.stringContaining("saved draft"));
  await view.unmount();
});
it("lists broken files beside the decks, and flushes hidden tabs without a teardown flight", async () => {
  const repo = repository();
  const broken = [{ url: "https://pod.example/slides/bad.ttl", reason: "invalid" }];
  vi.mocked(repo.list).mockResolvedValue({
    decks: [{ url: "https://pod.example/slides/a.ttl", etag: '"1"', deck: newDeck("Good") }],
    broken,
  } as never);
  fixtures.connect.mockResolvedValue(repo);
  const view = await mount(node());
  expect(view.host.textContent).toContain("Good");
  expect(current.broken).toEqual(broken);
  const flush = vi.spyOn(current.store, "flush");
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(flush).toHaveBeenLastCalledWith(true, false);
  await act(async () => window.dispatchEvent(new Event("pagehide")));
  expect(flush).toHaveBeenLastCalledWith(true, true);
  visibility.mockRestore();
  await view.unmount();
});
it("keeps earlier versions again for someone who decided to stay on the page", async () => {
  fixtures.connect.mockResolvedValue(repository());
  const view = await mount(node());
  const { versions } = current;
  vi.useFakeTimers();
  try {
    window.dispatchEvent(new Event("pagehide"));
    expect(versions.leaving).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(versions.leaving).toBe(false);
  } finally {
    vi.useRealTimers();
  }
  await view.unmount();
});
it("saves edits before the account signs out", async () => {
  const repo = repository();
  fixtures.connect.mockResolvedValue(repo);
  const view = await mount(node());
  await act(async () => {
    current.store.add(newDeck("Leaving soon"));
  });
  await act(() => closeOpenCopies(session.webId));
  expect(repo.create).toHaveBeenCalledOnce();
  expect(current.store.getSnapshot().pending).toBe(0);
  await view.unmount();
});
it("keeps another window's crash-recovery drafts when this window saves its own", async () => {
  const repo = repository();
  fixtures.connect.mockResolvedValue(repo);
  const elsewhere = {
    version: 2,
    windows: {
      open: {
        at: Date.now(),
        value: JSON.stringify({
          drafts: [
            { url: "https://pod.example/slides/theirs.ttl", etag: '"1"', deck: newDeck("Theirs") },
          ],
        }),
      },
    },
  };
  localStorage.setItem(key, JSON.stringify(elsewhere));
  const view = await mount(node());
  expect(view.host.textContent).not.toContain("Theirs");
  await act(async () => {
    current.store.add(newDeck("Mine"));
  });
  const saved = JSON.parse(localStorage.getItem(key) as string);
  expect(saved.windows.open).toEqual(elsewhere.windows.open);
  expect(Object.keys(saved.windows)).toHaveLength(2);
  await view.unmount();
});
it("opens with a visible warning when Type Index registration failed", async () => {
  fixtures.connect.mockResolvedValue(repository({ state: "failed", reason: "forbidden" }));
  const view = await mount(node());
  expect(view.host.textContent).not.toContain("Retry");
  expect(fixtures.warning).toHaveBeenCalledOnce();
  expect(String(fixtures.warning.mock.calls[0]?.[0])).toMatch(
    /Presentations.*other apps may not find them yet/,
  );
  await view.unmount();
});
it("stays quiet when registration succeeded or is unavailable for an external WebID", async () => {
  for (const state of ["registered", "unavailable"]) {
    fixtures.connect.mockResolvedValue(repository({ state }));
    const view = await mount(node());
    await view.unmount();
  }
  expect(fixtures.warning).not.toHaveBeenCalled();
});

it("shows presentations before registration finishes, and warns late only while open", async () => {
  for (const leave of [false, true]) {
    fixtures.warning.mockReset();
    const repo = repository({ state: "pending" });
    let settle!: () => void;
    Object.assign(repo, {
      registered: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    });
    fixtures.connect.mockResolvedValue(repo);
    const view = await mount(node());
    expect(view.host.textContent).not.toContain("Opening");
    expect(repo.initialise).toHaveBeenCalledWith({ deferRegistration: true });
    if (leave) await view.unmount();
    Object.assign(repo, { registration: { state: "failed", reason: "forbidden" } });
    await act(async () => settle());
    expect(fixtures.warning).toHaveBeenCalledTimes(leave ? 0 : 1);
    if (!leave) await view.unmount();
  }
});

it("holds the draft lock after closing until the last save settles", async () => {
  const held = new Set<string>();
  const request = vi.fn(async (name: string, _options: unknown, run: (lock: object) => unknown) => {
    held.add(name);
    await run({ name });
    held.delete(name);
  });
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request, query: async () => ({ held: [...held].map((name) => ({ name })) }) },
  });
  const repo = repository();
  const saving = Promise.withResolvers<import("@jeswr/solid-slides").StoredDeck>();
  vi.mocked(repo.create).mockReturnValue(saving.promise);
  fixtures.connect.mockResolvedValue(repo);
  const view = await mount(node());
  await act(async () => {
    current.store.add(newDeck("Leaving"));
  });
  await view.unmount();
  expect(repo.create).toHaveBeenCalledOnce();
  expect(held.size).toBe(1);
  saving.resolve({
    url: "https://pod.example/slides/new.ttl",
    etag: '"1"',
    deck: newDeck("Leaving"),
  });
  await vi.waitFor(() => expect(held.size).toBe(0));
  Reflect.deleteProperty(navigator, "locks");
});

it.each([
  ["keeps the draft of a save that fails after a switch", false],
  ["does not store the draft of a save that fails after the drafts were discarded", true],
])("%s", async (_name, discarded) => {
  const repo = repository();
  let fail = (_error: Error) => {};
  vi.mocked(repo.save).mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  fixtures.connect.mockResolvedValue(repo);
  localStorage.setItem(
    key,
    JSON.stringify([
      { url: "https://pod.example/slides/old.ttl", etag: '"1"', deck: newDeck("Stored") },
    ]),
  );
  const view = await mount(node());
  await act(async () => {
    current.store.edit("https://pod.example/slides/old.ttl", newDeck("Unsaved plan"));
  });
  const drafts = () =>
    Object.keys(localStorage)
      .filter((name) => name.startsWith(key))
      .map((name) => localStorage.getItem(name))
      .join("");
  expect(drafts()).toContain("Unsaved plan");
  const account = { id: "a", ...session, kind: "demo" as const };
  // Sign-out alone keeps the draft.
  purgeDeviceKeys(account);
  expect(drafts()).toContain("Unsaved plan");
  if (discarded) {
    discardUnsavedKeys(account.webId);
    expect(drafts()).toBe("");
  }
  await view.unmount();
  await act(async () => {
    fail(new Error("Sign in to continue"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  allowDeviceWrites(account);
  if (discarded) expect(drafts()).toBe("");
  else expect(drafts()).toContain("Unsaved plan");
});
