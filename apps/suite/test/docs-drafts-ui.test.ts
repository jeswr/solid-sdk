// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
import { Blob as NodeBlob } from "node:buffer";
// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { TooltipProvider, toast } from "@jeswr/suite-ui";
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IndexeddbPersistence } from "y-indexeddb";
import { Doc, XmlElement, XmlText } from "yjs";
import { DocumentList } from "../src/apps/docs/components/document-list";
import {
  draftLock,
  draftMirrorName,
  listLocalDrafts,
  resumeFolderDocuments,
  withDraftLock,
} from "../src/apps/docs/editor/drafts";
import { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { useDocument } from "../src/apps/docs/hooks/use-document";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { readShortcut } from "../src/apps/drive/lib/documents/shortcuts";
import { isShortcut } from "../src/apps/drive/lib/files/paths";
import { closePlacement, currentPlacement } from "../src/apps/drive/state/placement-offers";
import { startInFolder, takeStartFolder } from "../src/apps/drive/state/start-document";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { encodeRef } from "../src/lib/refs";
import { settleCopies } from "../src/lib/session/device-databases";
import type { PodSession } from "../src/lib/session/pod-session";

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.params,
  usePathname: () => "/docs/new",
}));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children }: { children: ReactNode }) => children,
}));
const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
beforeEach(() => {
  navigation.router.replace.mockClear();
  navigation.router.push.mockClear();
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  navigation.params = new URLSearchParams();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/docs/new");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
async function session(): Promise<PodSession> {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  return {
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    displayName: DEMO_NAME,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
}
it("lists separate orphaned drafts with links that resume their own URL identities", async () => {
  const account = await session();
  for (const id of ["first", "second"]) {
    const draft = new DocumentPersistence(account, id);
    await draft.open();
    draft.online = false;
    draft.rename(`Draft ${id}`);
    await vi.waitFor(async () => expect(await draft.local?.get("pending")).toBe(1));
    await draft.destroy();
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        createElement(TooltipProvider, null, createElement(DocumentList, { session: account })),
      ),
    );
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[aria-label="Unsaved documents on this device"]')).not.toBeNull();
    });
    expect(
      Array.from(host.querySelectorAll('a[href^="/docs/new?draft="]')).map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ]),
    ).toEqual([
      ["Resume Draft first", "/docs/new?draft=first"],
      ["Resume Draft second", "/docs/new?draft=second"],
    ]);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  true,
  false,
])("keeps a draft with the original storage when starting in a folder is %s", async (filed) => {
  const account = await session();
  const id = crypto.randomUUID();
  const folder = encodeRef(`${account.storageUrl}drive/Plans/`);
  const original = new DocumentPersistence(
    account,
    id,
    undefined,
    filed ? { folder, paper: {} } : undefined,
  );
  await original.open();
  original.online = false;
  original.rename("Private notes");
  await original.flush();
  await original.destroy();

  const other = { ...account, storageUrl: "https://elsewhere.test/", fetch: vi.fn<typeof fetch>() };
  const second = new DocumentPersistence(other, id);
  second.online = false;
  try {
    // The same address in another pod is another draft, and shows nothing of this one.
    await second.open();
    expect(second.title).not.toBe("Private notes");
    expect(
      await listLocalDrafts(other.webId, other.storageUrl, undefined, {
        session: other,
        store: second.store,
      }),
    ).toEqual([]);
    expect(other.fetch).not.toHaveBeenCalled();
  } finally {
    await second.destroy();
  }
  const back = new DocumentPersistence(account, id);
  back.online = false;
  await back.open();
  expect(back.title).toBe("Private notes");
  await back.destroy();
});

it("keeps other drafts visible when an older draft cannot be identified, and retries the list", async () => {
  const account = await session();
  const doc = new Doc();
  const old = new IndexeddbPersistence(
    `suite.docs.draft:${JSON.stringify([account.webId, "old"])}`,
    doc,
  );
  await old.whenSynced;
  await old.set("pending", 1);
  await old.set("creating", "{");
  const draft = new DocumentPersistence(account, "working");
  await draft.open();
  draft.online = false;
  draft.rename("Keep my draft");
  await vi.waitFor(async () => expect(await draft.local?.get("pending")).toBe(1));
  await draft.destroy();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        createElement(TooltipProvider, null, createElement(DocumentList, { session: account })),
      ),
    );
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain("Resume Keep my draft");
    });
    expect(host.textContent).toContain("Couldn't check all drafts on this device");
    const retry = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Check drafts again",
    );
    if (!retry) throw new Error("Missing draft retry");
    await old.del("creating");
    await act(async () => retry.click());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('a[href="/docs/new?draft=old"]')).not.toBeNull();
    });
    expect(host.textContent).not.toContain("Couldn't check all drafts");
  } finally {
    await act(async () => root.unmount());
    await old.destroy();
    doc.destroy();
  }
});

it("keeps a folder choice across apps when local storage is unavailable", async () => {
  const account = await session();
  const folder = `${DEMO_ROOT}drive/Chosen/`;
  vi.stubGlobal("localStorage", undefined);
  expect(startInFolder(account, "other-tab", folder, false)).toBe(false);
  startInFolder(account, "private", folder);
  expect(takeStartFolder({ ...account }, "private")).toBe(encodeRef(folder));
  expect(takeStartFolder(account, "private")).toBeFalsy();
  vi.stubGlobal("sessionStorage", undefined);
  expect(startInFolder(account, "other", folder)).toBe(false);
  expect(takeStartFolder(account, "other")).toBeFalsy();
});

it("keeps the URL draft on rerender and opens a fresh draft on New or account switch", async () => {
  const account = await session();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let runtime: DocumentPersistence | null = null;
  function Harness({ session }: { session: PodSession }) {
    runtime = useDocument(session, undefined).runtime;
    return createElement("p", null, runtime?.draftId ?? "opening");
  }
  const waitForOpen = () =>
    vi.waitFor(async () => {
      await act(async () => {});
      expect(runtime).not.toBeNull();
    });
  try {
    await act(async () => root.render(createElement(Harness, { session: account })));
    await waitForOpen();
    const first = runtime as unknown as DocumentPersistence;
    expect(new URL(window.location.href).searchParams.get("draft")).toBe(first.draftId);
    navigation.params = new URLSearchParams(window.location.search);
    await act(async () => root.render(createElement(Harness, { session: account })));
    expect(runtime).toBe(first);
    navigation.params = new URLSearchParams();
    window.history.replaceState({}, "", "/docs/new");
    await act(async () => root.render(createElement(Harness, { session: account })));
    await waitForOpen();
    const next = runtime as unknown as DocumentPersistence;
    expect(next.draftId).not.toBe(first.draftId);
    navigation.params = new URLSearchParams(window.location.search);
    const other = { ...account, webId: "https://another.test/#me" };
    await act(async () => root.render(createElement(Harness, { session: other })));
    await waitForOpen();
    const switched = runtime as unknown as DocumentPersistence;
    expect(switched.session.webId).toBe(other.webId);
    expect(switched.local?.name).not.toBe(next.local?.name);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  "WebID",
  "pod",
])("hides the previous account's draft titles while the next %s loads", async (change) => {
  const account = await session();
  const draft = new DocumentPersistence(account, "private-draft");
  await draft.open();
  draft.online = false;
  draft.rename("Private title");
  await vi.waitFor(async () => expect(await draft.local?.get("pending")).toBe(1));
  await draft.destroy();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const renderList = (session: PodSession) =>
    root.render(createElement(TooltipProvider, null, createElement(DocumentList, { session })));
  let finish: ((databases: IDBDatabaseInfo[]) => void) | undefined;
  try {
    await act(async () => renderList(account));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain("Resume Private title");
    });
    vi.spyOn(indexedDB, "databases").mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    await act(async () =>
      renderList(
        change === "WebID"
          ? { ...account, webId: "https://another.test/#me" }
          : { ...account, storageUrl: `${DEMO_ROOT}other/` },
      ),
    );
    expect(host.textContent).not.toContain("Private title");
  } finally {
    await act(async () => finish?.([]));
    await act(async () => root.unmount());
  }
});

async function inFolder(fromDrive = true, repeatOpening = false) {
  vi.stubGlobal("Blob", NodeBlob);
  const account = await session();
  const folder = new URL("drive/Plans/", DEMO_ROOT).href;
  await account.fetch(folder, { method: "PUT" });
  const client = createSolidDriveClient(account);
  const shortcuts = async () => {
    const entries = (await client.list(folder)).filter(({ url }) => isShortcut(url));
    return Promise.all(entries.map(({ url }) => readShortcut(client, url)));
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const created: DocumentPersistence[] = [];
  function Harness() {
    const { runtime } = useDocument(account, undefined);
    if (runtime && !created.length) created.push(runtime);
    return null;
  }
  const draft = crypto.randomUUID();
  if (fromDrive) startInFolder(account, draft, folder);
  navigation.params = new URLSearchParams(
    fromDrive ? { draft } : { folder: encodeRef(folder), start: draft },
  );
  window.history.replaceState({}, "", `/docs/new?${navigation.params}`);
  const child = createElement(Harness);
  await act(async () =>
    root.render(repeatOpening ? createElement(StrictMode, null, child) : child),
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(created).toHaveLength(1);
  });
  const runtime = created[0] as DocumentPersistence;
  const leave = async () => {
    navigation.params = new URLSearchParams();
    window.history.replaceState({}, "", "/docs");
    await act(async () => root.unmount());
  };
  return { account, folder, runtime, shortcuts, leave };
}
it("keeps the folder through a repeated mount until the draft records it", async () => {
  const { account, runtime, folder, leave, shortcuts } = await inFolder(true, true);
  try {
    expect(await runtime.local?.get("startFolder")).toBe(encodeRef(folder));
    expect(takeStartFolder(account, runtime.draftId)).toBeUndefined();
    await act(async () => {
      runtime.rename("Assembly point");
      await runtime.flush();
    });
    expect(await shortcuts()).toEqual([runtime.stored?.url]);
    expect(navigation.router.replace).toHaveBeenCalledExactlyOnceWith(
      `/docs/d/${encodeRef(runtime.stored?.url as string)}`,
    );
  } finally {
    await leave();
    await runtime.destroy();
  }
});
it("keeps a new document in the chosen folder when the editor closes during the first save", async () => {
  const { runtime, leave, shortcuts } = await inFolder();
  expect(await shortcuts()).toEqual([]);
  await act(async () => runtime.rename("Walk in the hills"));
  expect(runtime.stored).toBeUndefined();
  await leave();
  await vi.waitFor(
    async () => {
      expect(runtime.stored?.url).toBeTruthy();
      expect(await shortcuts()).toEqual([runtime.stored?.url]);
    },
    { timeout: 5000 },
  );
  expect(navigation.router.replace).not.toHaveBeenCalled();
  await runtime.destroy();
});

it("uses the original folder after reopening an offline draft and places it only once", async () => {
  const { account, runtime, leave, shortcuts } = await inFolder();
  runtime.online = false;
  await act(async () => runtime.rename("Walk in the hills"));
  await leave();
  await runtime.destroy();
  const later = new DocumentPersistence(account, runtime.draftId);
  const tab = new DocumentPersistence(account, runtime.draftId);
  try {
    await later.open();
    await tab.open();
    await Promise.all([later.flush(), tab.flush()]);
    expect(later.stored?.url).toBeTruthy();
    expect(tab.stored?.url).toBe(later.stored?.url);
    expect(await shortcuts()).toEqual([later.stored?.url]);
  } finally {
    await later.destroy();
    await tab.destroy();
  }
});

it("finishes placing a document once after an interrupted folder write", async () => {
  const { account, runtime, leave, shortcuts, folder } = await inFolder();
  const http = account.fetch;
  let available = false;
  vi.spyOn(account, "fetch").mockImplementation(async (input, init) => {
    if (!available && init?.method === "PUT" && String(input).startsWith(folder))
      return new Response(null, { status: 503 });
    return http(input, init);
  });
  await act(async () => {
    runtime.rename("Map notes");
    await runtime.flush();
  });
  await leave();
  await runtime.destroy();
  expect(await shortcuts()).toEqual([]);
  expect((await settleCopies([account], { remove: true })).documents).toBe(1);
  available = true;
  const retry = () =>
    listLocalDrafts(account.webId, account.storageUrl, undefined, {
      session: account,
      store: runtime.store,
    });
  await Promise.all([retry(), retry()]);
  expect(await shortcuts()).toEqual([runtime.stored?.url]);
  expect((await settleCopies([account], { remove: false })).documents).toBe(0);
});

it("finishes an offline first save only in the chosen folder of this account", async () => {
  const { account, folder, runtime, leave, shortcuts } = await inFolder();
  runtime.online = false;
  await act(async () => runtime.stageTitle("Walking route"));
  await leave();
  await runtime.destroy();
  const fetch = vi.spyOn(account, "fetch");
  expect(
    await resumeFolderDocuments({ ...account, webId: "https://other.example/#me" }, folder),
  ).toBe(false);
  expect(
    await resumeFolderDocuments({ ...account, storageUrl: "https://other.example/" }, folder),
  ).toBe(false);
  expect(await resumeFolderDocuments({ ...account, active: () => false }, folder)).toBe(false);
  expect(await resumeFolderDocuments(account, `${folder}Old/`)).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  const resume = () => resumeFolderDocuments(account, folder);
  const done = await Promise.all([resume(), resume()]);
  expect(done).toContain(true);
  const placed = await shortcuts();
  expect(placed).toHaveLength(1);
  expect((await runtime.store.read(placed[0] as string))?.data.title).toBe("Walking route");
  expect(await listLocalDrafts(account.webId, account.storageUrl)).toHaveLength(0);
  // Taking a shortcut out of the folder is a decision, even if the original is kept.
  const client = createSolidDriveClient(account);
  const link = (await client.list(folder)).find(({ url }) => isShortcut(url));
  if (!link) throw Error("Expected a shortcut");
  await account.fetch(link.url, { method: "DELETE" });
  expect(await shortcuts()).toHaveLength(0);
  expect(await resume()).toBe(false);
  expect(await shortcuts()).toHaveLength(0);
});

it("leaves an untouched blank sheet alone on returning to its folder", async () => {
  const { account, folder, runtime, leave, shortcuts } = await inFolder();
  await leave();
  await runtime.destroy();
  expect(await resumeFolderDocuments(account, folder)).toBe(false);
  expect(await shortcuts()).toHaveLength(0);
});

it("keeps the title saved after leaving the editor with the folder choice", async () => {
  const { account, runtime, leave } = await inFolder();
  const sharing = await import("../src/apps/drive/lib/sharing/adapter");
  vi.spyOn(sharing, "loadSharing").mockRejectedValue(new Error("Offline"));
  try {
    await act(async () => {
      runtime.stageTitle("Travel");
      await runtime.flush();
    });
    await vi.waitFor(() => expect(currentPlacement(account)?.documents[0]?.name).toBe("Travel"));
    await act(async () => runtime.stageTitle("Travel notes"));
    await leave();
    await runtime.destroy();
    expect(runtime.stored?.data.title).toBe("Travel notes");
    expect(currentPlacement(account)?.documents[0]?.name).toBe("Travel notes");
  } finally {
    const offer = currentPlacement(account);
    if (offer) closePlacement(offer);
  }
});

async function waitingForFolder(outcome: "refused" | "lost" | "denied" = "refused") {
  const opened = await inFolder();
  const { account, folder, runtime, leave } = opened;
  const real = account.fetch;
  const unavailable = vi.spyOn(account, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === "PUT" && String(input).startsWith(folder)) {
      if (outcome === "lost") {
        await real(input, init);
        throw new TypeError("Connection closed");
      }
      return new Response(null, { status: outcome === "denied" ? 403 : 503 });
    }
    return real(input, init);
  });
  const error = vi.spyOn(toast, "error").mockImplementation(() => "toast");
  await act(async () => {
    runtime.stageTitle("Travel notes");
    await runtime.flush();
  });
  const action = error.mock.lastCall?.[1]?.action;
  if (!action || typeof action !== "object" || !("onClick" in action))
    throw Error("Expected retry");
  expect(action.label).toBe("Try again");
  await leave();
  await runtime.destroy();
  unavailable.mockRestore();
  const pending = async () => (await settleCopies([account], { remove: false })).documents;
  expect(await pending()).toBe(outcome === "denied" ? 0 : 1);
  return { ...opened, error, pending, retry: () => action.onClick({} as never) };
}

it("rechecks the draft on an explicit retry after permission returns", async () => {
  const { account, folder, runtime, shortcuts, pending, retry } = await waitingForFolder("denied");
  expect(await resumeFolderDocuments(account, folder)).toBe(false);
  expect(await shortcuts()).toEqual([]);
  const read = vi.spyOn(runtime.store, "read");
  const held = vi.spyOn(navigator.locks, "request");
  await retry();
  expect(held.mock.calls[0]?.[0]).toBe(draftLock(account.webId, runtime.draftId));
  expect(read).toHaveBeenCalledWith(runtime.stored?.url);
  expect(await shortcuts()).toEqual([runtime.stored?.url]);
  expect(await pending()).toBe(0);
  // Unlike a temporary failure there is no automatic request to consume here.
  // Even two activations of the original action should file it just once.
  await retry();
  expect(read).toHaveBeenCalledOnce();
});

it("offers sharing once when a retry confirms a shortcut after a lost reply", async () => {
  const { account, runtime, shortcuts, retry, pending } = await waitingForFolder("lost");
  const sharing = await import("../src/apps/drive/lib/sharing/adapter");
  const check = vi.spyOn(sharing, "loadSharing").mockRejectedValue(new Error("Offline"));
  try {
    await Promise.all([retry(), retry()]);
    expect(await shortcuts()).toEqual([runtime.stored?.url]);
    expect(await pending()).toBe(0);
    await vi.waitFor(() =>
      expect(currentPlacement(account)?.documents[0]?.url).toBe(runtime.stored?.url),
    );
    expect(check).toHaveBeenCalledOnce();
  } finally {
    const offer = currentPlacement(account);
    if (offer) closePlacement(offer);
  }
});

it.each([
  "refused",
  "lost",
] as const)("finishes the folder choice on Try again and respects a later removal (%s reply)", async (outcome) => {
  const { account, folder, runtime, shortcuts, pending, retry } = await waitingForFolder(outcome);
  expect(await shortcuts()).toEqual(outcome === "lost" ? [runtime.stored?.url] : []);
  const sent = vi.spyOn(account, "fetch");
  await Promise.all([retry(), retry()]);
  await vi.waitFor(async () => expect(await shortcuts()).toEqual([runtime.stored?.url]));
  expect(await pending()).toBe(0);
  expect(
    sent.mock.calls.filter(
      ([url, init]) => init?.method === "PUT" && String(url).startsWith(folder),
    ),
  ).toHaveLength(outcome === "lost" ? 0 : 1);
  const client = createSolidDriveClient(account);
  const link = (await client.list(folder)).find(({ url }) => isShortcut(url));
  if (!link) throw Error("Expected a shortcut");
  await account.fetch(link.url, { method: "DELETE" });
  await retry();
  expect(await resumeFolderDocuments(account, folder)).toBe(false);
  expect(await shortcuts()).toEqual([]);
});

it("checks the account again after waiting for the draft lock on Try again", async () => {
  const { account, runtime, shortcuts, pending, retry, error } = await waitingForFolder();
  let active = true;
  let resumed = false;
  Object.assign(account, {
    active: () => active,
    canFinishSave: () => active || resumed,
    resume: () => resumed,
  });
  const sent = vi.spyOn(account, "fetch");
  const lock = draftLock(account.webId, runtime.draftId);
  const held = vi.spyOn(navigator.locks, "request");
  let attempt: unknown;
  await withDraftLock(lock, async () => {
    held.mockClear();
    attempt = retry();
    expect(held.mock.calls[0]?.[0]).toBe(lock);
    active = false;
  });
  await attempt;
  await retry();
  expect(error.mock.lastCall?.[0]).toContain("Sign in to the same account");
  expect(sent).not.toHaveBeenCalled();
  expect(await pending()).toBe(1);
  resumed = true;
  await retry();
  expect(await pending()).toBe(0);
  expect(await shortcuts()).toEqual([runtime.stored?.url]);
});

it("keeps the retry with its original document when a draft address is reused", async () => {
  const { account, runtime, shortcuts, pending, retry } = await waitingForFolder();
  const stored = runtime.stored;
  if (!stored) throw new Error("Missing saved document");
  const replacement = {
    ...stored,
    data: { ...stored.data, instanceId: crypto.randomUUID() },
  };
  const name = await draftMirrorName(account.webId, runtime.draftId, account.storageUrl, false);
  const doc = new Doc();
  const mirror = new IndexeddbPersistence(name, doc);
  try {
    await mirror.whenSynced;
    await mirror.set("creating", JSON.stringify(replacement));
  } finally {
    await mirror.destroy();
    doc.destroy();
  }
  const read = vi.spyOn(runtime.store, "read").mockResolvedValueOnce(replacement);
  await retry();
  expect(read).not.toHaveBeenCalled();
  expect(await pending()).toBe(1);
  expect(await shortcuts()).toEqual([]);
});

it("confirms the document identity before retrying a folder entry", async () => {
  const { runtime, shortcuts, pending, retry } = await waitingForFolder();
  const stored = runtime.stored;
  if (!stored) throw new Error("Missing saved document");
  const read = vi.spyOn(runtime.store, "read").mockResolvedValueOnce({
    ...stored,
    data: { ...stored.data, instanceId: crypto.randomUUID() },
  });
  await retry();
  expect(read).toHaveBeenCalledWith(stored.url);
  expect(await pending()).toBe(1);
  expect(await shortcuts()).toEqual([]);
});

it("retries a saved document's outstanding folder entry on returning to Drive", async () => {
  const { account, folder, runtime, leave, shortcuts } = await inFolder();
  const real = account.fetch;
  const unavailable = vi.spyOn(account, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === "PUT" && String(input).startsWith(folder))
      return new Response(null, { status: 503 });
    return real(input, init);
  });
  await act(async () => {
    runtime.stageTitle("City map");
    await runtime.flush();
  });
  await leave();
  await runtime.destroy();
  expect(await shortcuts()).toHaveLength(0);
  unavailable.mockRestore();
  expect(await resumeFolderDocuments(account, folder)).toBe(true);
  expect(await shortcuts()).toEqual([runtime.stored?.url]);
  expect(await resumeFolderDocuments(account, folder)).toBe(false);
});

it("recovers a line kept before the draft marker committed", async () => {
  const { account, folder, runtime, leave, shortcuts } = await inFolder();
  runtime.online = false;
  // The IndexedDB provider sees the transaction before the editor reports the change.
  const line = new XmlElement("paragraph");
  const words = new XmlText();
  words.insert(0, "Concert times");
  line.insert(0, [words]);
  runtime.doc.getXmlFragment("prosemirror").insert(0, [line]);
  expect(await runtime.local?.get("pending")).toBeFalsy();
  await leave();
  await runtime.destroy();
  expect(await listLocalDrafts(account.webId, account.storageUrl)).toContainEqual(
    expect.objectContaining({ id: runtime.draftId }),
  );
  expect(await resumeFolderDocuments(account, folder)).toBe(true);
  const placed = await shortcuts();
  expect(placed).toHaveLength(1);
  expect((await runtime.store.read(placed[0] as string))?.data.body).toContain("Concert times");
});

it("uses the folder chosen in Drive and leaves a destination from a pasted address unfiled", async () => {
  const { runtime, shortcuts, leave } = await inFolder(false);
  try {
    await act(async () => runtime.rename("First paragraph"));
    await act(async () => {
      await runtime.flush();
    });
    expect(runtime.stored?.url).toBeTruthy();
    expect(await shortcuts()).toEqual([]);
    expect(await runtime.local?.get("startFolder")).toBeUndefined();
  } finally {
    await leave();
  }
});

it("binds a short-lived folder choice to one account, storage and draft, including a new tab", async () => {
  const account = await session();
  const folder = new URL("drive/Plans/", DEMO_ROOT).href;
  const id = crypto.randomUUID();
  startInFolder(account, id, folder);
  expect(takeStartFolder({ ...account, storageUrl: DEMO_ROOT + "elsewhere/" }, id)).toBeUndefined();
  expect(takeStartFolder({ ...account, webId: "https://example.org/#me" }, id)).toBeUndefined();
  expect(takeStartFolder(account, "other")).toBeUndefined();
  expect(takeStartFolder({ ...account }, id)).toBe(encodeRef(folder));
  expect(takeStartFolder(account, id)).toBeUndefined();
  startInFolder(account, id, folder);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60_000);
  expect(takeStartFolder(account, id)).toBeUndefined();
});
it("takes the folder into the same tab when browser storage fills up", async () => {
  const account = await session();
  const folder = new URL("drive/Travel/", DEMO_ROOT).href;
  const id = crypto.randomUUID();
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (this === localStorage) throw new DOMException("Full", "QuotaExceededError");
    write.call(this, key, value);
  });
  // A new tab can't read this tab's own storage, so its opener has to be told.
  expect(startInFolder(account, id, folder, false)).toBe(false);
  expect(takeStartFolder(account, id)).toBeUndefined();
  expect(startInFolder(account, id, folder)).toBe(true);
  // Drive and Docs each open their own session object.
  expect(takeStartFolder({ ...account }, id)).toBe(encodeRef(folder));
  expect(takeStartFolder(account, id)).toBeUndefined();
});
