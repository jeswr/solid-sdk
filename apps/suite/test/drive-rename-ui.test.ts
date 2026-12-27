// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Renaming in the listing, folders a scan can't read, and pasted copies. */
import { Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DriveClient,
  DriveError,
  DrivePartialFailureError,
} from "../src/apps/drive/lib/client/client";
import { DriveDeletePendingError } from "../src/apps/drive/lib/client/deletion";
import { DriveDescriptionError } from "../src/apps/drive/lib/client/file-description";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  client: { list: vi.fn(), stat: vi.fn(), move: vi.fn(), copy: vi.fn(), recheckDeletions: vi.fn() },
  toast: Object.assign(vi.fn(), {
    loading: vi.fn(),
    dismiss: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  }),
  params: new URLSearchParams(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/drive/my",
  useSearchParams: () => mocks.params,
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("../src/apps/drive/state/drive-context", () => ({ useDrive: () => drive }));
vi.mock("../src/apps/drive/lib/documents/documents", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listDocuments: async () => ({ items: [], failed: [] }),
}));

import { DriveDialogs } from "../src/apps/drive/components/dialogs";
import { type BrowserItem, FileBrowser } from "../src/apps/drive/components/file-browser";
import { RecentView, SearchView } from "../src/apps/drive/components/views";
import * as operations from "../src/apps/drive/lib/operations/operations";
import { clearCopiedDriveItems, copyDriveItems } from "../src/apps/drive/state/clipboard";
import * as documentWork from "../src/apps/drive/state/document-work";
import { DriveUiProvider, useDriveActions, useDriveUi } from "../src/apps/drive/state/ui";

const ROOT = "https://pod.example/drive/";
const file = (name: string): BrowserItem => ({
  url: `${ROOT}${encodeURIComponent(name)}`,
  name,
  kind: "file",
  contentType: "text/plain",
  modified: new Date("2026-12-01T10:00:00Z"),
});
const folder = (name: string): BrowserItem => ({ url: `${ROOT}${name}/`, name, kind: "folder" });
const drive = {
  client: mocks.client as unknown as DriveClient,
  driveRoot: ROOT,
  prefs: {
    starred: [],
    openedShared: [],
    view: "list",
    sort: { key: "name", dir: "asc" },
    colours: {},
  },
  updatePrefs: vi.fn(),
  uploads: { tasks: [], enqueue: vi.fn() },
  session: {
    webId: "https://pod.example/profile#me",
    storageUrl: "https://pod.example/",
    fetch: vi.fn<typeof globalThis.fetch>(),
    publicFetch: vi.fn<typeof globalThis.fetch>(),
  },
  invalidate: vi.fn(),
  changes: { subscribe: () => () => {}, subscribeSubtree: () => () => {} },
};
let ui: ReturnType<typeof useDriveUi>;
let actions: ReturnType<typeof useDriveActions>;
function Probe() {
  ui = useDriveUi();
  actions = useDriveActions();
  return null;
}
const A = file("A.txt");
const B = file("B.txt");
const tree = (items: readonly BrowserItem[], props = {}) =>
  h(
    DriveUiProvider,
    null,
    h(
      Fragment,
      null,
      h(Probe),
      h(DriveDialogs),
      h(FileBrowser, {
        title: "My Drive",
        items,
        folder: ROOT,
        columns: [],
        empty: { title: "Empty", icon: null },
        ...props,
      }),
    ),
  );
const rename = vi.spyOn(operations, "renameItem");
const input = (host: ParentNode = document) =>
  host.querySelector<HTMLInputElement>(".drv-rename input") as HTMLInputElement;
const at = (item: BrowserItem) => document.querySelector(`[data-url="${item.url}"]`) as HTMLElement;
const type = (value: string) =>
  act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
const start = async (item: BrowserItem) => {
  await act(async () => at(item).focus());
  await key(at(item), "F2");
};
/** The menu that opened the field has closed by now. */
const settle = () => vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);

beforeEach(() => {
  rename.mockImplementation(async (_client, _item, name) => `${ROOT}${encodeURIComponent(name)}`);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(() => {
  drive.prefs.view = "list";
  mocks.params = new URLSearchParams();
  clearCopiedDriveItems(drive.client);
  vi.clearAllMocks();
  vi.mocked(Date.now).mockRestore?.();
});

describe("renaming in the listing", () => {
  it.each(["list", "grid"])("edits the name in the %s and selects what it became", async (view) => {
    drive.prefs.view = view;
    const saved = deferred<string>();
    rename.mockReturnValueOnce(saved.promise);
    const page = await mount(tree([A, B]));
    await start(A);
    expect(document.activeElement).toBe(input());
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 1]);
    // Keys belong to the field, not to the listing's shortcuts.
    await key(input(), "Delete");
    await type("C.txt");
    await key(input(), "Enter");
    expect(input()).toBeNull();
    // The new name shows at once, while the storage is still at work.
    expect(at(A).textContent).toContain("C.txt");
    expect(at(A).getAttribute("aria-busy")).toBe("true");
    await start(A);
    expect(input()).toBeNull();
    const C = file("C.txt");
    // The list can hold the old and the new address for a moment; two rows had the same name.
    await page.render(tree([A, B, C]));
    expect(at(C)).toBeNull();
    expect(at(A).textContent).toContain("C.txt");
    await act(async () => saved.resolve(C.url));
    await page.render(tree([B, C]));
    expect(document.activeElement).toBe(at(C));
    expect(at(C).getAttribute(view === "list" ? "aria-selected" : "aria-pressed")).toBe("true");
    expect(rename).toHaveBeenCalledTimes(1);
  });

  // The message used to say the old name until the listing had been read again.
  it("deletes a document that was just renamed under its new name", async () => {
    vi.spyOn(documentWork, "renameDocument").mockResolvedValue(undefined);
    const trash = vi.spyOn(operations, "trashItems").mockResolvedValue({ done: [], failed: [] });
    const deck: BrowserItem = {
      ...file("Untitled"),
      url: "https://pod.example/slides/talk.ttl",
      app: "slides",
      etag: '"1"',
    };
    await mount(tree([deck]));
    await start(deck);
    await type("Seed swap");
    await key(input(), "Enter");
    await key(at(deck), "Delete");
    await vi.waitFor(() => expect(trash).toHaveBeenCalled());
    expect(trash.mock.calls[0]?.[2]).toMatchObject([{ url: deck.url, name: "Seed swap" }]);
    trash.mockRestore();
  });

  describe("a document whose title arrives while its name is being edited", () => {
    const pointer: BrowserItem = {
      ...file("Harbour"),
      url: `${ROOT}Harbour.shortcut.ttl`,
    };
    const known: BrowserItem = {
      ...pointer,
      name: "Harbour: a map",
      app: "slides",
      target: "https://pod.example/slides/talk.ttl",
    };

    // The rest of the name used to replace what had been typed so far.
    it("keeps what is typed, and the caret where it is", async () => {
      const save = vi.spyOn(documentWork, "renameDocument").mockResolvedValue(undefined);
      const page = await mount(tree([pointer]));
      await start(pointer);
      await type("Seed");
      input().setSelectionRange(4, 4);
      await page.render(tree([known]));
      expect([input().value, input().selectionStart, input().selectionEnd]).toEqual(["Seed", 4, 4]);
      await key(input(), "Enter");
      await vi.waitFor(() =>
        expect(save.mock.calls[0]?.slice(1)).toEqual(["slides", known.target, "Seed"]),
      );
    });

    // Enter used to give the document its file's name.
    it("changes nothing when nothing was typed", async () => {
      const save = vi.spyOn(documentWork, "renameDocument").mockResolvedValue(undefined);
      const page = await mount(tree([pointer]));
      await start(pointer);
      await page.render(tree([known]));
      await key(input(), "Enter");
      expect(input()).toBeNull();
      expect(at(known).getAttribute("aria-busy")).toBeNull();
      expect(save).not.toHaveBeenCalled();
    });

    it("takes a title that no file could have", async () => {
      await mount(tree([pointer]));
      await start(pointer);
      await type("Before / after");
      await key(input(), "Enter");
      expect(input()).toBeNull();
      expect(at(pointer).textContent).toContain("Before / after");
    });
  });

  it("Escape and an unchanged name change nothing", async () => {
    await mount(tree([A, B]));
    await start(A);
    await type("C.txt");
    await key(input(), "Escape");
    expect(document.activeElement).toBe(at(A));
    await start(A);
    await key(input(), "Enter");
    expect(input()).toBeNull();
    expect(rename).not.toHaveBeenCalled();
  });

  it("says what is wrong with a name beside it", async () => {
    await mount(tree([A, B]));
    await start(A);
    for (const [name, message] of [
      ["", "Enter a name"],
      ["B.txt", "There is already an item named B.txt here"],
    ] as const) {
      await type(name);
      await key(input(), "Enter");
      expect(document.querySelector('.drv-rename [role="alert"]')?.textContent).toContain(message);
      expect(input().getAttribute("aria-invalid")).toBe("true");
    }
    await type("D.txt");
    expect(document.querySelector('.drv-rename [role="alert"]')).toBeNull();
  });

  it("opens again with the typed name when the storage already has it", async () => {
    rename.mockRejectedValueOnce(new DriveError("conflict", 412, `${ROOT}C.txt`));
    await mount(tree([A, B]));
    await start(A);
    await type("C.txt");
    await key(input(), "Enter");
    await vi.waitFor(() => expect(input()?.value).toBe("C.txt"));
    expect(document.querySelector('.drv-rename [role="alert"]')?.textContent).toBe(
      "There is already an item named C.txt here",
    );
  });

  it.each([
    [new DriveDescriptionError(), "Drive couldn't safely copy the file's description"],
    [new DriveError("forbidden", 403, A.url), "You don't have permission to do that"],
    [new DriveError("unauthenticated", 401, A.url), "Sign in again to continue"],
    [
      new DriveError("conflict", 412, `${ROOT}C.txt.meta`),
      "This item changed. Refresh and try again.",
    ],
    [new TypeError("network"), "Couldn't rename"],
  ] as const)("keeps the typed name and lets you retry after %s", async (reason, message) => {
    rename.mockRejectedValueOnce(reason);
    await mount(tree([A, B]));
    await start(A);
    await type("C.txt");
    await key(input(), "Enter");
    await vi.waitFor(() => expect(input()?.value).toBe("C.txt"));
    expect(document.activeElement).toBe(input());
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector('.drv-rename [role="alert"]')?.textContent).toContain(message);
    await key(input(), "Enter");
    await vi.waitFor(() => expect(rename.mock.calls[1]?.[2]).toBe("C.txt"));
    expect(input()).toBeNull();
    // History follows the write. Its success must arrive in this test, before
    // the next case checks that a partial copy never reports success.
    await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Renamed to C.txt"));
  });

  it("reports the private recovery location if copying a description only partly succeeded", async () => {
    const recovery = `${ROOT}.drive-recovery-1/1-A.txt-description.ttl`;
    const failure = new DriveDescriptionError();
    rename.mockRejectedValueOnce(
      new DrivePartialFailureError(A.url, [], [A.url], [recovery], failure),
    );
    await mount(tree([A]));
    await start(A);
    await type("C.txt");
    await key(input(), "Enter");
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        `${failure.message} Private recovery copies: ${recovery}`,
      ),
    );
    expect(input()).toBeNull();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("offers to recheck a pending deletion without restarting the rename", async () => {
    rename.mockRejectedValueOnce(new DriveDeletePendingError(A.url));
    await mount(tree([A]));
    await start(A);
    await type("C.txt");
    await key(input(), "Enter");
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("Still deleting on the server", {
        action: { label: "Retry", onClick: expect.any(Function) },
      }),
    );
    mocks.client.recheckDeletions.mockResolvedValueOnce([]);
    await act(async () => mocks.toast.error.mock.calls.at(-1)?.[1].action.onClick());
    expect(mocks.client.recheckDeletions).toHaveBeenCalledTimes(1);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(input()).toBeNull();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("asks before a file's type changes", async () => {
    await mount(tree([A, B]));
    await start(A);
    await type("A.pdf");
    await key(input(), "Enter");
    const question = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(question.textContent).toContain("Change the file type to .pdf?");
    expect(rename).not.toHaveBeenCalled();
    const change = [...question.querySelectorAll("button")].find((b) => b.textContent === "Change");
    await click(change as HTMLElement);
    await vi.waitFor(() => expect(rename.mock.calls[0]?.[2]).toBe("A.pdf"));
  });

  it("keeps a good name when the field is left, and drops one that can't be used", async () => {
    await mount(tree([A, B]));
    await start(A);
    settle();
    await type("B.txt");
    await act(async () => at(B).focus());
    expect(input()).toBeNull();
    expect(rename).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith("There is already an item named B.txt here");
    vi.mocked(Date.now).mockRestore();
    await start(A);
    settle();
    await type("C.txt");
    await act(async () => at(B).focus());
    await vi.waitFor(() => expect(rename.mock.calls[0]?.[2]).toBe("C.txt"));
    // The rename is over before the next test counts messages.
    await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Renamed to C.txt"));
  });

  // The refusal was kept for a field that was no longer there.
  it("says a name was refused after the person has gone to another folder", async () => {
    const saving = deferred<string>();
    rename.mockImplementation(() => saving.promise);
    const page = await mount(tree([A, B]));
    await start(A);
    settle();
    await type("C.txt");
    await key(input(), "Enter");
    await vi.waitFor(() => expect(rename).toHaveBeenCalled());
    await page.render(tree([], { title: "Work", folder: `${ROOT}Work/` }));
    await act(async () => saving.reject(new DriveError("conflict", 409, `${ROOT}C.txt`)));
    await vi.waitFor(() =>
      expect(mocks.toast.error.mock.calls.map(([text]) => text)).toEqual([
        "There is already an item named C.txt here",
      ]),
    );
    expect(rename).toHaveBeenCalledTimes(1);
    expect(input()).toBeNull();
  });

  it("stays open while a menu closes and while another window is in front", async () => {
    await mount(tree([A, B]));
    await start(A);
    // On a slow device the closing menu takes the focus more than once.
    for (let times = 0; times < 3; times++) {
      await act(async () => at(B).focus());
      await vi.waitFor(() => expect(document.activeElement).toBe(input()));
    }
    settle();
    vi.mocked(document.hasFocus).mockReturnValue(false);
    await act(async () => input().blur());
    expect(input()).not.toBeNull();
    expect(rename).not.toHaveBeenCalled();
  });

  it("leaves Enter to an input method that is composing", async () => {
    await mount(tree([A, B]));
    await start(A);
    await act(async () => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
      );
    });
    expect(input()).not.toBeNull();
  });

  it("uses the dialog where the listing can't be edited", async () => {
    await mount(tree([A, B]));
    await act(async () => ui.startRename(file("elsewhere.txt")));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Rename");
    expect(input()).toBeNull();
  });
});

it("selects pasted copies once they are listed", async () => {
  const copy = file("A (1).txt");
  const copying = vi.spyOn(operations, "copyItem").mockResolvedValue(copy.url);
  copyDriveItems(drive.client, [A]);
  const page = await mount(tree([A, B]));
  await act(async () => {
    document.dispatchEvent(
      Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
        clipboardData: null,
      }),
    );
  });
  await vi.waitFor(() => expect(copying).toHaveBeenCalled());
  copying.mockRestore();
  await page.render(tree([A, B, copy]));
  await vi.waitFor(() => expect(at(copy).getAttribute("aria-selected")).toBe("true"));
  expect(at(A).getAttribute("aria-selected")).toBe("false");
});

describe.each([
  ["Recent", RecentView],
  ["Search", SearchView],
])("%s and folders it can't read", (_name, View) => {
  const open = () => mount(h(DriveUiProvider, null, h(Fragment, null, h(Probe), h(View))));
  const serve = (failures: Record<string, unknown>) => {
    mocks.params = new URLSearchParams({ q: "a" });
    mocks.client.list.mockImplementation(async (url: string) => {
      if (failures[url]) throw failures[url];
      return url === ROOT ? [A, folder("private"), folder("broken")] : [];
    });
  };
  const Private = `${ROOT}private/`;
  const Broken = `${ROOT}broken/`;
  const note = () => document.querySelector('.drv-banner [role="status"]');

  // One refused folder used to replace the whole list with an error.
  it("lists the rest and names the folder that was refused", async () => {
    serve({ [Private]: new DriveError("forbidden", 403, Private) });
    await open();
    await vi.waitFor(() => expect(at(A)).not.toBeNull());
    expect(note()?.textContent).toBe(
      `You don't have access to "private", so its files aren't listed here.`,
    );
    expect(note()?.querySelector("button")).toBeNull();
  });

  it("offers to try again when reading failed", async () => {
    const failures: Record<string, unknown> = {
      [Private]: new DriveError("forbidden", 403, Private),
      [Broken]: new DriveError("failed", 503, Broken),
    };
    serve(failures);
    await open();
    await vi.waitFor(() =>
      expect(note()?.textContent).toContain(
        "2 folders couldn't be read, so their files aren't listed here.",
      ),
    );
    delete failures[Private];
    delete failures[Broken];
    await click(note()?.querySelector("button") as HTMLElement);
    await vi.waitFor(() => expect(note()).toBeNull());
    expect(at(A)).not.toBeNull();
  });

  it("still fails when Drive itself can't be read", async () => {
    serve({ [ROOT]: new DriveError("forbidden", 403, ROOT) });
    await open();
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expect(note()).toBeNull();
  });
});

describe("a message while items are copied, moved or deleted", () => {
  type Watch = { signal: AbortSignal; onProgress: (progress: object) => void };
  const told = () => mocks.toast.loading.mock.calls.map(([text]) => text);
  const cancel = () =>
    act(async () =>
      mocks.toast.loading.mock.calls.at(-1)?.[1].action.onClick({ preventDefault: () => {} }),
    );
  const work = (method: "copy" | "move") => {
    const started = deferred<Watch>();
    mocks.client[method].mockImplementation((_from, _to, _policy, options) => {
      started.resolve(options.watch);
      return new Promise((_resolve, reject) =>
        options.watch.signal.addEventListener("abort", () => reject(options.watch.signal.reason)),
      );
    });
    return started.promise;
  };
  const F = folder("trip");

  it("counts a folder's items and can be stopped", async () => {
    mocks.toast.loading.mockReturnValue("t1");
    mocks.client.list.mockResolvedValue([]);
    await mount(tree([F, folder("other")]));
    const started = work("move");
    let moving: Promise<unknown> | undefined;
    await act(async () => {
      moving = actions.move([F], `${ROOT}other/`);
    });
    const watch = await started;
    watch.onProgress({ done: 1, total: 3, removing: false });
    watch.onProgress({ done: 1, total: 3, removing: false });
    expect(told()).toEqual(["Moving trip…", "Moving trip… 1 of 3"]);
    await cancel();
    watch.onProgress({ done: 2, total: 3, removing: false });
    await act(async () => moving);
    expect(told().at(-1)).toBe("Moving trip: stopping…");
    expect(mocks.toast).toHaveBeenCalledWith("Nothing was moved");
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(mocks.toast.dismiss).toHaveBeenCalledWith("t1");
  });

  // The row is gone at once, so nothing said that a slow server was still being asked.
  it("says that a deletion or a restore is still going on, from its first request", async () => {
    mocks.toast.loading.mockReturnValue("t1");
    await mount(tree([A]));
    const asked = deferred<never>();
    mocks.client.stat.mockReturnValueOnce(asked.promise);
    const restoring = vi.spyOn(operations, "restoreItems").mockReturnValueOnce(asked.promise);
    vi.useFakeTimers();
    try {
      const entry = { url: `${ROOT}.trash/A.txt`, original: A.url, name: "A.txt" };
      const both = Promise.all([
        actions.trash([A]),
        actions.restore([entry as Parameters<typeof actions.restore>[0][number]]),
      ]);
      expect(told()).toEqual([]);
      await act(async () => vi.advanceTimersByTime(1000));
      expect(told()).toEqual(["Deleting A.txt…", "Restoring A.txt…"]);
      // Half of a restore is no state to stop in.
      expect(mocks.toast.loading.mock.calls.map(([, { action }]) => action?.label)).toEqual([
        "Cancel",
        undefined,
      ]);
      asked.reject(new Error("no"));
      await act(async () => void (await both));
      expect(mocks.toast.dismiss).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      restoring.mockRestore();
    }
  });

  it("stops a deletion while the server still hasn't answered", async () => {
    mocks.toast.loading.mockReturnValue("t1");
    await mount(tree([A]));
    mocks.client.stat.mockReturnValueOnce(new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const deleting = actions.trash([A]);
      await act(async () => vi.advanceTimersByTime(1000));
      expect(at(A)).toBeNull();
      await cancel();
      await act(async () => void (await deleting));
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.toast).toHaveBeenCalledWith("Nothing was deleted");
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(at(A)).not.toBeNull();
  });

  it("can't be stopped once originals are being removed", async () => {
    mocks.client.list.mockResolvedValue([]);
    await mount(tree([F]));
    const started = work("copy");
    let copying: Promise<unknown> | undefined;
    await act(async () => {
      copying = actions.makeCopy(F);
    });
    const watch = await started;
    watch.onProgress({ done: 3, total: 3, removing: true });
    expect(told().at(-1)).toBe("Copying trip: finishing…");
    expect(mocks.toast.loading.mock.calls.at(-1)?.[1].action).toBeUndefined();
    await act(async () =>
      mocks.toast.loading.mock.calls[0]?.[1].action.onClick({ preventDefault: () => {} }),
    );
    await act(async () => copying);
    expect(mocks.toast).toHaveBeenCalledWith("trip wasn't copied");
  });

  it("stays silent for a file that is done quickly", async () => {
    mocks.client.list.mockResolvedValue([]);
    mocks.client.copy.mockResolvedValue(undefined);
    await mount(tree([A]));
    await act(async () => void (await actions.makeCopy(A)));
    expect(mocks.toast.loading).not.toHaveBeenCalled();
    expect(mocks.toast.dismiss).not.toHaveBeenCalled();
  });
});
