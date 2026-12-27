// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { type JournalEntry, JournalPrivacyError, type JournalStore } from "@jeswr/solid-journal";
import { toast } from "@jeswr/suite-ui";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/journal/demo/sample";
import { openJournalData } from "../src/apps/journal/lib/data/store";
import { createJournalDrafts } from "../src/apps/journal/lib/drafts";
import { JOURNAL_REPLAY } from "../src/apps/journal/offline/entry";
import { JournalProvider, useDrafts, useJournal } from "../src/apps/journal/state/journal-context";
import { RELOAD_GAP_MS } from "../src/lib/pod-reloads";
import type { PodSession } from "../src/lib/session/pod-session";
import { ConnectionContext } from "../src/shell/sync/connection-state";
import { EditContext, type EditSession } from "../src/shell/sync/edit-context";

vi.mock("../src/apps/journal/demo/sample", () => ({ ensureSample: vi.fn(async () => {}) }));
vi.mock("../src/apps/journal/lib/data/store", () => ({ openJournalData: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({ toast: { error: vi.fn(), warning: vi.fn() } }));
const session = {
  mode: "demo",
  webId: "https://pod.example/profile#me",
  storageUrl: "https://pod.example/",
  fetch: vi.fn(),
  subscribe: vi.fn(() => vi.fn()),
} as unknown as PodSession;
let root: Root;
let host: HTMLDivElement;
let store: JournalStore;
function Probe() {
  const value = useJournal();
  return <p>{value.loading ? "Loading" : `${value.entries.length} entries`}</p>;
}
beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  store = {
    container: "https://pod.example/journal/",
    initialize: vi.fn(async () => {}),
    register: vi.fn(async () => {}),
    makePrivate: vi.fn(async () => {}),
    list: vi.fn(async () => []),
    read: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    attach: vi.fn(),
    photo: vi.fn(),
  };
  vi.mocked(openJournalData).mockResolvedValue(store);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render(probe = <Probe />) {
  await act(async () =>
    root.render(
      <JournalProvider
        session={session}
        fallback={(error, retry, makePrivate) => (
          <button type="button" onClick={makePrivate ?? retry}>
            {error ? (makePrivate ? "Make my journal private" : "Retry opening") : "Opening"}
          </button>
        )}
      >
        {probe}
      </JournalProvider>,
    ),
  );
}
it("initialises, seeds and loads, rechecks on journal and storage-root changes, and cleans up", async () => {
  await render();
  expect(host.textContent).toBe("0 entries");
  expect(ensureSample).toHaveBeenCalledWith(
    session,
    expect.objectContaining({ container: store.container }),
  );
  const notify = vi.mocked(session.subscribe).mock.calls[0]?.[0];
  // An empty demo is read, given its samples, and read again.
  expect(store.list).toHaveBeenCalledTimes(2);
  await act(async () => notify?.("https://pod.example/other/file"));
  expect(store.list).toHaveBeenCalledTimes(2);
  await act(async () => notify?.("https://pod.example/journal/change.ttl"));
  expect(store.list).toHaveBeenCalledTimes(3);
  // Only what changed is read again.
  expect(store.list).toHaveBeenLastCalledWith(expect.objectContaining({ onlyChanged: true }));
  // The next reload waits a moment, for changes that come in bursts.
  await act(() => new Promise((done) => setTimeout(done, RELOAD_GAP_MS + 20)));
  vi.mocked(store.list).mockResolvedValueOnce([
    { created: new Date(), url: `${store.container}one.ttl`, etag: '"1"', text: "Private words" },
  ]);
  await act(async () => notify?.(session.storageUrl));
  expect(host.textContent).toBe("1 entries");
  await act(() => new Promise((done) => setTimeout(done, RELOAD_GAP_MS + 20)));
  vi.mocked(store.list).mockImplementationOnce(async (options) => {
    options?.onPrivacySkip?.(`${store.container}one.ttl`);
    return [];
  });
  await act(async () => notify?.(session.storageUrl));
  expect(host.textContent).toBe("0 entries");
  expect(store.list).toHaveBeenCalledTimes(5);
  await act(async () => root.unmount());
  expect(vi.mocked(session.subscribe).mock.results[0]?.value).toHaveBeenCalledOnce();
  root = createRoot(host);
});

it("rechecks access after a pending save settles when focus returns mid-save", async () => {
  let rejectSave!: (error: Error) => void;
  vi.mocked(store.save).mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectSave = reject;
    }),
  );
  function SaveProbe() {
    const { controller } = useJournal();
    return (
      <button type="button" onClick={() => controller.save({ created: new Date(), text: "Draft" })}>
        Save
      </button>
    );
  }
  await render(<SaveProbe />);
  await act(async () => host.querySelector("button")?.click());
  expect(store.save).toHaveBeenCalledOnce();
  const notify = vi.mocked(session.subscribe).mock.calls[0]?.[0];
  await act(async () => notify?.(session.storageUrl));
  expect(store.list).toHaveBeenCalledTimes(2);
  await act(async () => rejectSave(new Error("offline")));
  expect(store.list).toHaveBeenCalledTimes(3);
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("kept here for retry"));
});
it("shows a recoverable setup error and retries", async () => {
  vi.mocked(openJournalData).mockRejectedValueOnce(new Error("offline"));
  await render();
  expect(host.textContent).toBe("Retry opening");
  await act(async () => host.querySelector("button")?.click());
  expect(host.textContent).toBe("0 entries");
});
it("doesn't install subscriptions after unmounting during setup", async () => {
  let resolve!: (store: JournalStore) => void;
  vi.mocked(openJournalData).mockReturnValueOnce(
    new Promise((yes) => {
      resolve = yes;
    }),
  );
  await render();
  expect(host.textContent).toBe("Opening");
  await act(async () => root.unmount());
  await act(async () => resolve(store));
  expect(session.subscribe).not.toHaveBeenCalled();
  root = createRoot(host);
});

it("doesn't subscribe after unmounting during the first journal load", async () => {
  let resolve!: (entries: JournalEntry[]) => void;
  vi.mocked(store.list).mockReturnValueOnce(
    new Promise((yes) => {
      resolve = yes;
    }),
  );
  await render();
  expect(host.textContent).toBe("Loading");
  await act(async () => root.unmount());
  await act(async () => resolve([]));
  expect(session.subscribe).not.toHaveBeenCalled();
  root = createRoot(host);
});

it("ignores a startup rejection after unmounting", async () => {
  let reject!: (error: Error) => void;
  vi.mocked(openJournalData).mockReturnValueOnce(
    new Promise((_, no) => {
      reject = no;
    }),
  );
  await render();
  await act(async () => root.unmount());
  await act(async () => reject(new Error("offline")));
  expect(host.textContent).toBe("");
  expect(session.subscribe).not.toHaveBeenCalled();
  root = createRoot(host);
});
it("requires a context", () => {
  expect(() => renderToString(<Probe />)).toThrow("Journal provider");
});

it("offers explicit privacy repair without seeding or reading shared content", async () => {
  vi.mocked(store.initialize).mockRejectedValueOnce(
    new JournalPrivacyError("shared", undefined, true),
  );
  await render();
  expect(host.textContent).toBe("Make my journal private");
  expect(store.makePrivate).not.toHaveBeenCalled();
  expect(ensureSample).not.toHaveBeenCalled();
  expect(store.list).not.toHaveBeenCalled();
  await act(async () => host.querySelector("button")?.click());
  expect(store.makePrivate).toHaveBeenCalledOnce();
  expect(host.textContent).toBe("0 entries");
});

it("retains the repair action when making private fails", async () => {
  vi.mocked(store.initialize).mockRejectedValueOnce(
    new JournalPrivacyError("shared", undefined, true),
  );
  vi.mocked(store.makePrivate).mockRejectedValueOnce(new Error("offline"));
  await render();
  await act(async () => host.querySelector("button")?.click());
  expect(host.textContent).toBe("Make my journal private");
  expect(ensureSample).not.toHaveBeenCalled();
});

it("passes the actionable privacy explanation to the boot screen", async () => {
  const message =
    "The journal folder and its entries have different permissions. Review both in Drive.";
  vi.mocked(store.initialize).mockRejectedValueOnce(new JournalPrivacyError(message));
  await act(async () =>
    root.render(
      <JournalProvider
        session={session}
        fallback={(error, _retry, _repair, explanation) => <p>{error ? explanation : "Opening"}</p>}
      >
        <Probe />
      </JournalProvider>,
    ),
  );
  expect(host.textContent).toBe(message);
  expect(store.makePrivate).not.toHaveBeenCalled();
  expect(store.list).not.toHaveBeenCalled();
});

it("updates the privacy explanation when repair is refused", async () => {
  vi.mocked(store.initialize).mockRejectedValueOnce(
    new JournalPrivacyError("Shared journal", undefined, true),
  );
  vi.mocked(store.makePrivate).mockRejectedValueOnce(
    new JournalPrivacyError("Review both permission scopes in Drive."),
  );
  await act(async () =>
    root.render(
      <JournalProvider
        session={session}
        fallback={(_error, _retry, repair, explanation) => (
          <button type="button" onClick={repair}>
            {explanation}
          </button>
        )}
      >
        <Probe />
      </JournalProvider>,
    ),
  );
  expect(host.textContent).toBe("Shared journal");
  await act(async () => host.querySelector("button")?.click());
  expect(host.textContent).toBe("Review both permission scopes in Drive.");
});

it("offers a reload when setup refuses privacy before it has a store to repair", async () => {
  vi.mocked(openJournalData).mockRejectedValueOnce(
    new JournalPrivacyError("Open the journal first", undefined, true),
  );
  await render();
  expect(host.textContent).toBe("Retry opening");
  expect(store.makePrivate).not.toHaveBeenCalled();
});

it("shows entries before registration settles, then its warning", async () => {
  let settle!: () => void;
  let warning: string | undefined;
  Object.defineProperty(store, "registrationWarning", { get: () => warning });
  vi.mocked(store.register).mockReturnValueOnce(
    new Promise((resolve) => {
      settle = resolve;
    }),
  );
  function Warning() {
    const { entries, loading, store: shown } = useJournal();
    return (
      <p>{loading ? "Loading" : `${entries.length} ${shown.registrationWarning ?? "quiet"}`}</p>
    );
  }
  await render(<Warning />);
  expect(store.initialize).toHaveBeenCalledExactlyOnceWith({ opening: true });
  expect(host.textContent).toBe("0 quiet");
  warning = "Review permissions";
  await act(async () => settle());
  expect(host.textContent).toBe("0 Review permissions");
});

it("keeps the journal open when registration fails, and stays quiet after unmounting", async () => {
  vi.mocked(store.register).mockRejectedValueOnce(new Error("conflict"));
  await render();
  expect(host.textContent).toBe("0 entries");
  expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("other apps may not find them yet"),
  );
  await act(async () => root.unmount());
  root = createRoot(host);
  let reject!: (error: Error) => void;
  vi.mocked(store.register).mockReturnValueOnce(
    new Promise((_, no) => {
      reject = no;
    }),
  );
  await render();
  await act(async () => root.unmount());
  await act(async () => reject(new Error("offline")));
  expect(toast.warning).toHaveBeenCalledOnce();
  root = createRoot(host);
});

it("doesn't register a journal whose folder check failed", async () => {
  vi.mocked(store.initialize).mockRejectedValueOnce(
    new JournalPrivacyError("shared", undefined, true),
  );
  await render();
  expect(store.register).not.toHaveBeenCalled();
});

it("opens a demo journal that has entries without checking for samples", async () => {
  vi.mocked(store.list).mockResolvedValueOnce([
    { created: new Date(), url: `${store.container}one.ttl`, etag: '"1"', text: "Words" },
  ]);
  await render();
  expect(host.textContent).toBe("1 entries");
  expect(ensureSample).not.toHaveBeenCalled();
  expect(store.list).toHaveBeenCalledOnce();
});

it("shows what the sample check of an empty demo read, without reading it again", async () => {
  vi.mocked(ensureSample).mockImplementationOnce(async (_, given) => {
    await given.list();
  });
  await render();
  expect(host.textContent).toBe("0 entries");
  expect(store.list).toHaveBeenCalledTimes(2);
});

it("lists a real account's journal once, reporting skipped entries, and adds no samples", async () => {
  const solid = { ...session, mode: "solid" } as PodSession;
  await act(async () =>
    root.render(
      <JournalProvider session={solid} fallback={() => <p>Opening</p>}>
        <Probe />
      </JournalProvider>,
    ),
  );
  expect(host.textContent).toBe("0 entries");
  expect(ensureSample).not.toHaveBeenCalled();
  expect(store.list).toHaveBeenCalledExactlyOnceWith({
    onPrivacySkip: expect.any(Function),
    onProgress: expect.any(Function),
  });
});

it("reads a photo once while the page is open", async () => {
  vi.mocked(store.photo).mockResolvedValue(new Blob(["photo"]));
  let photo: ((url: string) => Promise<Blob>) | undefined;
  function PhotoProbe() {
    photo = useJournal().photo;
    return null;
  }
  await render(<PhotoProbe />);
  const url = `${store.container}one.png`;
  expect(await photo?.(url)).toBe(await photo?.(url));
  expect(store.photo).toHaveBeenCalledExactlyOnceWith(url);
});

it("keeps drafts for the open account and refuses them once it is signed out", async () => {
  localStorage.clear();
  let active = true;
  Object.assign(session, { active: () => active });
  function DraftProbe() {
    const { drafts } = useJournal();
    const kept = useDrafts();
    const put = () =>
      drafts.put({
        id: "one",
        updated: kept.length,
        created: "2026-12-23T18:00:00.000Z",
        title: "",
        text: "Words",
        tags: [],
        location: "",
        weather: "",
        images: [],
      });
    return (
      <button type="button" onClick={put}>
        {kept.map((draft) => `${draft.text} ${draft.updated}`)}
      </button>
    );
  }
  try {
    await render(<DraftProbe />);
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("Words 0");
    // Signed out in another tab, which this one only learns from the stored accounts.
    localStorage.setItem("suite.accounts.v1", '{"accounts":[],"activeId":null}');
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("Words 0");
    const account = {
      id: "one",
      webId: session.webId,
      name: "Alice",
      storageUrl: session.storageUrl,
      kind: "demo",
    };
    const other = { ...account, id: "two", storageUrl: "https://other.example/" };
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ accounts: [other, account], activeId: "one" }),
    );
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("Words 1");
    active = false;
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("Words 1");
  } finally {
    Reflect.deleteProperty(session, "active");
    localStorage.clear();
  }
});

it("offers drafts of another storage only while nobody uses it here", async () => {
  localStorage.clear();
  const draft = {
    id: "one",
    updated: 0,
    created: "2026-12-23T18:00:00.000Z",
    title: "",
    text: "Words",
    tags: [],
    location: "",
    weather: "",
    images: [],
  };
  const earlier = "https://earlier.example/";
  createJournalDrafts(() => localStorage, { ...session, storageUrl: earlier }).put(draft);
  const account = { id: "one", webId: session.webId, name: "Alice", kind: "demo" };
  const here = { ...account, storageUrl: session.storageUrl };
  const signedIn = (...accounts: object[]) =>
    localStorage.setItem("suite.accounts.v1", JSON.stringify({ accounts, activeId: "one" }));
  function StrandedProbe() {
    return <p>{useJournal().drafts.getStranded().length} left behind</p>;
  }
  try {
    // Also in a browser that doesn't list its accounts.
    for (const list of [() => {}, () => signedIn(here)]) {
      list();
      await render(<StrandedProbe />);
      expect(host.textContent).toBe("1 left behind");
      await act(async () => root.unmount());
      root = createRoot(host);
    }
    signedIn(here, { ...account, id: "two", storageUrl: earlier });
    await render(<StrandedProbe />);
    expect(host.textContent).toBe("0 left behind");
  } finally {
    localStorage.clear();
  }
});

it("says a draft is not kept when the browser blocks storage", async () => {
  function DraftProbe() {
    const { drafts } = useJournal();
    const [kept, setKept] = useState<boolean>();
    const put = () =>
      setKept(drafts.put({ ...blank, id: "one", updated: 1, created: "2026-12-23T18:00:00.000Z" }));
    return (
      <button type="button" onClick={put}>
        {String(kept)}
      </button>
    );
  }
  const blank = { title: "", text: "Words", tags: [], location: "", weather: "", images: [] };
  await render(<DraftProbe />);
  vi.stubGlobal("localStorage", {
    getItem() {
      throw new Error("blocked");
    },
  });
  try {
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("false");
  } finally {
    vi.unstubAllGlobals();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  }
});

it("opens on the device before verification, refreshes on reconnect and follows this journal's work", async () => {
  const rows: { id: string; guard?: { tag: string } }[] = [];
  let changed = () => {};
  const outbox = {
    ready: Promise.resolve(),
    pending: () => rows,
    localBody: vi.fn(async () => null),
    on(_type: string, listener: () => void) {
      changed = listener;
      return () => {};
    },
  };
  const edits = {
    account: session,
    signal: new AbortController().signal,
    outbox,
  } as unknown as EditSession;
  let controller!: ReturnType<typeof useJournal>["controller"];
  function Here() {
    controller = useJournal().controller;
    return <Probe />;
  }
  const show = (online: boolean) =>
    act(async () =>
      root.render(
        <ConnectionContext.Provider
          value={{
            subscribe: () => () => {},
            getSnapshot: () => (online ? "online" : "reconnecting"),
          }}
        >
          <EditContext.Provider value={edits}>
            <JournalProvider session={session} fallback={() => null}>
              <Here />
            </JournalProvider>
          </EditContext.Provider>
        </ConnectionContext.Provider>,
      ),
    );
  await show(false);
  expect(host.textContent).toBe("0 entries");
  expect(openJournalData).not.toHaveBeenCalled();
  expect(ensureSample).not.toHaveBeenCalled();
  await show(true);
  expect(store.initialize).toHaveBeenCalledOnce();
  const reload = vi.spyOn(controller, "reload");
  rows.push({ id: "other", guard: { tag: "tasks.intent.v1" } }, { id: "plain" });
  await act(async () => changed());
  expect(reload).not.toHaveBeenCalled();
  rows.push({ id: "entry", guard: { tag: JOURNAL_REPLAY } });
  await act(async () => changed());
  expect(outbox.localBody).toHaveBeenCalledWith("entry");
  expect(reload).toHaveBeenCalledOnce();
  await act(async () => {
    controller.save({ text: "Words", created: new Date() });
    rows.pop();
    changed();
    expect(reload).toHaveBeenCalledOnce();
    await controller.settled();
  });
  expect(reload).toHaveBeenCalledTimes(2);
});

it("reads already waiting entries when the queue opens after the journal", async () => {
  const localBody = vi.fn(async () => null);
  const editSession = {
    account: session,
    signal: new AbortController().signal,
    outbox: {
      ready: Promise.resolve(),
      pending: () => [{ id: "restored", guard: { tag: JOURNAL_REPLAY } }],
      on: () => () => {},
      localBody,
    },
  } as unknown as EditSession;
  const show = (edits: EditSession | null) =>
    act(async () =>
      root.render(
        <ConnectionContext.Provider
          value={{ subscribe: () => () => {}, getSnapshot: () => "offline" }}
        >
          <EditContext.Provider value={edits}>
            <JournalProvider session={session} fallback={() => null}>
              <Probe />
            </JournalProvider>
          </EditContext.Provider>
        </ConnectionContext.Provider>,
      ),
    );
  await show(null);
  expect(host.textContent).toBe("0 entries");
  await show(editSession);
  expect(localBody).toHaveBeenCalledWith("restored");
  expect(openJournalData).not.toHaveBeenCalled();
});

it("fences cached and in-flight photos when the account signs out", async () => {
  const loading = Promise.withResolvers<Blob>();
  let active = true;
  const current = { ...session, active: () => active };
  vi.mocked(store.photo)
    .mockResolvedValueOnce(new Blob(["cached"]))
    .mockReturnValueOnce(loading.promise);
  let photo!: ReturnType<typeof useJournal>["photo"];
  function PhotoProbe() {
    photo = useJournal().photo;
    return null;
  }
  await act(async () =>
    root.render(
      <JournalProvider session={current} fallback={() => null}>
        <PhotoProbe />
      </JournalProvider>,
    ),
  );
  const url = `${store.container}one.png`;
  await photo(url);
  const second = photo(`${store.container}two.png`);
  active = false;
  loading.resolve(new Blob(["in flight"]));
  await expect(second).rejects.toThrow();
  await expect(photo(url)).rejects.toThrow();
  expect(store.photo).toHaveBeenCalledTimes(2);
});
