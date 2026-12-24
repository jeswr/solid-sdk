// AUTHORED-BY Claude Opus 5.5
/**
 * Review of 9071ec41 in the listing: the Shared column (M2, L1, L8), grouped grid keys (L7),
 * stale clipboard paste (L5), workbook ZIP gating (L4), reversed custom range (L11) and
 * finished download jobs (L10).
 */

import { Fragment } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveClient, DriveItem } from "../../src/apps/drive/lib/client/client";
import { act, h, key, mount } from "../drive-ui-dom";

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
  folder: { status: "ready", items: [] as unknown[], refreshing: false, reload: () => {} },
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/drive/my",
  useSearchParams: () => mocks.params,
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("@/lib/native/save-file", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  saveBlob: mocks.saveBlob,
}));
vi.mock("../../src/apps/drive/state/drive-context", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useDrive: () => drive,
  useFolder: () => mocks.folder,
}));
vi.mock("../../src/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  loadSharing: mocks.loadSharing,
}));

import { DownloadDock } from "../../src/apps/drive/components/download-dock";
import { type BrowserItem, FileBrowser } from "../../src/apps/drive/components/file-browser";
import { type MenuEntry, useItemMenu } from "../../src/apps/drive/components/item-menu";
import { FolderView } from "../../src/apps/drive/components/views";
import { groupRecentByDay } from "../../src/apps/drive/lib/activity";
import { SHARED_VARIES } from "../../src/apps/drive/lib/view/sharing-summary";
import { modifiedRangeLabel } from "../../src/apps/drive/lib/view/view";
import {
  clearCopiedDriveItems,
  copiedDriveItems,
  copiedText,
} from "../../src/apps/drive/state/clipboard";
import { SHARED_FAILURE_TTL } from "../../src/apps/drive/state/sharing-summary";
import { DriveUiProvider, useDriveActions } from "../../src/apps/drive/state/ui";
import {
  clearZipDownloads,
  FINISHED_JOB_TTL,
  startZipDownload,
} from "../../src/apps/drive/state/zip-downloads";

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
    tasks: [] as { id: string; name: string; status: string }[],
    enqueue: vi.fn(),
    resolve: vi.fn(),
    retry: vi.fn(),
    clear: vi.fn(),
  },
  session: {
    webId: ME,
    storageUrl: "https://pod.example/",
    fetch: vi.fn<typeof globalThis.fetch>(),
  },
  invalidate: vi.fn(),
  changes: {
    subscribe: vi.fn((_folder: string, _listener: () => void) => () => {}),
    subscribeSubtree: vi.fn((_folder: string, _listener: () => void) => () => {}),
  },
};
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
function row(host: Element, item: DriveItem) {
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
const cells = (host: Element) =>
  [...host.querySelectorAll("td.drv-col-shared")].map((cell) => cell.textContent);
function sharing(contentsDiffer = false) {
  return {
    contentsDiffer,
    state: { link: "none", groups: [], people: [{ webId: ME, role: "owner" }] },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
  for (const mock of Object.values(mocks.client)) mock.mockReset();
  mocks.loadSharing.mockReset();
  mocks.params = new URLSearchParams();
  mocks.folder.items = [];
  drive.prefs = basePrefs();
  drive.session = { ...drive.session, fetch: vi.fn<typeof globalThis.fetch>() };
  clearCopiedDriveItems(drive.client);
  clearZipDownloads(drive.client);
});

describe("Shared column (M2, L1, L8)", () => {
  it("a folder whose contents have other access shows Varies, never the private dash", async () => {
    mocks.loadSharing.mockImplementation(async (_session: unknown, url: string) =>
      sharing(url.endsWith("/")),
    );
    const view = await mount(
      tree([folder("Team"), items[0] as BrowserItem], { columns: ["shared"] }),
    );
    await act(async () => {});
    expect(cells(view.host)).toEqual([SHARED_VARIES, "—"]);
  });

  it("asks again soon after a failed read instead of keeping Unknown for a minute", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    mocks.loadSharing.mockRejectedValueOnce(new Error("offline"));
    mocks.loadSharing.mockResolvedValue(sharing());
    const first = await mount(tree([items[0] as BrowserItem], { columns: ["shared"] }));
    await act(async () => {});
    expect(cells(first.host)).toEqual(["Unknown"]);
    await first.unmount();
    // Within the failure TTL the cached answer stands.
    const soon = await mount(tree([items[0] as BrowserItem], { columns: ["shared"] }));
    await act(async () => {});
    expect(cells(soon.host)).toEqual(["Unknown"]);
    expect(mocks.loadSharing).toHaveBeenCalledTimes(1);
    await soon.unmount();
    now += SHARED_FAILURE_TTL;
    const later = await mount(tree([items[0] as BrowserItem], { columns: ["shared"] }));
    await act(async () => {});
    expect(cells(later.host)).toEqual(["—"]);
    expect(mocks.loadSharing).toHaveBeenCalledTimes(2);
  });

  it("a folder in another person's storage has no Shared column", async () => {
    const theirs = "https://other.example/files/";
    mocks.folder.items = [{ ...file("x.txt"), url: `${theirs}x.txt` }];
    const view = await mount(h(DriveUiProvider, null, h(FolderView, { url: theirs })));
    const headers = [...view.host.querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headers.join("|")).not.toContain("Shared");
    expect(view.host.querySelector("td.drv-col-shared")).toBeNull();
    await view.unmount();
    mocks.folder.items = [items[0] as BrowserItem];
    mocks.loadSharing.mockResolvedValue(sharing());
    const own = await mount(h(DriveUiProvider, null, h(FolderView, { url: ROOT })));
    expect(
      [...own.host.querySelectorAll("thead th")].map((th) => th.textContent).join("|"),
    ).toContain("Shared");
  });
});

describe("Grouped grid keys (L7)", () => {
  const Now = new Date("2026-12-02T10:00:00Z");
  const today = ["t1", "t2"].map((name) =>
    file(`${name}.txt`, { modified: new Date("2026-12-02T09:00:00Z") }),
  );
  const yesterday = ["y1", "y2", "y3", "y4"].map((name) =>
    file(`${name}.txt`, { modified: new Date("2026-12-01T09:00:00Z") }),
  );
  const groupBy = (rows: readonly BrowserItem[]) => groupRecentByDay(rows, Now, "UTC");

  it("ArrowDown and ArrowUp keep the column across sections with partly filled rows", async () => {
    drive.prefs.view = "grid";
    vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      gridTemplateColumns: "1fr 1fr 1fr 1fr",
    } as CSSStyleDeclaration);
    const view = await mount(
      tree([...today, ...yesterday], { fixedOrder: true, groupBy, columns: ["modified"] }),
    );
    expect(order(view.host)).toEqual(["t1.txt", "t2.txt", "y1.txt", "y2.txt", "y3.txt", "y4.txt"]);
    const start = row(view.host, today[0] as BrowserItem);
    await act(async () => start.focus());
    await key(start, "ArrowDown");
    expect(document.activeElement).toBe(row(view.host, yesterday[0] as BrowserItem));
    await key(row(view.host, yesterday[0] as BrowserItem), "ArrowRight");
    await key(row(view.host, yesterday[1] as BrowserItem), "ArrowUp");
    expect(document.activeElement).toBe(row(view.host, today[1] as BrowserItem));
  });

  it("starts at the first card when nothing is focused yet", async () => {
    drive.prefs.view = "grid";
    vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      gridTemplateColumns: "",
    } as CSSStyleDeclaration);
    const view = await mount(
      tree([...today, ...yesterday], { fixedOrder: true, groupBy, columns: ["modified"] }),
    );
    // The listing itself, with no card focused: the first card takes focus.
    await key(view.host.querySelector("[data-drive-listing]") as HTMLElement, "ArrowDown");
    expect(document.activeElement).toBe(row(view.host, today[0] as BrowserItem));
  });
});

describe("Stale clipboard paste (L5)", () => {
  async function paste(data: { types?: string[]; text?: string }) {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [], types: data.types ?? [], getData: () => data.text ?? "" },
    });
    await act(async () => {
      document.body.dispatchEvent(event);
    });
    return event;
  }

  it("makes no copy once something else was copied, and pastes its own copy", async () => {
    mocks.client.list.mockResolvedValue(items);
    mocks.client.copy.mockResolvedValue(undefined);
    const view = await mount(tree(items));
    await key(row(view.host, items[0] as BrowserItem), "c");
    await act(async () => {
      row(view.host, items[0] as BrowserItem).dispatchEvent(
        new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(copiedDriveItems(drive.client)).toHaveLength(1);
    const stale = await paste({ types: ["text/plain"], text: "https://elsewhere.example/" });
    expect(stale.defaultPrevented).toBe(false);
    expect(mocks.client.copy).not.toHaveBeenCalled();
    expect(copiedDriveItems(drive.client)).toEqual([]);
    await act(async () => {
      row(view.host, items[0] as BrowserItem).dispatchEvent(
        new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    const own = await paste({ types: ["text/plain"], text: copiedText([items[0] as BrowserItem]) });
    expect(own.defaultPrevented).toBe(true);
    expect(mocks.client.copy).toHaveBeenCalledTimes(1);
  });
});

describe("Workbooks and ZIP (L4)", () => {
  let entries: MenuEntry[] = [];
  function Menu({ targets }: { targets: readonly DriveItem[] }) {
    entries = useItemMenu(useDriveActions(), targets, targets);
    return null;
  }
  const download = () => entries.find((entry) => entry !== "separator" && entry.id === "download");

  it("a multi-selection with a workbook offers no ZIP download", async () => {
    const book = folder("Budget", { workbook: true });
    await mount(h(DriveUiProvider, null, h(Menu, { targets: [items[0] as DriveItem, book] })));
    expect(download()).toBeUndefined();
    await mount(h(DriveUiProvider, null, h(Menu, { targets: items })));
    expect(download()).toMatchObject({ hint: "As a ZIP file" });
  });
});

describe("Reversed custom range (L11)", () => {
  it("reads a reversed range earlier day first in the filter, chip and fields", async () => {
    mocks.params = new URLSearchParams("modified=custom&from=2026-11-30&to=2026-11-01");
    const dated = [
      file("october.txt", { modified: new Date(2026, 9, 20) }),
      file("november.txt", { modified: new Date(2026, 10, 3) }),
    ];
    const view = await mount(tree(dated));
    expect(order(view.host)).toEqual(["november.txt"]);
    expect(view.host.querySelector('.drv-chip[data-active="true"]')?.textContent).toBe(
      modifiedRangeLabel({ from: "2026-11-01", to: "2026-11-30" }),
    );
    expect(
      view.host.querySelector<HTMLInputElement>('input[aria-label="Modified from"]')?.value,
    ).toBe("2026-11-01");
  });
});

describe("Finished downloads (L10)", () => {
  it("a finished job leaves the dock after a while, and another account's jobs are dropped", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mocks.client.read.mockResolvedValue(new Blob(["x"]));
    const view = await mount(h(DriveUiProvider, null, h(DownloadDock)));
    await act(async () => {
      await startZipDownload(drive.client, items);
    });
    const dock = () => view.host.querySelector('section[aria-label="Downloads"]');
    expect(dock()).not.toBeNull();
    // Another account starts a download: this account's finished job is let go.
    const other = {
      ...mocks.client,
      storageUrl: "https://other.example/",
    } as unknown as DriveClient;
    await act(async () => {
      await startZipDownload(other, items);
    });
    await act(async () => {
      await startZipDownload(drive.client, items);
    });
    expect(dock()?.querySelectorAll("li")).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FINISHED_JOB_TTL);
    });
    expect(dock()).toBeNull();
    clearZipDownloads(other);
  });
});
