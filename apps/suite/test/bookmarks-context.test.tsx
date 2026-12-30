// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { addIriTriple } from "@jeswr/rdf-serialize/wrapper";
import { type BookmarkData, buildBookmark, parseBookmark } from "@jeswr/solid-bookmark";
import type { BookmarkRepository } from "@jeswr/solid-bookmark/pod";
import { BookmarkPrivacyError, createBookmarkRepository } from "@jeswr/solid-bookmark/pod";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/bookmarks/demo/sample";
import {
  BookmarksProvider,
  useBookmarkBin,
  useBookmarkSnapshot,
  useBookmarks,
} from "../src/apps/bookmarks/state/bookmarks-context";
import { undoHovered } from "../src/apps/bookmarks/state/undo-window";
import { BinUnavailableError, createBin } from "../src/lib/bin";
import { foldersOf } from "../src/lib/pod-reloads";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import { markSignedOut } from "../src/shell/session/signed-out";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(async () => ({ storage: {} })),
}));
vi.mock("@jeswr/solid-bookmark/pod", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-bookmark/pod")>()),
  createBookmarkRepository: vi.fn(),
}));
vi.mock("../src/lib/pod-reloads", async (original) => {
  const reloads = await original<typeof import("../src/lib/pod-reloads")>();
  return { ...reloads, foldersOf: vi.fn(reloads.foldersOf) };
});
vi.mock("../src/apps/bookmarks/demo/sample", () => ({ ensureSample: vi.fn(async () => {}) }));
const notify = vi.hoisted(() => vi.fn());
const dismiss = vi.hoisted(() => vi.fn());
const tell = vi.hoisted(() => vi.fn());
const put = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../src/lib/bin", async (original) => ({
  ...(await original<typeof import("../src/lib/bin")>()),
  createBin: vi.fn(() => ({ put })),
}));
vi.mock("@jeswr/suite-ui", async () => {
  const React = await import("react");
  return {
    toast: Object.assign(tell, { error: notify, dismiss }),
    ErrorState: ({
      children,
      actions,
    }: {
      children: React.ReactNode;
      actions: { retry(): void };
    }) =>
      React.createElement(
        "div",
        null,
        children,
        React.createElement("button", { onClick: actions.retry }, "Try again"),
      ),
  };
});
const fallback = (retry: () => void) => (
  <p>
    Couldn't open
    <button type="button" onClick={retry}>
      Retry
    </button>
  </p>
);
function Probe() {
  const state = useBookmarkSnapshot();
  const store = useBookmarks();
  return (
    <div>
      <span>
        {state.status}:{state.items.length}
      </span>
      <button
        type="button"
        onClick={() => {
          void store?.edit(["https://pod.example/one.ttl"], { title: "Edit" });
        }}
      >
        Edit
      </button>
    </div>
  );
}
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function fixture() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const repo: BookmarkRepository = {
    registration: "registered",
    initialize: vi.fn(async () => {}),
    list: vi.fn(async () => ({
      items: [
        { url: "https://pod.example/one.ttl", etag: '"1"', data: { url: "https://example.org/" } },
      ],
      skipped: [],
    })),
    create: vi.fn(),
    update: vi.fn(async () => {
      throw new Error("offline");
    }),
    remove: vi.fn(),
  };
  vi.mocked(createBookmarkRepository).mockReturnValue(repo);
  let changed: ((url?: string) => void) | undefined;
  const unsubscribe = vi.fn();
  const session: PodSession = {
    mode: "demo",
    storageUrl: "https://pod.example/",
    webId: "https://pod.example/profile#me",
    displayName: "Fictional reader",
    fetch: fetch,
    reset: vi.fn(),
    subscribe: (listener) => {
      changed = (url = "https://pod.example/one.ttl") => listener(url);
      return unsubscribe;
    },
  };
  return {
    host,
    root,
    repo,
    session,
    unsubscribe,
    changed: (url?: string) => changed?.(url),
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
it("has a safe loading snapshot outside its provider", async () => {
  const f = fixture();
  try {
    await act(async () => f.root.render(<Probe />));
    expect(f.host.textContent).toContain("loading:0");
  } finally {
    await f.close();
  }
});
it("supplies a deterministic server snapshot without opening a pod", () => {
  expect(renderToString(<Probe />)).toContain("loading");
  expect(createBookmarkRepository).not.toHaveBeenCalled();
});
it("defers notification refreshes while an optimistic write is outstanding", async () => {
  const f = fixture();
  let finish!: () => void;
  vi.mocked(f.repo.update).mockImplementationOnce(async (record, patch) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return { ...record, data: { ...record.data, ...patch } };
  });
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    await act(async () => f.host.querySelector("button")?.click());
    await act(async () => f.changed());
    expect(f.repo.list).toHaveBeenCalledTimes(1);
    // Working out every bookmark's folder at each of its own writes slowed a long change down.
    expect(foldersOf).not.toHaveBeenCalled();
    await act(async () => finish());
  } finally {
    await f.close();
  }
});
it("ignores an initialisation failure after the account has closed", async () => {
  const f = fixture();
  let fail!: (error: Error) => void;
  vi.mocked(ensureSample).mockReturnValueOnce(
    new Promise<void>((_resolve, reject) => {
      fail = reject;
    }),
  );
  await act(async () =>
    f.root.render(
      <BookmarksProvider session={f.session} fallback={fallback}>
        <Probe />
      </BookmarksProvider>,
    ),
  );
  await f.close();
  await act(async () => fail(new Error("Late failure")));
  expect(f.repo.list).not.toHaveBeenCalled();
});
it("loads the session, reconciles change events, reports save failures and unsubscribes", async () => {
  const f = fixture();
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    expect(f.host.textContent).toContain("ready:1");
    expect(createPodClient).toHaveBeenCalledWith({
      storage: f.session.storageUrl,
      fetch: f.session.fetch,
      capabilities: expect.any(Object),
      signal: expect.any(AbortSignal),
    });
    expect(createBookmarkRepository).toHaveBeenCalledWith({
      storage: expect.any(Object),
      fetch: f.session.fetch,
      profile: f.session.webId,
      collectionStorage: expect.any(Object),
      verifyOwnerOnly: expect.any(Function),
    });
    // Another app's change reads nothing; a burst of its own is read at once and once more.
    await act(async () => f.changed("https://pod.example/tasks/one.ttl"));
    expect(f.repo.list).toHaveBeenCalledTimes(1);
    await act(async () => {
      for (let change = 0; change < 20; change++) f.changed();
    });
    expect(f.repo.list).toHaveBeenCalledTimes(2);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(f.repo.list).toHaveBeenCalledTimes(3);
    await act(async () => f.host.querySelector("button")?.click());
    expect(notify).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
  expect(f.unsubscribe).toHaveBeenCalledOnce();
  expect(vi.mocked(createPodClient).mock.calls[0]?.[0].signal?.aborted).toBe(true);
});
it("reports a privacy refusal and uses the shared verifier for real sessions", async () => {
  const f = fixture();
  const session: PodSession = { ...f.session, mode: "solid", publicFetch: f.session.fetch };
  const refusal = new BookmarkPrivacyError();
  vi.mocked(f.repo.update).mockRejectedValueOnce(refusal);
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    expect(vi.mocked(createBookmarkRepository).mock.calls[0]?.[0].verifyOwnerOnly).toBeUndefined();
    await act(async () => f.host.querySelector("button")?.click());
    expect(notify).toHaveBeenCalledWith(refusal.message);
  } finally {
    await f.close();
  }
});
it("uses the isolated demo policy only for the demo session", async () => {
  const f = fixture();
  const session: PodSession = {
    ...f.session,
    fetch: vi.fn(
      async () =>
        new Response(null, {
          headers: { "X-Solid-Demo-Access-Control": "none" },
        }),
    ),
  };
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    const verify = vi.mocked(createBookmarkRepository).mock.calls[0]?.[0].verifyOwnerOnly;
    expect(await verify?.(`${f.session.storageUrl}bookmarks/`)).toBe(true);
    const settings = vi.mocked(createBookmarkRepository).mock.calls[0]?.[0].collectionStorage;
    settings?.setItem("bookmark-test", "assigned");
    expect(settings?.getItem("bookmark-test")).toBe("assigned");
    window.localStorage.removeItem("bookmark-test");
  } finally {
    await f.close();
  }
});
it.each([
  ["unauthenticated", "sign in again"],
  ["forbidden", "Check your permissions"],
  ["rate-limited", "Wait before retrying"],
  ["precondition-failed", "The latest version is shown"],
  ["network", "Couldn't save your change"],
] as const)("explains a %s storage write failure", async (code, message) => {
  const f = fixture();
  vi.mocked(f.repo.update).mockRejectedValueOnce(
    new StorageError(code, { url: f.session.storageUrl, method: "PUT" }),
  );
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    await act(async () => f.host.querySelector("button")?.click());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining(message));
  } finally {
    await f.close();
  }
});
it("reads one bookmark's current version for a pod that gives none, and treats a missing one as gone", async () => {
  const f = fixture();
  const url = "https://pod.example/one.ttl";
  const readRdf = vi.fn();
  vi.mocked(createPodClient).mockResolvedValueOnce({ storage: { readRdf } } as never);
  const dataset = buildBookmark(url, { url: "https://example.org/" });
  const data = parseBookmark(url, dataset) as BookmarkData;
  const version = (etag: string | null) => ({ url, etag, data });
  vi.mocked(f.repo.list).mockResolvedValue({ items: [version(null)], skipped: [] });
  readRdf
    .mockResolvedValueOnce({ dataset, etag: '"read"' })
    .mockRejectedValue(new StorageError("not-found", { url, method: "GET" }));
  vi.mocked(f.repo.update).mockResolvedValueOnce(version(null));
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    await act(async () => f.host.querySelector("button")?.click());
    expect(vi.mocked(f.repo.update).mock.calls[0]?.[0].etag).toBe('"read"');
    expect(notify).not.toHaveBeenCalled();
    // Deleted elsewhere since: the row goes instead of refusing every retry.
    await act(async () => f.host.querySelector("button")?.click());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("changed somewhere else"));
    expect(f.host.textContent).toContain("ready:0");
  } finally {
    await f.close();
  }
});
it("keeps a bookmark on screen when its newer version cannot be read", async () => {
  const f = fixture();
  const readRdf = vi.fn().mockRejectedValue(new Error("offline"));
  vi.mocked(createPodClient).mockResolvedValueOnce({ storage: { readRdf } } as never);
  vi.mocked(f.repo.update).mockRejectedValueOnce(
    new StorageError("precondition-failed", { url: f.session.storageUrl, method: "PUT" }),
  );
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    await act(async () => f.host.querySelector("button")?.click());
    expect(readRdf).toHaveBeenCalledOnce();
    expect(f.host.textContent).toContain("ready:1");
  } finally {
    await f.close();
  }
});
it("says when an edit fails after leaving Bookmarks, unless the account changed", async () => {
  // The failure went unreported, so the typed words were gone without a sign.
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const alice = {
    id: "alice",
    kind: "solid" as const,
    webId: "https://pod.example/profile#me",
    storageUrl: "https://pod.example/",
    issuer: "https://login.example/",
    name: "Alice",
  };
  const getActiveAccount = vi.fn((): typeof alice | undefined => alice);
  // Expired: this is when saves fail, and the message used not to appear or to copy nothing.
  const isActiveAccount = () => false;
  const accounts = { active: alice, sessionVersion: 4, isActiveAccount, getActiveAccount };
  const leaveMidSave = async (typed: string, shell: unknown) => {
    const f = fixture();
    let refuse!: (error: Error) => void;
    vi.mocked(f.repo.update).mockReturnValueOnce(new Promise((_, no) => (refuse = no)));
    const Edit = () => {
      const store = useBookmarks();
      const patch = typed ? { notes: typed } : { archived: true };
      const edit = () => void store?.edit(["https://pod.example/one.ttl"], patch);
      return <button type="button" onClick={edit} />;
    };
    await act(async () =>
      f.root.render(
        <AccountsContext value={shell as never}>
          <BookmarksProvider session={{ ...f.session, active: () => false }} fallback={fallback}>
            <Edit />
          </BookmarksProvider>
        </AccountsContext>,
      ),
    );
    await act(async () => f.host.querySelector("button")?.click());
    await f.close();
    await act(async () => refuse(new Error("offline")));
  };
  await leaveMidSave("Read chapter two", accounts);
  const [message, options] = notify.mock.lastCall ?? [];
  expect(message).toBe("Bookmarks: Couldn't save your change. Try again.");
  expect(options.id).toMatch(/^bookmarks\.unsaved:https:\/\/pod\.example\/profile#me:./);
  const press = async () => {
    const event = { preventDefault: vi.fn() };
    await act(async () => options.action.onClick(event));
    // Sonner closes the message on a press unless this is called.
    expect(event.preventDefault).toHaveBeenCalledOnce();
  };
  // The message holds the only copy, so it stays when the browser refuses the clipboard.
  writeText.mockRejectedValueOnce(new Error("denied"));
  await press();
  // Refused again and again, there is one message about it, and it goes once a copy succeeds.
  const refused = { id: "bookmarks.copy-refused" };
  expect(notify).toHaveBeenLastCalledWith(expect.stringContaining("Couldn't copy"), refused);
  expect(dismiss).not.toHaveBeenCalled();
  await press();
  expect(dismiss).toHaveBeenCalledWith(refused.id);
  expect(writeText).toHaveBeenLastCalledWith("Read chapter two");
  expect(dismiss).toHaveBeenCalledWith(options.id);
  // Someone else may be at this browser by the time the button is pressed.
  writeText.mockClear();
  getActiveAccount.mockReturnValueOnce({ ...alice, webId: "https://bob.example/#me" });
  await press();
  getActiveAccount.mockReturnValueOnce(undefined);
  await press();
  // Sign-out has begun but still waits for something: the account is active until it ends.
  markSignedOut([alice], true);
  await press();
  notify.mockClear();
  await leaveMidSave("Typed as sign-out began", accounts);
  expect(notify).not.toHaveBeenCalled();
  markSignedOut([alice], false);
  expect(writeText).not.toHaveBeenCalled();
  await leaveMidSave("", null);
  expect(notify.mock.lastCall?.[1]).toEqual({
    id: expect.any(String),
    duration: Number.POSITIVE_INFINITY,
  });
  notify.mockClear();
  getActiveAccount.mockReturnValue(undefined);
  await leaveMidSave("Private", accounts);
  expect(notify).not.toHaveBeenCalled();
});
it("says how many bookmarks a partly failed change left", async () => {
  const f = fixture();
  const items = ["one", "two", "three"].map((id) => ({
    url: `https://pod.example/${id}.ttl`,
    etag: '"1"',
    data: { url: `https://example.org/${id}`, tags: ["old"] },
  }));
  vi.mocked(f.repo.list).mockResolvedValue({ items, skipped: [] });
  vi.mocked(f.repo.update)
    .mockImplementationOnce(async (record, patch) => ({
      ...record,
      data: { ...record.data, ...patch },
    }))
    .mockRejectedValueOnce(
      new StorageError("rate-limited", { url: f.session.storageUrl, method: "PUT" }),
    );
  function Rename() {
    const store = useBookmarks();
    return (
      <button type="button" onClick={() => void store?.retag("old", "new")}>
        Rename
      </button>
    );
  }
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Rename />
        </BookmarksProvider>,
      ),
    );
    await act(async () => f.host.querySelector("button")?.click());
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("2 of 3 bookmarks were left as they were"),
    );
  } finally {
    await f.close();
  }
});
it("aborts pending discovery on teardown and ignores a late discovery result", async () => {
  const f = fixture();
  let finish!: (pod: Awaited<ReturnType<typeof createPodClient>>) => void;
  vi.mocked(createPodClient).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () =>
    f.root.render(
      <BookmarksProvider session={f.session} fallback={fallback}>
        <Probe />
      </BookmarksProvider>,
    ),
  );
  const signal = vi.mocked(createPodClient).mock.calls[0]?.[0].signal;
  expect(signal?.aborted).toBe(false);
  await f.close();
  expect(signal?.aborted).toBe(true);
  await act(async () => finish({ storage: {} } as Awaited<ReturnType<typeof createPodClient>>));
  expect(ensureSample).not.toHaveBeenCalled();
  expect(createBookmarkRepository).not.toHaveBeenCalled();
});
it("times out hung discovery, aborts it and retries with a fresh signal", async () => {
  vi.useFakeTimers();
  const f = fixture();
  let finish!: (pod: Awaited<ReturnType<typeof createPodClient>>) => void;
  vi.mocked(createPodClient).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    const first = vi.mocked(createPodClient).mock.calls[0]?.[0].signal;
    expect(f.host.textContent).toContain("loading:0");
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(first?.aborted).toBe(true);
    expect(f.host.textContent).toContain("Couldn't open");
    expect(createBookmarkRepository).not.toHaveBeenCalled();
    // A transport that ignores abort must not open a repository after the deadline.
    await act(async () => finish({ storage: {} } as Awaited<ReturnType<typeof createPodClient>>));
    expect(createBookmarkRepository).not.toHaveBeenCalled();
    expect(f.host.textContent).toContain("Couldn't open");
    await act(async () => f.host.querySelector("button")?.click());
    const second = vi.mocked(createPodClient).mock.calls[1]?.[0].signal;
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    expect(second?.aborted).toBe(false);
    expect(f.host.textContent).toContain("ready:1");
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(f.host.textContent).toContain("ready:1");
  } finally {
    await f.close();
  }
});
it("shows SDK discovery failures without falling back to a protocol-specific client", async () => {
  const f = fixture();
  vi.mocked(createPodClient).mockRejectedValueOnce(new Error("Missing discovery metadata"));
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    expect(f.host.textContent).toContain("Couldn't open");
    expect(createBookmarkRepository).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});
it("shows initialisation errors and retries without a page reload", async () => {
  const f = fixture();
  vi.mocked(ensureSample).mockRejectedValueOnce(new Error("No pod"));
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    expect(f.host.textContent).toContain("Couldn't open");
    await act(async () => f.host.querySelector("button")?.click());
    expect(f.host.textContent).toContain("ready:1");
  } finally {
    await f.close();
  }
});
it("ignores initialisation that completes after teardown", async () => {
  const f = fixture();
  let finish!: () => void;
  vi.mocked(ensureSample).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () =>
    f.root.render(
      <BookmarksProvider session={f.session} fallback={fallback}>
        <Probe />
      </BookmarksProvider>,
    ),
  );
  await f.close();
  await act(async () => finish());
  expect(f.repo.list).not.toHaveBeenCalled();
});

it("knows whether Undo is under the pointer", () => {
  expect(undoHovered()).toBe(false);
});

it("puts deleted bookmarks in a private bin, whose changes don't read the library again", async () => {
  const f = fixture();
  const bins: unknown[] = [];
  let remove = () => {};
  const Deleter = () => {
    const store = useBookmarks();
    bins.push(useBookmarkBin());
    remove = () => {
      store?.remove(["https://pod.example/one.ttl"], () => {});
    };
    return null;
  };
  // Leaving Bookmarks carries the deletion out at once.
  const deleteAndLeave = async (accounts?: unknown) => {
    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        <AccountsContext value={(accounts ?? null) as never}>
          <BookmarksProvider session={f.session} fallback={fallback}>
            <Deleter />
          </BookmarksProvider>
        </AccountsContext>,
      ),
    );
    const reads = vi.mocked(f.repo.list).mock.calls.length;
    await act(async () => f.changed("https://pod.example/bookmarks/.trash/one.ttl"));
    expect(f.repo.list).toHaveBeenCalledTimes(reads);
    remove();
    await act(async () => root.unmount());
    await act(async () => {});
  };
  await deleteAndLeave();
  expect(createBin).toHaveBeenCalledWith({
    storage: expect.any(Object),
    folder: "https://pod.example/bookmarks/",
    now: expect.any(Function),
    onCleanupDenied: expect.any(Function),
    secure: expect.any(Function),
    parse: parseBookmark,
  });
  expect(bins.at(-1)).toEqual({ put });
  await vi.mocked(createBin).mock.calls[0]?.[0].now?.();
  vi.mocked(createBin).mock.calls[0]?.[0].onCleanupDenied?.();
  expect(notify).toHaveBeenCalledWith(
    "You don't have access. Your bookmark is back. We couldn't remove the copy from Recently deleted.",
  );
  expect(put).toHaveBeenCalledExactlyOnceWith({ url: "https://pod.example/one.ttl", etag: '"1"' });
  expect(f.repo.remove).not.toHaveBeenCalled();
  // Storage that can't keep a bin still deletes, and says that this one can't come back.
  put.mockRejectedValueOnce(new BinUnavailableError());
  await deleteAndLeave();
  expect(f.repo.remove).toHaveBeenCalledOnce();
  expect(tell).toHaveBeenCalledExactlyOnceWith(
    "Your pod can't keep deleted bookmarks, so this one was deleted for good.",
  );
  // Another account's message is not shown.
  put.mockRejectedValueOnce(new BinUnavailableError());
  await deleteAndLeave({ active: {}, getActiveAccount: () => undefined });
  const earlier = notify.mock.calls.length;
  vi.mocked(createBin).mock.calls.at(-1)?.[0].onCleanupDenied?.();
  expect(notify).toHaveBeenCalledTimes(earlier);
  expect(tell).toHaveBeenCalledOnce();
  put.mockRejectedValue(new BinUnavailableError());
  vi.mocked(f.repo.list).mockResolvedValue({
    items: ["one", "two"].map((id) => ({
      url: `https://pod.example/${id}.ttl`,
      etag: '"1"',
      data: { url: "https://example.org/" },
    })),
    skipped: [],
  });
  const Both = () => {
    const store = useBookmarks();
    remove = () => {
      store?.remove(["https://pod.example/one.ttl", "https://pod.example/two.ttl"], () => {});
    };
    return null;
  };
  await act(async () =>
    f.root.render(
      <BookmarksProvider session={f.session} fallback={fallback}>
        <Both />
      </BookmarksProvider>,
    ),
  );
  remove();
  await f.close();
  await act(async () => {});
  expect(tell).toHaveBeenLastCalledWith(
    "Your pod can't keep deleted bookmarks, so 2 were deleted for good.",
  );
  put.mockReset();
});

it("stops save and bin notices once the session ends, even before the account list changes", async () => {
  const f = fixture();
  let active = true;
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={{ ...f.session, active: () => active }} fallback={fallback}>
          <Probe />
        </BookmarksProvider>,
      ),
    );
    expect(createBin).toHaveBeenCalledOnce();
    const update = Promise.withResolvers<never>();
    vi.mocked(f.repo.update).mockReturnValueOnce(update.promise);
    await act(async () => f.host.querySelector("button")?.click());
    expect(f.repo.update).toHaveBeenCalledOnce();
    active = false;
    await act(async () => update.reject({ status: 403 }));
    vi.mocked(createBin).mock.calls[0]?.[0].onCleanupDenied?.();
    expect(notify).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("tells the opening screen to explain access denied for a 403", async () => {
  const f = fixture();
  try {
    vi.mocked(ensureSample).mockRejectedValueOnce({ status: 403 });
    await act(async () =>
      f.root.render(
        <BookmarksProvider
          session={f.session}
          fallback={(_retry, denied) => <p>{denied ? "You don't have access" : "offline"}</p>}
        >
          <Probe />
        </BookmarksProvider>,
      ),
    );
    expect(f.host.textContent).toBe("You don't have access");
    expect(f.repo.list).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("retags two SolidOS rows and deletes one without binning their shared file", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  const f = fixture();
  const root = f.session.storageUrl;
  const file = `${root}bookmarks.ttl`;
  const storage = createMemoryStorage({ root, protocol: "solid" });
  const book = "http://www.w3.org/2002/01/bookmark#";
  const ids = [`${file}#original`, `${file}#second`];
  const graph = new Store();
  for (const id of ids) {
    const subject = new TermWrapper(id, graph, DataFactory);
    addIriTriple(subject, "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", `${book}Bookmark`);
    addIriTriple(subject, `${book}recalls`, "https://example.org/page");
  }
  await storage.writeRdf(file, graph, { ifMatch: "*" });
  await storage.create(root, "", { name: "profile", contentType: "text/turtle" });
  const actual = await vi.importActual<typeof import("@jeswr/solid-bookmark/pod")>(
    "@jeswr/solid-bookmark/pod",
  );
  const repo = actual.createBookmarkRepository({
    storage,
    profile: f.session.webId,
    verifyOwnerOnly: async () => true,
  });
  await repo.initialize();
  vi.mocked(createPodClient).mockResolvedValueOnce({ storage } as never);
  vi.mocked(createBookmarkRepository).mockReturnValueOnce(repo);
  let store!: NonNullable<ReturnType<typeof useBookmarks>>;
  function Library() {
    const value = useBookmarks();
    if (value) store = value;
    return null;
  }
  try {
    await act(async () =>
      f.root.render(
        <BookmarksProvider session={f.session} fallback={fallback}>
          <Library />
        </BookmarksProvider>,
      ),
    );
    await store.load();
    expect(store.getSnapshot().items.map(({ id }) => id)).toEqual(ids);
    expect(await store.tag(ids, ["wetlands"])).toBe(true);
    expect((await repo.list()).items.map(({ data }) => data.tags)).toEqual([
      ["wetlands"],
      ["wetlands"],
    ]);
    store.remove(ids.slice(0, 1), () => {});
    store.dispose();
    await store.settled();
    expect(put).not.toHaveBeenCalled();
    expect((await repo.list()).items.map(({ url }) => url)).toEqual(ids.slice(1));
    expect(notify).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});
