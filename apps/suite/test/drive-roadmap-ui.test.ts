// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
/**
 * Drive roadmap items: Recent day groups (DRV-09), the Custom Modified filter and Shared
 * column (DRV-04), keyboard and clipboard (DRV-05/06), bulk ZIP download (DRV-14b) and
 * folder colours (DRV-15).
 */

import { strFromU8, unzipSync } from "fflate";
import { Fragment } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveClient, DriveItem } from "../src/apps/drive/lib/client/client";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  client: { list: vi.fn(), stat: vi.fn(), copy: vi.fn(), read: vi.fn(), write: vi.fn() },
  loadSharing: vi.fn(),
  saveBlob: vi.fn(async (_blob: Blob, _name: string, _type?: string) => true),
  router: { push: vi.fn(), replace: vi.fn() },
  toast: Object.assign(vi.fn(), {
    loading: vi.fn(),
    dismiss: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  }),
  params: new URLSearchParams(),
  pathname: "/drive/my",
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => mocks.pathname,
  useSearchParams: () => mocks.params,
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/lib/native/save-file", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  saveBlob: mocks.saveBlob,
}));
vi.mock("../src/apps/drive/state/drive-context", () => ({ useDrive: () => drive }));
vi.mock("../src/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  loadSharing: mocks.loadSharing,
}));

import { formatDay } from "@/lib/dates";
import { DownloadDock } from "../src/apps/drive/components/download-dock";
import { type BrowserItem, FileBrowser } from "../src/apps/drive/components/file-browser";
import { ItemIcon } from "../src/apps/drive/components/item-icon";
import {
  type MenuEntry,
  type SubmenuEntry,
  useItemMenu,
} from "../src/apps/drive/components/item-menu";
import { UploadDock } from "../src/apps/drive/components/upload-dock";
import { RecentView } from "../src/apps/drive/components/views";
import { groupRecentByDay } from "../src/apps/drive/lib/activity";
import * as operations from "../src/apps/drive/lib/operations/operations";
import { LARGE_UPLOAD_BYTES, largeUploadWarning } from "../src/apps/drive/lib/upload";
import { clearCopiedDriveItems, copiedDriveItems } from "../src/apps/drive/state/clipboard";
import {
  type DrivePreferences,
  drivePreferencesSchema,
  pruneDeleted,
  withFolderColour,
} from "../src/apps/drive/state/prefs";
import { DriveUiProvider, useDriveActions, useDriveUi } from "../src/apps/drive/state/ui";
import { type UploadQueue, useUploadQueue } from "../src/apps/drive/state/uploads";
import { clearZipDownloads } from "../src/apps/drive/state/zip-downloads";

const ROOT = "https://pod.example/drive/";
const ME = "https://pod.example/profile#me";
const file = (name: string, extra: Partial<BrowserItem> = {}): BrowserItem => ({
  url: `${ROOT}${encodeURIComponent(name)}`,
  name,
  kind: "file",
  contentType: "text/plain",
  ...extra,
});
const folder = (name: string, extra: Partial<BrowserItem> = {}): BrowserItem => ({
  url: `${ROOT}${encodeURIComponent(name)}/`,
  name,
  kind: "folder",
  ...extra,
});
const items = ["A", "B", "C"].map((name) => file(`${name}.txt`));
const basePrefs = () => ({
  starred: [] as string[],
  openedShared: [],
  view: "list",
  sort: { key: "name", dir: "asc" },
  colours: {} as Record<string, string>,
});
const drive = {
  client: mocks.client as unknown as DriveClient,
  driveRoot: ROOT,
  prefs: basePrefs(),
  updatePrefs: vi.fn(),
  uploads: {
    tasks: [] as { id: string; name: string; status: string; warning?: string }[],
    enqueue: vi.fn(),
    resolve: vi.fn(),
    retry: vi.fn(),
    clear: vi.fn(),
  },
  session: {
    webId: ME,
    storageUrl: "https://pod.example/",
    fetch: vi.fn<typeof globalThis.fetch>(),
    publicFetch: vi.fn<typeof globalThis.fetch>(),
  },
  invalidate: vi.fn(),
  changes: {
    subscribe: vi.fn((_folder: string, _listener: () => void) => () => {}),
    subscribeSubtree: vi.fn((_folder: string, _listener: () => void) => () => {}),
  },
};
let ui: ReturnType<typeof useDriveUi>;
let actions: ReturnType<typeof useDriveActions>;
function Probe() {
  ui = useDriveUi();
  actions = useDriveActions();
  return null;
}
function tree(
  visible: readonly BrowserItem[],
  props: Partial<Parameters<typeof FileBrowser>[0]> = {},
) {
  return h(
    DriveUiProvider,
    null,
    h(
      Fragment,
      null,
      h(Probe),
      h(FileBrowser, {
        title: "My Drive",
        items: visible,
        folder: ROOT,
        columns: [],
        empty: { title: "Empty", icon: null },
        ...props,
      }),
    ),
  );
}
function row(host: Element, item: DriveItem = items[0] as DriveItem) {
  const found = [...host.querySelectorAll<HTMLElement>("[data-url]")].find(
    (element) => element.dataset.url === item.url,
  );
  if (!found) throw new Error("Missing row");
  return found;
}
const order = (host: Element) =>
  [...host.querySelectorAll<HTMLElement>("[data-url]")].map((element) =>
    decodeURIComponent((element.dataset.url as string).slice(ROOT.length)),
  );
async function press(element: Element, init: KeyboardEventInit) {
  await act(async () => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}
async function paste(target: EventTarget, files: File[] = []) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files } });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}
function sharing(state: { link?: string; people?: string[]; groups?: string[] } = {}) {
  return {
    contentsDiffer: false,
    state: {
      link: state.link ?? "none",
      groups: state.groups ?? [],
      people: (state.people ?? [ME]).map((webId) => ({ webId, role: "viewer" })),
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  // The DOM harness owns the other stubbed globals; remove only the one a test added.
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
  for (const mock of Object.values(mocks.client)) mock.mockReset();
  mocks.loadSharing.mockReset();
  mocks.params = new URLSearchParams();
  drive.prefs = basePrefs();
  drive.uploads.tasks = [];
  drive.client = mocks.client as unknown as DriveClient;
  // A fresh transport gets a fresh Shared-column cache, as a new sign-in does.
  drive.session = { ...drive.session, fetch: vi.fn<typeof globalThis.fetch>() };
  clearCopiedDriveItems(drive.client);
  clearZipDownloads(drive.client);
});

describe("Recent day groups (DRV-09)", () => {
  const Now = new Date("2026-12-02T10:00:00Z");
  const recent = [
    file("today.txt", { modified: new Date("2026-12-02T09:00:00Z") }),
    file("yesterday.txt", { modified: new Date("2026-12-01T09:00:00Z") }),
    file("monday.txt", { modified: new Date("2026-11-30T09:00:00Z") }),
    file("old.txt", { modified: new Date("2026-10-01T09:00:00Z") }),
  ];
  const groupBy = (rows: readonly BrowserItem[]) => groupRecentByDay(rows, Now, "UTC");
  const props = { fixedOrder: true, groupBy, columns: ["modified", "size"] as const };

  it("heads each run of rows in the list and keeps one grid for assistive technology", async () => {
    const view = await mount(tree(recent, { ...props, title: "Recent" }));
    const table = view.host.querySelector("table");
    expect(table?.getAttribute("role")).toBe("grid");
    const groups = [...view.host.querySelectorAll("tbody")];
    expect(
      groups.map((group) => [
        group.querySelector("th[scope=rowgroup]")?.textContent,
        [...group.querySelectorAll("[data-url]")].length,
      ]),
    ).toEqual([
      ["Today", 1],
      ["Yesterday", 1],
      ["Earlier this week", 1],
      ["Earlier", 1],
    ]);
    // The header spans every column: Name, Modified, Size and the actions cell.
    expect(view.host.querySelector("th[scope=rowgroup]")?.getAttribute("colspan")).toBe("4");
    // Header rows are not items: only real rows take focus or selection.
    expect(view.host.querySelectorAll("tr[data-url]")).toHaveLength(4);
    expect(view.host.querySelector(".drv-group-row")?.hasAttribute("data-url")).toBe(false);
  });

  it("moves through the sections with the arrow keys, skipping the headers", async () => {
    const view = await mount(tree(recent, props));
    expect(order(view.host)).toEqual(["today.txt", "yesterday.txt", "monday.txt", "old.txt"]);
    const first = row(view.host, recent[0]);
    expect(first.tabIndex).toBe(0);
    await act(async () => first.focus());
    await key(first, "ArrowDown");
    expect(document.activeElement).toBe(row(view.host, recent[1]));
    await key(row(view.host, recent[1]), "End");
    expect(document.activeElement).toBe(row(view.host, recent[3]));
    expect(row(view.host, recent[3]).getAttribute("aria-selected")).toBe("true");
    await key(row(view.host, recent[3]), "ArrowUp", true);
    expect(
      [...view.host.querySelectorAll('[aria-selected="true"]')].map(
        (element) => (element as HTMLElement).dataset.url,
      ),
    ).toEqual([recent[2]?.url, recent[3]?.url]);
  });

  it("shows the same sections as headed lists in grid view", async () => {
    drive.prefs.view = "grid";
    const view = await mount(tree(recent, { ...props, title: "Recent" }));
    const sections = [...view.host.querySelectorAll("section.drv-group")];
    expect(sections.map((section) => section.querySelector("h2")?.textContent)).toEqual([
      "Today",
      "Yesterday",
      "Earlier this week",
      "Earlier",
    ]);
    expect(sections[0]?.querySelector("ul")?.getAttribute("aria-label")).toBe("Recent: Today");
    expect(order(view.host)).toEqual(["today.txt", "yesterday.txt", "monday.txt", "old.txt"]);
  });

  it("an ungrouped listing keeps a single body with no header row", async () => {
    const view = await mount(tree(items));
    expect(view.host.querySelectorAll("tbody")).toHaveLength(1);
    expect(view.host.querySelector("th[scope=rowgroup]")).toBeNull();
  });

  it("Recent groups what the scan returns", async () => {
    mocks.client.list.mockResolvedValue([file("fresh.txt", { modified: new Date() })]);
    const view = await mount(h(DriveUiProvider, null, h(RecentView)));
    await act(async () => {});
    expect(view.host.querySelector("th[scope=rowgroup]")?.textContent).toBe("Today");
    expect(order(view.host)).toEqual(["fresh.txt"]);
  });
});

describe("Custom Modified filter (DRV-04)", () => {
  const dated = [
    file("october.txt", { modified: new Date(2026, 9, 20) }),
    file("november.txt", { modified: new Date(2026, 10, 3) }),
    file("december.txt", { modified: new Date(2026, 11, 1) }),
  ];
  function type(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    return act(async () => {
      setter?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  const input = (host: Element, label: string) => {
    const found = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };

  it("filters by the range in the URL and names it on the chip", async () => {
    mocks.params = new URLSearchParams("modified=custom&from=2026-11-01&to=2026-11-30");
    const view = await mount(tree(dated));
    expect(order(view.host)).toEqual(["november.txt"]);
    expect(view.host.querySelector('.drv-chip[data-active="true"]')?.textContent).toBe(
      `${formatDay("2026-11-01")} – ${formatDay("2026-11-30")}`,
    );
    expect(input(view.host, "Modified from").value).toBe("2026-11-01");
    expect(input(view.host, "Modified to").min).toBe("2026-11-01");
    expect(input(view.host, "Modified from").max).toBe("2026-11-30");
  });

  it("changes a folder's filters in place, keeping the other choices and Back", async () => {
    const original = window.location.href;
    mocks.pathname = "/drive/f/YnVkZ2V0";
    mocks.params = new URLSearchParams("type=documents&modified=custom&from=2026-11-01");
    window.history.replaceState(null, "", `${mocks.pathname}?${mocks.params}`);
    try {
      const view = await mount(tree(dated));
      const before = window.history.length;
      await type(input(view.host, "Modified to"), "2026-11-30");
      expect(window.location.search).toBe(
        "?type=documents&modified=custom&from=2026-11-01&to=2026-11-30",
      );
      expect(window.location.pathname).toBe(mocks.pathname);
      // Back undoes the choice, as it does in My files.
      expect(window.history.length).toBe(before + 1);
      expect(mocks.router.replace).not.toHaveBeenCalled();
      expect(mocks.router.push).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", original);
      mocks.pathname = "/drive/my";
    }
  });

  it("writes each bound to the URL and keeps the other filters", async () => {
    mocks.params = new URLSearchParams("type=documents&modified=custom&from=2026-11-01");
    const view = await mount(tree(dated));
    await type(input(view.host, "Modified to"), "2026-11-30");
    expect(mocks.router.replace).toHaveBeenLastCalledWith(
      "/drive/my?type=documents&modified=custom&from=2026-11-01&to=2026-11-30",
      { scroll: false },
    );
    await type(input(view.host, "Modified from"), "");
    expect(mocks.router.replace).toHaveBeenLastCalledWith(
      "/drive/my?type=documents&modified=custom",
      { scroll: false },
    );
  });

  it("changes the current folder's dates without fetching the page again", async () => {
    const initial = window.location.href;
    try {
      mocks.params = new URLSearchParams("type=documents&modified=custom");
      window.history.replaceState(null, "", `/drive/my?${mocks.params}`);
      const view = await mount(tree(dated));
      const entries = window.history.length;
      await type(input(view.host, "Modified from"), "2026-11-01");
      expect(window.location.search).toBe("?type=documents&modified=custom&from=2026-11-01");
      expect(window.history.length).toBe(entries + 1);
      expect(mocks.router.replace).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", initial);
    }
  });

  it("ignores unreadable bounds, and hides the date fields for other ranges", async () => {
    mocks.params = new URLSearchParams("modified=custom&from=2026-02-31&to=soon");
    const view = await mount(tree(dated));
    expect(order(view.host)).toHaveLength(3);
    expect(view.host.querySelector('.drv-chip[data-active="true"]')?.textContent).toBe("Custom");
    expect(input(view.host, "Modified from").value).toBe("");
    await view.unmount();
    // Bounds left in the URL by an earlier Custom filter do not narrow another range.
    mocks.params = new URLSearchParams("modified=year&from=2026-11-01");
    const year = await mount(tree(dated));
    expect(order(year.host)).toHaveLength(3);
    expect(year.host.querySelector('input[type="date"]')).toBeNull();
  });

  it("Clear filters removes the range from the URL", async () => {
    mocks.params = new URLSearchParams("modified=custom&from=2026-11-01&to=2026-11-30");
    const view = await mount(tree(dated));
    const clear = [...view.host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Clear filters"),
    );
    await click(clear as Element);
    expect(mocks.router.replace).toHaveBeenLastCalledWith("/drive/my", { scroll: false });
  });
});

describe("Shared column (DRV-04)", () => {
  const cells = (host: Element) =>
    [...host.querySelectorAll("td.drv-col-shared")].map((cell) => cell.textContent);

  it("reads each row's sharing with bounded concurrency and shows the summary", async () => {
    const rows = Array.from({ length: 11 }, (_, n) => file(`f${n}.txt`));
    const waiting: (() => void)[] = [];
    let running = 0;
    let peak = 0;
    mocks.loadSharing.mockImplementation(async (_session: unknown, url: string) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => waiting.push(resolve));
      running -= 1;
      if (url.endsWith("f0.txt")) return sharing({ link: "viewer" });
      if (url.endsWith("f1.txt")) return sharing({ people: [ME, "https://bob.example/#me"] });
      if (url.endsWith("f2.txt")) throw new Error("forbidden");
      return sharing();
    });
    const view = await mount(tree(rows, { columns: ["shared"] }));
    expect(view.host.querySelector("thead")?.textContent).toContain("Shared");
    expect(mocks.loadSharing).toHaveBeenCalledTimes(8);
    expect(view.host.querySelector("td.drv-col-shared")?.getAttribute("aria-busy")).toBe("true");
    while (waiting.length > 0 || running > 0)
      await act(async () => {
        waiting.shift()?.();
      });
    expect(peak).toBe(8);
    expect(mocks.loadSharing).toHaveBeenCalledTimes(11);
    expect(cells(view.host)).toEqual(["Link", "1 person", "Unknown", ...Array(8).fill("—")]);
    expect(view.host.querySelector("td.drv-col-shared")?.getAttribute("aria-busy")).toBe("false");
    // Shown again within a minute: answered from the cache, with no new request.
    await view.unmount();
    const again = await mount(tree(rows, { columns: ["shared"] }));
    expect(cells(again.host)).toEqual(["Link", "1 person", "Unknown", ...Array(8).fill("—")]);
    expect(mocks.loadSharing).toHaveBeenCalledTimes(11);
  });

  it("waits until a row is on screen, and never asks about another storage's item", async () => {
    const observers: { callback: IntersectionObserverCallback; target?: Element }[] = [];
    Object.assign(globalThis, {
      IntersectionObserver: class {
        private readonly entry: (typeof observers)[number];
        constructor(callback: IntersectionObserverCallback) {
          this.entry = { callback };
          observers.push(this.entry);
        }
        observe(target: Element) {
          this.entry.target = target;
        }
        disconnect() {}
      },
    });
    mocks.loadSharing.mockResolvedValue(sharing({ link: "editor" }));
    const foreign: BrowserItem = { ...file("theirs.txt"), url: "https://other.example/theirs.txt" };
    const view = await mount(tree([items[0] as BrowserItem, foreign], { columns: ["shared"] }));
    expect(mocks.loadSharing).not.toHaveBeenCalled();
    expect(cells(view.host)).toEqual(["", "—"]);
    await act(async () => {
      for (const { callback, target } of observers)
        callback(
          [{ isIntersecting: false, target } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
    });
    expect(mocks.loadSharing).not.toHaveBeenCalled();
    await act(async () => {
      for (const { callback, target } of observers)
        callback(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
    });
    expect(mocks.loadSharing).toHaveBeenCalledTimes(1);
    expect(mocks.loadSharing.mock.calls[0]?.[1]).toBe(items[0]?.url);
    expect(cells(view.host)).toEqual(["Link", "—"]);
  });
});

describe("Keyboard and clipboard (DRV-05/06)", () => {
  it("the . shortcut opens Share for the focused item only", async () => {
    const view = await mount(tree(items));
    await press(row(view.host), { key: "." });
    expect(ui.dialog).toMatchObject({ kind: "share", item: { url: items[0]?.url } });
    await act(async () => ui.closeDialog());
    await press(row(view.host), { key: ".", ctrlKey: true });
    expect(ui.dialog).toBeUndefined();
    await click(row(view.host, items[0]));
    await act(async () => {
      row(view.host, items[1]).dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    await press(row(view.host, items[1]), { key: "." });
    expect(ui.dialog).toBeUndefined();
  });

  it("Ctrl+C then Ctrl+V makes a copy of each copied file, one after another", async () => {
    mocks.client.list.mockResolvedValue(items);
    mocks.client.copy.mockResolvedValue(undefined);
    const copyItem = vi.spyOn(operations, "copyItem");
    const view = await mount(tree(items));
    await click(row(view.host, items[0]));
    await act(async () => {
      row(view.host, items[1]).dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    await press(row(view.host, items[1]), { key: "c", ctrlKey: true });
    expect(mocks.toast).toHaveBeenLastCalledWith("Copied 2 items", {
      description: "Paste in any of your folders to make a copy",
    });
    expect(copiedDriveItems(drive.client).map((item) => item.name)).toEqual(["A.txt", "B.txt"]);
    const event = await paste(document.body);
    expect(event.defaultPrevented).toBe(true);
    expect(copyItem.mock.calls.map(([, item]) => (item as DriveItem).name)).toEqual([
      "A.txt",
      "B.txt",
    ]);
    expect(mocks.client.copy.mock.calls.map(([from, to]) => [from, to])).toEqual([
      [`${ROOT}A.txt`, `${ROOT}Copy%20of%20A.txt`],
      [`${ROOT}B.txt`, `${ROOT}Copy%20of%20B.txt`],
    ]);
    expect(mocks.toast.success).toHaveBeenCalledWith("Pasted 2 items");
    expect(drive.uploads.enqueue).not.toHaveBeenCalled();
  });

  it("Meta+C copies the focused item, and selected text keeps the browser's copy", async () => {
    const view = await mount(tree(items));
    await press(row(view.host), { key: "c", metaKey: true });
    expect(mocks.toast).toHaveBeenLastCalledWith("Copied A.txt", {
      description: "Paste in any of your folders to make a copy",
    });
    clearCopiedDriveItems(drive.client);
    vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "text" } as Selection);
    const event = new KeyboardEvent("keydown", {
      key: "c",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      row(view.host).dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(copiedDriveItems(drive.client)).toEqual([]);
  });

  it("pastes files and folders from anywhere in the storage and says what was left out", async () => {
    mocks.client.list.mockResolvedValue([]);
    mocks.client.copy.mockResolvedValue(undefined);
    const elsewhere: BrowserItem = { ...file("far.txt"), url: `${ROOT}Other/far.txt` };
    const mixed = [items[0] as BrowserItem, folder("Docs"), elsewhere];
    await mount(tree(mixed));
    let created: string[] = [];
    await act(async () => {
      created = await actions.pasteCopies(mixed, ROOT);
    });
    // Beside its source a copy says so; brought from elsewhere it keeps its name.
    expect(created).toEqual([
      `${ROOT}Copy%20of%20A.txt`,
      `${ROOT}Copy%20of%20Docs/`,
      `${ROOT}far.txt`,
    ]);
    // A folder can't go into itself, and nobody else's items are copied.
    mocks.client.copy.mockClear();
    const foreign: BrowserItem = { ...file("b.txt"), url: "https://bob.example/pod/b.txt" };
    await act(async () => {
      created = await actions.pasteCopies([folder("Docs"), foreign], `${ROOT}Docs/Inner/`);
    });
    expect(created).toEqual([]);
    expect(mocks.client.copy).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenLastCalledWith("2 items weren't pasted", expect.anything());
    // A copy that fails is reported by Make a copy and left out of the result.
    mocks.client.copy.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      created = await actions.pasteCopies([items[0] as BrowserItem], ROOT);
    });
    expect(created).toEqual([]);
    expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't make a copy");
  });

  it("Ctrl+V with files on the clipboard uploads them to the current folder", async () => {
    await mount(tree(items));
    const pasted = [new File(["x"], "pasted.png", { type: "image/png" })];
    const event = await paste(document.body, pasted);
    expect(event.defaultPrevented).toBe(true);
    expect(drive.uploads.enqueue).toHaveBeenCalledWith(ROOT, pasted);
  });

  it("leaves paste alone in text fields, editable text, dialogs and read-only listings", async () => {
    const view = await mount(tree(items));
    const pasted = [new File(["x"], "pasted.png")];
    const input = document.createElement("input");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "plaintext-only");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const inside = dialog.appendChild(document.createElement("button"));
    document.body.append(input, editable, dialog);
    try {
      for (const target of [input, editable, inside]) {
        const event = await paste(target, pasted);
        expect(event.defaultPrevented).toBe(false);
      }
      expect(drive.uploads.enqueue).not.toHaveBeenCalled();
      // Already handled elsewhere.
      const handled = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(handled, "clipboardData", { value: { files: pasted } });
      handled.preventDefault();
      await act(async () => {
        document.body.dispatchEvent(handled);
      });
      expect(drive.uploads.enqueue).not.toHaveBeenCalled();
      // Nothing copied and no files: the event is not claimed.
      expect((await paste(document.body)).defaultPrevented).toBe(false);
    } finally {
      input.remove();
      editable.remove();
      dialog.remove();
    }
    await view.unmount();
    // A listing with no writable folder (Recent, Starred) takes no paste, and an unmounted
    // listing has released its listener.
    await mount(
      h(
        DriveUiProvider,
        null,
        h(FileBrowser, {
          title: "Recent",
          items,
          columns: [],
          empty: { title: "Empty", icon: null },
        }),
      ),
    );
    expect((await paste(document.body, pasted)).defaultPrevented).toBe(false);
    expect(drive.uploads.enqueue).not.toHaveBeenCalled();
  });

  it("the copied-link toast offers Share when only the owner can open the link", async () => {
    vi.stubGlobal("location", window.location);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn() },
    });
    await mount(tree(items));
    mocks.loadSharing.mockResolvedValueOnce(sharing());
    await act(async () => actions.copyLink(items[0] as DriveItem));
    expect(mocks.toast).toHaveBeenLastCalledWith("Link copied", {
      description: "Only you can open this link",
      action: { label: "Share", onClick: expect.any(Function) },
    });
    const [, { action }] = mocks.toast.mock.lastCall as [string, { action: { onClick(): void } }];
    await act(async () => action.onClick());
    expect(ui.dialog).toMatchObject({ kind: "share", item: { url: items[0]?.url } });

    mocks.loadSharing.mockResolvedValueOnce(sharing({ link: "viewer" }));
    await act(async () => actions.copyLink(items[0] as DriveItem));
    expect(mocks.toast).toHaveBeenLastCalledWith("Link copied", {
      description: "Anyone with the link",
    });
    // A folder whose contents are shared differently is never called private.
    mocks.loadSharing.mockResolvedValueOnce({ ...sharing(), contentsDiffer: true });
    await act(async () => actions.copyLink(items[0] as DriveItem));
    expect(mocks.toast).toHaveBeenLastCalledWith("Link copied", { description: "Access unknown" });
    mocks.loadSharing.mockRejectedValueOnce(new Error("unreadable"));
    await act(async () => actions.copyLink(items[0] as DriveItem));
    expect(mocks.toast).toHaveBeenLastCalledWith("Link copied", { description: "Access unknown" });
  });
});

describe("Large upload warning (DRV-06)", () => {
  it("warns above 100 MB unless the storage can resume uploads", () => {
    expect(largeUploadWarning(LARGE_UPLOAD_BYTES)).toBeUndefined();
    expect(largeUploadWarning(LARGE_UPLOAD_BYTES + 1)).toBe(
      "Large uploads may fail on this storage",
    );
    expect(largeUploadWarning(LARGE_UPLOAD_BYTES + 1, true)).toBeUndefined();
  });

  it("marks the large file's task and still uploads it", async () => {
    let queue!: UploadQueue;
    function Queue() {
      queue = useUploadQueue(drive.client, drive.invalidate);
      return null;
    }
    const pending = deferred<{ etag?: string }>();
    mocks.client.write.mockReturnValue(pending.promise);
    mocks.client.stat.mockResolvedValue(file("big.bin"));
    await mount(h(Queue));
    const big = new File(["x"], "big.bin");
    Object.defineProperty(big, "size", { value: LARGE_UPLOAD_BYTES + 1 });
    await act(async () => queue.enqueue(ROOT, [big, new File(["x"], "small.txt")]));
    expect(queue.tasks.map((task) => [task.name, task.status, task.warning])).toEqual([
      ["big.bin", "uploading", "Large uploads may fail on this storage"],
      ["small.txt", "uploading", undefined],
    ]);
    expect(mocks.client.write).toHaveBeenCalledTimes(2);
    await act(async () => pending.resolve({}));
  });

  it("the dock says so once per batch and beside the file while it uploads", async () => {
    const warning = "Large uploads may fail on this storage";
    drive.uploads.tasks = [
      { id: "1", name: "big.bin", status: "uploading", warning },
      { id: "2", name: "small.txt", status: "uploading" },
    ];
    const view = await mount(h(UploadDock));
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenLastCalledWith(warning, { description: "big.bin" });
    expect(view.host.querySelector("li")?.textContent).toContain(warning);
    expect(view.host.querySelectorAll("li")[1]?.textContent).not.toContain(warning);
    // A later batch of two large files gets one more notice; finished files drop the note.
    drive.uploads.tasks = [
      { id: "1", name: "big.bin", status: "done", warning },
      { id: "3", name: "c.bin", status: "queued", warning },
      { id: "4", name: "d.bin", status: "queued", warning },
    ];
    await view.render(h(UploadDock));
    await view.render(h(UploadDock));
    expect(mocks.toast).toHaveBeenCalledTimes(2);
    expect(mocks.toast).toHaveBeenLastCalledWith(warning, {
      description: "2 files are larger than 100 MB",
    });
    expect(view.host.querySelector("li")?.textContent).not.toContain(warning);
  });
});

describe("Bulk ZIP download (DRV-14b)", () => {
  let entries: MenuEntry[] = [];
  function Menu({ targets }: { targets: readonly DriveItem[] }) {
    entries = useItemMenu(useDriveActions(), targets, targets);
    return null;
  }
  const menu = (targets: readonly DriveItem[]) =>
    h(DriveUiProvider, null, h(Fragment, null, h(Probe), h(Menu, { targets }), h(DownloadDock)));
  const entry = (id: string) =>
    entries.find((candidate) => candidate !== "separator" && candidate.id === id) as
      | Exclude<MenuEntry, "separator">
      | undefined;
  const button = (host: Element, label: string) =>
    [...host.querySelectorAll("button")].find(
      (candidate) => candidate.getAttribute("aria-label") === label,
    );

  it("offers offline copies for shared files while keeping edits and shortcuts scoped to the pod", async () => {
    const shared = file("Plan.txt", { url: "https://other.example/drive/Plan.txt" });
    const view = await mount(menu([shared]));
    expect(entry("offline")).toMatchObject({ label: "Make available offline" });
    expect(entry("shortcut")).toBeUndefined();
    expect(entry("rename")).toMatchObject({ disabled: true });
    expect(entry("trash")).toMatchObject({ disabled: true });
    await view.render(menu([file("Plan.txt", { url: shared.url, announced: true })]));
    expect(entry("offline")).toBeUndefined();
    await view.render(menu([folder("Shared", { url: "https://other.example/drive/" })]));
    expect(entry("offline")).toBeUndefined();
    await view.render(menu([file("Own.txt")]));
    expect(entry("offline")).toBeDefined();
    expect(entry("shortcut")).toBeDefined();
  });

  it("a multi-selection downloads as one ZIP with folders walked and names de-duplicated", async () => {
    const trip = folder("Trip");
    const twin: BrowserItem = { ...file("A.txt"), url: `${ROOT}Other/A.txt` };
    mocks.client.list.mockImplementation(async (url: string) =>
      url === trip.url
        ? [
            { ...file("plan.md"), url: `${trip.url}plan.md` },
            { ...file(".acl"), url: `${trip.url}.acl` },
          ]
        : [],
    );
    mocks.client.read.mockImplementation(async (url: string) => new Blob([`body of ${url}`]));
    const view = await mount(menu([items[0] as DriveItem, twin, trip]));
    expect(entry("download")).toMatchObject({ label: "Download", hint: "As a ZIP file" });
    await act(async () => (entry("download") as { onSelect: () => void }).onSelect());
    expect(mocks.saveBlob).toHaveBeenCalledTimes(1);
    const [blob, name, type] = mocks.saveBlob.mock.calls[0] as [Blob, string, string];
    expect([name, type]).toEqual(["Drive files.zip", "application/zip"]);
    const unzipped = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(
      Object.fromEntries(Object.entries(unzipped).map(([path, data]) => [path, strFromU8(data)])),
    ).toEqual({
      "A.txt": `body of ${ROOT}A.txt`,
      "A (1).txt": `body of ${ROOT}Other/A.txt`,
      "Trip/plan.md": `body of ${trip.url}plan.md`,
    });
    const dock = view.host.querySelector('section[aria-label="Downloads"]');
    expect(dock?.querySelector("h2")?.textContent).toBe("Downloads");
    expect(dock?.querySelector('[aria-label="Downloaded"]')).not.toBeNull();
    await click(button(view.host, "Close downloads") as Element);
    expect(view.host.querySelector('section[aria-label="Downloads"]')).toBeNull();
  });

  it("a single folder downloads as its own ZIP; a single file keeps the plain download", async () => {
    const trip = folder("Trip");
    mocks.client.list.mockResolvedValue([{ ...file("plan.md"), url: `${trip.url}plan.md` }]);
    mocks.client.read.mockResolvedValue(new Blob(["plan"]));
    await mount(menu([trip]));
    await act(async () => (entry("download") as { onSelect: () => void }).onSelect());
    expect(mocks.saveBlob.mock.calls[0]?.[1]).toBe("Trip.zip");
    await mount(menu([items[0] as DriveItem]));
    expect(entry("download")).not.toHaveProperty("hint");
  });

  it("shows progress file by file and stops when cancelled", async () => {
    const first = deferred<Blob>();
    mocks.client.read.mockReturnValueOnce(first.promise).mockResolvedValue(new Blob(["b"]));
    const view = await mount(menu(items));
    let job: Promise<unknown> | undefined;
    await act(async () => {
      job = actions.downloadZip(items);
    });
    const dock = () => view.host.querySelector('section[aria-label="Downloads"]');
    expect(dock()?.querySelector("h2")?.textContent).toBe("Preparing 1 download");
    expect(dock()?.querySelector("li")?.textContent).toContain("0 of 3 files");
    expect(dock()?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuemax")).toBe("3");
    expect(button(view.host, "Close downloads")).toBeUndefined();
    await click(button(view.host, "Cancel Drive files.zip") as Element);
    await act(async () => {
      first.resolve(new Blob(["a"]));
      await job;
    });
    expect(dock()?.querySelector("li")?.textContent).toContain("Cancelled");
    expect(mocks.client.read).toHaveBeenCalledTimes(1);
    expect(mocks.saveBlob).not.toHaveBeenCalled();
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(button(view.host, "Cancel Drive files.zip")).toBeUndefined();
  });

  it("reports files it could not add, and a selection over the cap", async () => {
    mocks.client.read.mockImplementation(async (url: string) => {
      if (url.endsWith("B.txt")) throw new Error("gone");
      return new Blob(["ok"]);
    });
    const view = await mount(menu(items));
    await act(async () => {
      await actions.downloadZip(items);
    });
    expect(mocks.toast.error).toHaveBeenLastCalledWith("1 file couldn't be added to the download");
    expect(view.host.querySelector("li")?.textContent).toContain("1 file couldn't be added");
    mocks.client.read.mockRejectedValue(new Error("gone"));
    await act(async () => {
      await actions.downloadZip(items.slice(0, 2));
    });
    expect(mocks.toast.error).toHaveBeenLastCalledWith("Download failed");
    const many = Array.from({ length: 1001 }, (_, n) => file(`f${n}.txt`));
    await act(async () => {
      await actions.downloadZip(many);
    });
    expect(mocks.toast.error).toHaveBeenLastCalledWith(
      "A download can hold up to 1,000 files. Choose fewer items.",
    );
    expect(view.host.querySelectorAll('li[data-status="failed"]')).toHaveLength(2);
    mocks.client.read.mockImplementation(async (url: string) => {
      if (url.endsWith("A.txt")) return new Blob(["ok"]);
      throw new Error("gone");
    });
    await act(async () => {
      await actions.downloadZip(items);
    });
    expect(mocks.toast.error).toHaveBeenLastCalledWith("2 files couldn't be added to the download");
  });
});

describe("Folder colours (DRV-15)", () => {
  let entries: MenuEntry[] = [];
  function Menu({ targets }: { targets: readonly DriveItem[] }) {
    entries = useItemMenu(useDriveActions(), targets, targets);
    return null;
  }
  const menu = (targets: readonly DriveItem[]) =>
    h(DriveUiProvider, null, h(Fragment, null, h(Probe), h(Menu, { targets })));
  const colourMenu = () =>
    entries.find((entry) => entry !== "separator" && entry.id === "colour") as
      | SubmenuEntry
      | undefined;
  const prefs = (colours: Record<string, string> = {}) => drivePreferencesSchema.parse({ colours });

  it("stores colours by folder, validated against the token list", () => {
    expect(drivePreferencesSchema.parse({}).colours).toEqual({});
    expect(prefs({ [`${ROOT}Docs/`]: "teal" }).colours).toEqual({ [`${ROOT}Docs/`]: "teal" });
    // A token this build does not know drops the colours, never the other preferences.
    const stored = drivePreferencesSchema.parse({
      view: "grid",
      starred: [`${ROOT}A.txt`],
      colours: { [`${ROOT}Docs/`]: "crimson" },
    });
    expect(stored).toMatchObject({ view: "grid", starred: [`${ROOT}A.txt`], colours: {} });
    const coloured = withFolderColour(prefs(), [`${ROOT}Docs/`, `${ROOT}Pics/`], "red");
    expect(coloured.colours).toEqual({ [`${ROOT}Docs/`]: "red", [`${ROOT}Pics/`]: "red" });
    expect(withFolderColour(coloured, [`${ROOT}Docs/`], undefined).colours).toEqual({
      [`${ROOT}Pics/`]: "red",
    });
    expect(
      pruneDeleted(
        prefs({ [`${ROOT}Docs/`]: "red", [`${ROOT}Docs/Sub/`]: "blue", [`${ROOT}Pics/`]: "pink" }),
        [`${ROOT}Docs/`],
      ).colours,
    ).toEqual({ [`${ROOT}Pics/`]: "pink" });
    // Preferences saved before colours existed are pruned without inventing the field.
    const { colours: _colours, ...legacy } = prefs();
    expect(pruneDeleted(legacy as DrivePreferences, [`${ROOT}Docs/`])).not.toHaveProperty(
      "colours",
    );
  });

  it("offers Folder colour for one folder, with design tokens and the current choice ticked", async () => {
    const docs = folder("Docs");
    drive.prefs.colours = { [docs.url]: "green" };
    await mount(menu([docs]));
    const submenu = colourMenu();
    expect(submenu?.label).toBe("Folder colour");
    expect(submenu?.submenu.map((entry) => entry.label)).toEqual([
      "No colour",
      "Red",
      "Orange",
      "Amber",
      "Green",
      "Teal",
      "Blue",
      "Purple",
      "Pink",
    ]);
    expect(submenu?.submenu.map((entry) => entry.tone)).toEqual([
      undefined,
      "red",
      "orange",
      "amber",
      "green",
      "teal",
      "blue",
      "purple",
      "pink",
    ]);
    const icons = submenu?.submenu.map((entry) => entry.icon) ?? [];
    // Only the current colour carries the tick.
    expect(icons.filter((icon) => icon === icons[4])).toHaveLength(1);
    expect(icons[0]).toBe(icons[1]);

    submenu?.submenu.find((entry) => entry.id === "colour-blue")?.onSelect();
    const set = drive.updatePrefs.mock.lastCall?.[0] as (p: DrivePreferences) => DrivePreferences;
    expect(set(prefs({ [docs.url]: "green" })).colours).toEqual({ [docs.url]: "blue" });
    submenu?.submenu.find((entry) => entry.id === "colour-none")?.onSelect();
    const clear = drive.updatePrefs.mock.lastCall?.[0] as (p: DrivePreferences) => DrivePreferences;
    expect(clear(prefs({ [docs.url]: "green" })).colours).toEqual({});
  });

  it("has no colour menu for files, workbooks or several items, and ticks No colour by default", async () => {
    const docs = folder("Docs");
    await mount(menu([docs]));
    const none = colourMenu()?.submenu[0];
    const red = colourMenu()?.submenu[1];
    expect(none?.icon).not.toBe(red?.icon);
    for (const targets of [
      [items[0] as DriveItem],
      [docs, folder("Pics")],
      [folder("Book", { workbook: true })],
    ]) {
      await mount(menu(targets));
      expect(colourMenu()).toBeUndefined();
    }
  });

  it("tints the folder icon in the listing and leaves files alone", async () => {
    const docs = folder("Docs");
    drive.prefs.colours = { [docs.url]: "purple", [items[0]?.url as string]: "red" };
    const view = await mount(tree([docs, items[0] as BrowserItem]));
    expect(row(view.host, docs).querySelector(".suite-file-icon")?.className).toContain(
      "drv-colour-purple",
    );
    expect(row(view.host, items[0]).querySelector(".suite-file-icon")?.className).not.toContain(
      "drv-colour",
    );
    await view.unmount();
    drive.prefs.view = "grid";
    const grid = await mount(tree([docs]));
    expect(grid.host.querySelector(".suite-file-icon")?.className).toContain("drv-colour-purple");
    const workbook = await mount(
      h(ItemIcon, { item: folder("Book", { workbook: true }), size: 24, colour: "red" }),
    );
    expect(workbook.host.querySelector(".suite-file-icon")?.className).not.toContain("drv-colour");
  });

  it("a renamed folder keeps its colour, and its star", async () => {
    const docs = folder("Docs", { etag: '"1"' });
    const renamed = `${ROOT}Papers/`;
    vi.spyOn(operations, "renameItem").mockResolvedValue(renamed);
    await mount(menu([docs]));
    await act(async () => {
      await actions.rename(docs, "Papers");
    });
    const repoint = drive.updatePrefs.mock.lastCall?.[0] as (
      p: DrivePreferences,
    ) => DrivePreferences;
    const before = {
      ...prefs({ [docs.url]: "amber", [`${docs.url}Sub/`]: "pink", [`${ROOT}Pics/`]: "red" }),
      starred: [docs.url],
    };
    expect(repoint(before)).toMatchObject({
      starred: [renamed],
      colours: { [renamed]: "amber", [`${renamed}Sub/`]: "pink", [`${ROOT}Pics/`]: "red" },
    });
    // Preferences with no colours keep their exact shape.
    const { colours: _colours, ...legacy } = before;
    expect(repoint(legacy as DrivePreferences)).toEqual({ ...legacy, starred: [renamed] });
  });
});
