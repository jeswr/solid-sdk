// AUTHORED-BY Claude Opus 5.6
/** Every way of asking for a change follows the same rules, on a real demo pod. */
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { exclusiveLocks } from "./drive-locks";
import { act, deferred, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const mocks = vi.hoisted(() => ({ params: new URLSearchParams() }));
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/drive/my",
  useSearchParams: () => mocks.params,
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

import { toast } from "@jeswr/suite-ui";
import { DriveDialogs } from "../src/apps/drive/components/dialogs";
import { DocumentsView } from "../src/apps/drive/components/documents-view";
import { type BrowserItem, FileBrowser } from "../src/apps/drive/components/file-browser";
import { type MenuEntry, useItemMenu } from "../src/apps/drive/components/item-menu";
import { RecentTiles } from "../src/apps/drive/components/recent-tiles";
import { DriveSidebar } from "../src/apps/drive/components/sidebar";
import { RecentView, SearchView } from "../src/apps/drive/components/views";
import { DriveProvider, useDrive } from "../src/apps/drive/state/drive-context";
import { DriveSurvey } from "../src/apps/drive/state/survey";
import { DriveUiProvider, useDriveActions, useDriveUi } from "../src/apps/drive/state/ui";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

const { IDBFactory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const at = (path: string) => `${DEMO_ROOT}${path}`;
const note = (name: string) => ({
  path: `notes/${name}.ttl`,
  contentType: "text/turtle",
  body: `<#it> <http://purl.org/dc/terms/title> "Title of ${name}" .`,
});
const text = (path: string) => ({ path, contentType: "text/plain", body: path });

let drive: ReturnType<typeof useDrive>;
let ui: ReturnType<typeof useDriveUi>;
let actions: ReturnType<typeof useDriveActions>;
let requests: string[];
/** Answers instead of the pod when it returns something. */
let intercept: (url: string, method: string) => Promise<Response> | undefined;

function Probe() {
  drive = useDrive();
  ui = useDriveUi();
  actions = useDriveActions();
  return null;
}
let menu: MenuEntry[];
function Menu({ item }: { item: BrowserItem }) {
  menu = useItemMenu(useDriveActions(), [item], [item]);
  return null;
}
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("BroadcastChannel", undefined);
  Object.defineProperty(navigator, "locks", { configurable: true, value: exclusiveLocks(5_000) });
  requests = [];
  intercept = () => undefined;
  mocks.params = new URLSearchParams();
});
afterEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
async function setup(...children: Parameters<typeof h>[2][]) {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      text("drive/a.txt"),
      text("drive/Work/b.txt"),
      text("holiday/plan.txt"),
      text("settings/x.txt"),
      note("one"),
      { path: "profile/card", contentType: "text/turtle", body: "<#me> a <#Person> ." },
    ],
  });
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: DEMO_NAME,
    storageUrl: DEMO_ROOT,
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? "GET";
      requests.push(`${method} ${url}`);
      return (await intercept(url, method)) ?? pod.fetch(input, init);
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const view = await mount(
    h(DriveProvider, {
      session,
      provision: false,
      children: h(DriveUiProvider, null, h(Probe), h(DriveDialogs), ...(children as [])),
    }),
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(drive.driveRoot).toBe(at("drive/"));
  });
  return { pod, view };
}
const item = (path: string): BrowserItem => ({
  url: at(path),
  name: path.split("/").filter(Boolean).at(-1) ?? "All files",
  kind: path.endsWith("/") || path === "" ? "folder" : "file",
});
const writes = () => requests.filter((line) => /^(?:PUT|POST|DELETE|PATCH) /.test(line));
const listing = (items: BrowserItem[]) =>
  h(FileBrowser, {
    title: "All files",
    items,
    folder: DEMO_ROOT,
    columns: ["modified"],
    empty: { title: "Empty", icon: null },
  });

it.each([
  ["another app's document", "notes/one.ttl", "Change it in Notes, which looks after it"],
  ["another app's folder", "notes/", "Change it in Notes, which looks after it"],
  [
    "the suite's settings",
    "settings/",
    "Your apps keep their settings here, so it can't be changed",
  ],
  ["Drive's own folder", "drive/", "My Drive stays where it is"],
])("neither keys, the menu nor the actions change %s, and the person hears why", async (_, path, reason) => {
  const target = item(path);
  const { view, pod } = await setup(listing([target]), h(Menu, { item: target }));
  const row = view.host.querySelector(`[data-url="${target.url}"]`) as HTMLElement;
  requests.length = 0;
  await act(async () => row.focus());
  await key(row, " ");
  // Delete used to skip the check that F2 and M made.
  for (const press of ["Delete", "Backspace", "F2", "m"]) await key(row, press);
  expect(ui.dialog).toBeUndefined();
  vi.mocked(toast.error).mockClear();
  await act(async () => {
    await actions.trash([target]);
    await actions.move([target], at("holiday/"));
    await actions.rename(target, "New");
    await actions.makeCopy(target);
    await actions.removeSourcesForever([target]);
  });
  expect(writes()).toEqual([]);
  expect(pod.has(at("notes/one.ttl"))).toBe(true);
  // Each says the same plain reason, before anything is asked of the storage.
  expect(vi.mocked(toast.error).mock.calls).toEqual(Array(5).fill([reason]));
  const ids = menu.flatMap((entry) => (entry === "separator" ? [] : [entry.id]));
  for (const id of ["rename", "move", "copy", "trash"]) expect(ids).not.toContain(id);
});

it("nothing is moved, pasted or made inside another app's folder", async () => {
  await setup();
  requests.length = 0;
  await act(async () => {
    await actions.move([item("drive/a.txt")], at("notes/"));
    await actions.pasteCopies([item("drive/a.txt")], at("notes/"));
    await actions.newFolder(at("notes/"), "Mine");
  });
  expect(writes()).toEqual([]);
  expect(toast.error).toHaveBeenCalledTimes(3);
});

it.each([
  ["settings/", "Your apps keep their settings here, so it can't be shared"],
  ["notes/", "Share it from Notes"],
  ["", "Your apps keep their settings here, so it can't be shared"],
])("%s is not shared from the menu, the . key or the dialog itself", async (path, reason) => {
  const target = item(path);
  const { view } = await setup(listing([target]), h(Menu, { item: target }));
  expect(menu.find((entry) => entry !== "separator" && entry.id === "share")).toMatchObject({
    disabled: true,
    hint: reason,
  });
  const row = view.host.querySelector(`[data-url="${target.url}"]`) as HTMLElement;
  await key(row, ".");
  expect(ui.dialog).toBeUndefined();
  expect(toast).toHaveBeenLastCalledWith(reason);
  await act(async () => ui.openDialog({ kind: "share", item: target }));
  expect(ui.dialog).toBeUndefined();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("a file or folder of the person's own is deleted, with Undo", async () => {
  const { pod } = await setup();
  await act(async () => actions.trash([await drive.client.stat(at("holiday/"))]));
  expect(toast.error).not.toHaveBeenCalled();
  expect(pod.has(at("holiday/plan.txt"))).toBe(false);
  const call = vi.mocked(toast).mock.calls.find(([message]) => message === "Deleted 'holiday'");
  const undo = call?.[1]?.action as { label: string; onClick: () => void };
  expect(undo.label).toBe("Undo");
  await act(async () => undo.onClick());
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Restored holiday"));
  expect(pod.has(at("holiday/plan.txt"))).toBe(true);
});

it("a copy that others can open says so, and a private one does not", async () => {
  const adapter = await import("../src/apps/drive/lib/sharing/adapter");
  const { pod } = await setup();
  const shared = (url: string) => {
    const people = url.includes("a.txt")
      ? [{ webId: "https://bob.example/#me", role: "viewer" }]
      : [];
    return { state: { link: "none", people, groups: [] }, contentsDiffer: false };
  };
  const load = vi
    .spyOn(adapter, "loadSharing")
    .mockImplementation(async (_session, url) => shared(url) as never);
  await act(async () => {
    await actions.pasteCopies([await drive.client.stat(at("holiday/plan.txt"))], at("drive/Work/"));
  });
  expect(pod.has(at("drive/Work/plan.txt"))).toBe(true);
  expect(toast).not.toHaveBeenCalled();
  await act(async () => {
    await actions.pasteCopies([await drive.client.stat(at("drive/a.txt"))], at("drive/Work/"));
  });
  expect(pod.has(at("drive/Work/a.txt"))).toBe(true);
  expect(toast).toHaveBeenCalledWith(
    "a.txt is shared",
    expect.objectContaining({ action: expect.objectContaining({ label: "Change access" }) }),
  );
  load.mockRestore();
});

const failing = () => Promise.resolve(new Response("no", { status: 500 }));
const DOCUMENTS = ["docs/", "pod-docs/", "sheets/", "slides/", "notes/"].map(at);

it("Documents says when it could not read, not that there are none", async () => {
  intercept = (url) => (DOCUMENTS.includes(url) ? failing() : undefined);
  const { view } = await setup(h(DocumentsView));
  const settle = (words: string) =>
    vi.waitFor(async () => {
      await act(async () => {});
      expect(view.host.textContent).toContain(words);
    });
  await settle("Retry");
  expect(view.host.textContent).not.toContain("No documents yet");
  intercept = () => undefined;
  const retry = [...view.host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Retry"),
  );
  await act(async () => retry?.click());
  await settle("Title of one");
  // A refresh that fails keeps what was showing, and says so. pod-docs/ is watched like the rest.
  intercept = (url) => (DOCUMENTS.includes(url) ? failing() : undefined);
  await act(async () => drive.invalidate(at("pod-docs/new.ttl")));
  await settle("Some items couldn't be read.");
  expect(view.host.textContent).toContain("Title of one");
});

it.each([
  ["Recent", RecentView, ""],
  ["search", SearchView, "t"],
])("%s shows Drive's own files while another app's folder is still answering", async (_, View, q) => {
  mocks.params = new URLSearchParams(q ? { q } : {});
  const slow = deferred<Response>();
  let waiting = true;
  intercept = (url) => (waiting && url === at("notes/") ? slow.promise : undefined);
  const { view, pod } = await setup(h(View));
  const names = () => [...view.host.querySelectorAll(".drv-name")].map((name) => name.textContent);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(names()).toContain("a.txt");
  });
  expect(names()).not.toContain("Title of one");
  waiting = false;
  await act(async () => slow.resolve(await pod.fetch(at("notes/"))));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(names()).toContain("Title of one");
  });
});

it("search waits for the documents before it says that nothing was found", async () => {
  mocks.params = new URLSearchParams({ q: "Title of" });
  const slow = deferred<Response>();
  intercept = (url, method) =>
    method === "GET" && url === at("notes/one.ttl") ? slow.promise : undefined;
  const { view, pod } = await setup(h(SearchView));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(view.host.textContent).not.toContain("No results");
  await act(async () => slow.resolve(await pod.fetch(at("notes/one.ttl"))));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toContain("Title of one");
  });
});

it("the recent tiles go when Drive could not be read, and wait while it is", async () => {
  const tiles = (failed: boolean) =>
    h(DriveSurvey, { value: { survey: undefined, failed }, children: h(RecentTiles) });
  const waiting = await setup(tiles(false));
  expect(waiting.view.host.querySelector('[aria-busy="true"]')).not.toBeNull();
  await waiting.view.unmount();
  const failed = await setup(tiles(true));
  expect(failed.view.host.querySelector(".drv-quick")).toBeNull();
});

it("the sidebar says when it did not count everything, and has no demo notes", async () => {
  const { view } = await setup(h(DriveSidebar, { usage: 2_000_000, usagePartial: true }));
  expect(view.host.querySelector(".drv-usage")?.textContent).toContain(
    "More than 2 MB in My Drive",
  );
  expect(view.host.textContent).not.toMatch(/demo/i);
});
