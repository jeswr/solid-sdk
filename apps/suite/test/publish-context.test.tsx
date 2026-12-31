// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { PublicationError, type PublishRepository, type StoredSite } from "@jeswr/solid-publish";
import { toast } from "@jeswr/suite-ui";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectPublish } from "../src/apps/publish/lib/data/connect";
import { PublishProvider, usePublish } from "../src/apps/publish/state/publish-context";
import { STALE_ACCOUNT_FAILURE } from "../src/apps/publish/state/workspace";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";

vi.mock("../src/apps/publish/lib/data/connect", () => ({ connectPublish: vi.fn() }));
const session: PodSession = {
  mode: "demo",
  webId: "https://pod.example/me",
  displayName: "Robin Fiction",
  storageUrl: "https://pod.example/",
  fetch: globalThis.fetch,
  subscribe: () => () => {},
  reset: async () => {},
};
function Child() {
  const { snapshot, session } = usePublish();
  return (
    <p>
      {session.displayName}:{snapshot.status}
    </p>
  );
}
function TriggerFailure() {
  const { workspace } = usePublish();
  return (
    <button
      type="button"
      onClick={() => {
        void workspace.reorder("missing-site", []);
      }}
    >
      Fail write
    </button>
  );
}
const siteData = {
  name: "Late",
  description: "",
  author: "Writer",
  theme: "paper" as const,
  inLanguage: "en",
  created: new Date(),
  modified: new Date(),
};
/** A repository whose createSite stays pending until the test rejects it. */
function pendingRepository() {
  const repo = repository();
  const control: { fail: (cause: Error) => void } = { fail: () => {} };
  repo.createSite = vi.fn(
    () =>
      new Promise<StoredSite>((_resolve, reject) => {
        control.fail = reject;
      }),
  );
  return { repo, control };
}
function fallback(error: boolean, retry: () => void) {
  return (
    <button type="button" onClick={retry}>
      {error ? "retry connection" : "connecting"}
    </button>
  );
}
function repository() {
  return {
    listSites: vi.fn(async () => ({ items: [], invalid: [], trash: [] })),
    listPages: vi.fn(async () => ({ items: [], invalid: [], trash: [] })),
  } as unknown as PublishRepository;
}
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
describe("Publish React session context", () => {
  it("requires its provider", () => expect(() => renderToString(<Child />)).toThrow(/provider/));
  it("opens a connected workspace in StrictMode", async () => {
    vi.mocked(connectPublish).mockResolvedValue(repository());
    await act(async () =>
      root.render(
        <StrictMode>
          <PublishProvider session={session} fallback={fallback}>
            <Child />
          </PublishProvider>
        </StrictMode>,
      ),
    );
    expect(host.textContent).toBe("Robin Fiction:ready");
  });
  it("opens without device storage when the browser blocks it", async () => {
    vi.mocked(connectPublish).mockResolvedValue(repository());
    const blocked = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    try {
      await act(async () =>
        root.render(
          <PublishProvider session={session} fallback={fallback}>
            <Child />
          </PublishProvider>,
        ),
      );
      expect(host.textContent).toBe("Robin Fiction:ready");
    } finally {
      blocked.mockRestore();
    }
  });
  it("shows connection failures and retries", async () => {
    vi.mocked(connectPublish)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(repository());
    await act(async () =>
      root.render(
        <PublishProvider session={session} fallback={fallback}>
          <Child />
        </PublishProvider>,
      ),
    );
    expect(host.textContent).toBe("retry connection");
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("Robin Fiction:ready");
    expect(connectPublish).toHaveBeenCalledTimes(2);
  });
  it("preserves the unsupported-access message at the connection boundary", async () => {
    vi.mocked(connectPublish).mockRejectedValueOnce(
      new PublicationError("This pod's access control isn't supported by Publish yet."),
    );
    await act(async () =>
      root.render(
        <PublishProvider session={session} fallback={(_error, _retry, message) => <p>{message}</p>}>
          <Child />
        </PublishProvider>,
      ),
    );
    expect(host.textContent).toContain("This pod's access control isn't supported by Publish yet.");
  });
  it("warns while writes are pending, including after route unmount, and removes the warning on completion", async () => {
    const repo = repository();
    let finish!: () => void;
    repo.createSite = vi.fn(
      (key, data) =>
        new Promise<StoredSite>((resolve) => {
          finish = () =>
            resolve({ url: `https://pod.example/publish/${key}/site.ttl`, etag: '"1"', data });
        }),
    );
    vi.mocked(connectPublish).mockResolvedValue(repo);
    let workspace!: ReturnType<typeof usePublish>["workspace"];
    function Capture() {
      workspace = usePublish().workspace;
      return <p>ready</p>;
    }
    await act(async () =>
      root.render(
        <PublishProvider session={session} fallback={fallback}>
          <Capture />
        </PublishProvider>,
      ),
    );
    const now = new Date();
    let saved!: Promise<boolean>;
    await act(async () => {
      saved = workspace.createSite("new", {
        name: "New",
        description: "",
        author: "Writer",
        theme: "paper",
        inLanguage: "en",
        created: now,
        modified: now,
      }).saved;
    });
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    // Moving to another app is free: the save carries on there, and its failure would say so.
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const anchor = document.createElement("a");
    anchor.href = `${window.location.href.split("#")[0]}#elsewhere`;
    document.body.append(anchor);
    expect(anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(
      true,
    );
    expect(confirm).not.toHaveBeenCalled();
    anchor.remove();
    confirm.mockRestore();
    await act(async () => root.render(<p>Another route</p>));
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    finish();
    expect(await saved).toBe(true);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });
  it("sends a failed write to the global toast after navigating to another route", async () => {
    const errorToast = vi.spyOn(toast, "error").mockReturnValue("late-error");
    const repo = repository();
    let fail!: (cause: Error) => void;
    repo.createSite = vi.fn(
      () =>
        new Promise<StoredSite>((_resolve, reject) => {
          fail = reject;
        }),
    );
    vi.mocked(connectPublish).mockResolvedValue(repo);
    let workspace!: ReturnType<typeof usePublish>["workspace"];
    function Capture() {
      workspace = usePublish().workspace;
      return <p>ready</p>;
    }
    await act(async () =>
      root.render(
        <PublishProvider session={session} fallback={fallback}>
          <Capture />
        </PublishProvider>,
      ),
    );
    const now = new Date();
    let saving!: Promise<boolean>;
    await act(async () => {
      saving = workspace.createSite("late", {
        name: "Late",
        description: "",
        author: "Writer",
        theme: "paper",
        inLanguage: "en",
        created: now,
        modified: now,
      }).saved;
    });
    await act(async () => root.render(<p>Another route</p>));
    fail(new PublicationError("Your site could not be saved."));
    expect(await saving).toBe(false);
    expect(host.textContent).toBe("Another route");
    expect(errorToast).toHaveBeenCalledWith("Your site could not be saved.", {
      id: "publish-failure",
    });
    errorToast.mockRestore();
  });
  it("never shows a late connection from an earlier account", async () => {
    let finish!: (repo: PublishRepository) => void;
    vi.mocked(connectPublish)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(repository());
    await act(async () =>
      root.render(
        <PublishProvider session={session} fallback={fallback}>
          <Child />
        </PublishProvider>,
      ),
    );
    expect(host.textContent).toBe("connecting");
    const second = { ...session, webId: "https://other.example/me", displayName: "Another writer" };
    await act(async () =>
      root.render(
        <PublishProvider session={second} fallback={fallback}>
          <Child />
        </PublishProvider>,
      ),
    );
    expect(host.textContent).toBe("Another writer:ready");
    await act(async () => finish(repository()));
    expect(host.textContent).toBe("Another writer:ready");
  });
  it("ignores a failed connection after the account changes and reports write failures through toast", async () => {
    const errorToast = vi.spyOn(toast, "error").mockReturnValue("test-toast");
    let reject!: (error: unknown) => void;
    vi.mocked(connectPublish)
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, no) => {
            reject = no;
          }),
      )
      .mockResolvedValueOnce(repository());
    await act(async () =>
      root.render(
        <PublishProvider session={session} fallback={fallback}>
          <Child />
        </PublishProvider>,
      ),
    );
    const second = {
      ...session,
      webId: "https://another.example/me",
      displayName: "Another writer",
    };
    await act(async () =>
      root.render(
        <PublishProvider session={second} fallback={fallback}>
          <Child />
        </PublishProvider>,
      ),
    );
    await act(async () => reject(new Error("late failure")));
    expect(host.textContent).toBe("Another writer:ready");
    await act(async () =>
      root.render(
        <PublishProvider session={second} fallback={fallback}>
          <Child />
          <TriggerFailure />
        </PublishProvider>,
      ),
    );
    await act(async () => host.querySelector("button")?.click());
    expect(errorToast).toHaveBeenCalledWith(expect.stringContaining("site"), expect.anything());
    errorToast.mockRestore();
  });
  it("hides a late failure's pod URLs after the shell switches account away from Publish", async () => {
    const errorToast = vi.spyOn(toast, "error").mockReturnValue("stale");
    const live = { id: "account-a", version: 1 };
    const accounts = {
      active: { id: "account-a" },
      sessionVersion: 1,
      isActiveAccount: (id: string, version?: number) => id === live.id && version === live.version,
    } as unknown as AccountsContextValue;
    const { repo, control } = pendingRepository();
    vi.mocked(connectPublish).mockResolvedValue(repo);
    let workspace!: ReturnType<typeof usePublish>["workspace"];
    function Capture() {
      workspace = usePublish().workspace;
      return <p>ready</p>;
    }
    await act(async () =>
      root.render(
        <AccountsContext value={accounts}>
          <PublishProvider session={session} fallback={fallback}>
            <Capture />
          </PublishProvider>
        </AccountsContext>,
      ),
    );
    let saving!: Promise<boolean>;
    await act(async () => {
      saving = workspace.createSite("late", siteData).saved;
    });
    await act(async () => root.render(<p>Another route</p>));
    Object.assign(live, { id: "account-b", version: 2 });
    control.fail(
      new PublicationError("Couldn't read permissions for https://pod.example/publish/."),
    );
    expect(await saving).toBe(false);
    expect(errorToast).toHaveBeenCalledExactlyOnceWith(STALE_ACCOUNT_FAILURE, expect.anything());
    expect(JSON.stringify(errorToast.mock.calls)).not.toContain("pod.example");
    errorToast.mockRestore();
  });
  it("hides a late failure's pod URLs after a standalone session changes account", async () => {
    const errorToast = vi.spyOn(toast, "error").mockReturnValue("stale");
    const { repo, control } = pendingRepository();
    vi.mocked(connectPublish).mockResolvedValueOnce(repo).mockResolvedValueOnce(repository());
    let workspace!: ReturnType<typeof usePublish>["workspace"];
    function Capture() {
      workspace = usePublish().workspace;
      return <p>{usePublish().session.displayName}</p>;
    }
    await act(async () =>
      root.render(
        <PublishProvider key="a" session={session} fallback={fallback}>
          <Capture />
        </PublishProvider>,
      ),
    );
    let saving!: Promise<boolean>;
    await act(async () => {
      saving = workspace.createSite("late", siteData).saved;
    });
    const second = { ...session, webId: "https://other.example/me", displayName: "Another writer" };
    await act(async () =>
      root.render(
        <PublishProvider key="b" session={second} fallback={fallback}>
          <Capture />
        </PublishProvider>,
      ),
    );
    expect(host.textContent).toBe("Another writer");
    control.fail(
      new PublicationError("Couldn't read permissions for https://pod.example/publish/."),
    );
    expect(await saving).toBe(false);
    expect(errorToast).toHaveBeenCalledExactlyOnceWith(STALE_ACCOUNT_FAILURE, expect.anything());
    errorToast.mockRestore();
  });
});

it("checks the public site when the author returns or changes its sharing in a different tab", async () => {
  const repo = repository();
  const url = "https://pod.example/publish/test/site.ttl";
  const publicUrl = "https://pod.example/public/sites/test/";
  repo.listSites = vi.fn(async () => ({
    items: [{ url, etag: "site", data: { ...siteData, publicUrl } }],
    invalid: [],
    trash: [],
  }));
  repo.listPages = vi.fn(async () => ({
    items: [
      {
        url: new URL("pages/test.ttl", url).href,
        etag: "page",
        data: {
          title: "Post",
          summary: "",
          slug: "hello",
          status: "published" as const,
          kind: "post" as const,
          body: "",
          modified: new Date(),
          position: 0,
        },
      },
    ],
    invalid: [],
    trash: [],
  }));
  repo.isCurrent = vi.fn(async () => true);
  repo.isClosed = vi.fn(async () => false);
  vi.mocked(connectPublish).mockResolvedValue(repo);
  const unsubscribe = vi.fn();
  let changed!: (url: string) => void;
  const active = {
    ...session,
    subscribe: (fn: typeof changed) => {
      changed = fn;
      return unsubscribe;
    },
  };
  function Status() {
    return <p>{usePublish().snapshot.closed.length ? "Closed" : "Open"}</p>;
  }
  await act(async () =>
    root.render(
      <PublishProvider session={active} fallback={fallback}>
        <Status />
      </PublishProvider>,
    ),
  );
  expect(host.textContent).toBe("Open");
  vi.mocked(repo.isClosed).mockResolvedValue(true);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(host.textContent).toBe("Closed");
  vi.mocked(repo.isClosed).mockResolvedValue(false);
  await act(async () => {
    changed("https://pod.example/folder/notes");
  });
  expect(host.textContent).toBe("Closed");
  await act(async () => {
    changed(`${publicUrl}.acl`);
  });
  expect(host.textContent).toBe("Open");
  vi.mocked(repo.isClosed).mockResolvedValue(true);
  const visible = vi.spyOn(document, "visibilityState", "get");
  visible.mockReturnValue("hidden");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(host.textContent).toBe("Open");
  visible.mockReturnValue("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  visible.mockRestore();
  expect(host.textContent).toBe("Closed");
  await act(async () => root.render(null));
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it("keeps distinct storage warnings visible until dismissed or the account changes", async () => {
  vi.mocked(connectPublish).mockResolvedValue(repository());
  let current!: ReturnType<typeof usePublish>;
  function Reader() {
    current = usePublish();
    return null;
  }
  const show = (active: PodSession) =>
    act(async () => {
      root.render(
        <PublishProvider session={active} fallback={fallback}>
          <Reader />
        </PublishProvider>,
      );
    });
  await show(session);
  const report = vi.mocked(connectPublish).mock.calls.at(-1)?.[1];
  expect(report).toBeTypeOf("function");
  await act(async () => {
    report?.("Kept the picture");
    report?.("Kept the picture");
    report?.("Kept the page");
  });
  expect(current.warnings).toEqual(["Kept the picture", "Kept the page"]);
  await act(async () => current.dismissWarnings());
  expect(current.warnings).toEqual([]);
  await act(async () => report?.("Kept the picture"));
  await show({ ...session, webId: "https://another.example/me" });
  await act(async () => report?.("An earlier save finished"));
  expect(current.warnings).toEqual([]);
});

it("follows the open page and appearance while visible and stops on leaving", async () => {
  const { watchOpenSite } = await import("../src/apps/publish/state/watch-open-site");
  let tell!: (url: string) => void;
  const stop = vi.fn();
  const subscribe = (fn: typeof tell) => {
    tell = fn;
    return stop;
  };
  const visit = vi.fn(
    async (_site: string, _page?: string, _pageOnly?: boolean, _signal?: AbortSignal) => {},
  );
  const folder = "https://pod.example/publish/notes/";
  const site = `${folder}site.ttl`;
  const page = `${folder}pages/test.ttl`;
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.useFakeTimers();
  try {
    const close = watchOpenSite({ mode: "solid", subscribe }, visit, site, page);
    await vi.advanceTimersByTimeAsync(500);
    expect(visit).toHaveBeenCalledWith(site, page, true, expect.any(AbortSignal));
    visit.mockClear();
    tell(`${folder}versions/test.ttl`);
    tell(`${folder}pages/else.ttl`);
    tell("https://pod.example/publish/other/pages/test.ttl");
    await vi.advanceTimersByTimeAsync(500);
    expect(visit).not.toHaveBeenCalled();
    tell(page);
    tell(`${folder}changes/test.ttl`);
    tell(site);
    tell(`${folder}look.ttl`);
    await vi.advanceTimersByTimeAsync(500);
    expect(visit).toHaveBeenCalledOnce();
    expect(visit).toHaveBeenCalledWith(site, page, false, expect.any(AbortSignal));
    visit.mockClear();
    visible.mockReturnValue("hidden");
    await vi.advanceTimersByTimeAsync(30_000);
    visible.mockReturnValue("visible");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(500);
    expect(visit).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(500);
    expect(visit).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(visit).toHaveBeenLastCalledWith(site, page, true, expect.any(AbortSignal));
    expect(visit).toHaveBeenCalledTimes(2);
    const signal = visit.mock.calls[0]?.[3];
    visit.mockClear();
    tell(page);
    close();
    expect(signal?.aborted).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(visit).not.toHaveBeenCalled();
    const leave = watchOpenSite({ mode: "demo", subscribe }, visit, site);
    tell(page);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(visit).toHaveBeenCalledOnce();
    expect(visit).toHaveBeenCalledWith(site, undefined, false, expect.any(AbortSignal));
    leave();
    const hide = watchOpenSite({ mode: "demo", subscribe }, visit, site, page);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(visit).toHaveBeenCalledTimes(2);
    hide();
  } finally {
    online.mockRestore();
    visible.mockRestore();
    vi.useRealTimers();
  }
});
