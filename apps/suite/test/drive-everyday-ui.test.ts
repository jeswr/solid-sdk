// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** Stepping through previews, deleting the focused row, files on their way, and an empty Trash. */
import { Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveClient } from "../src/apps/drive/lib/client/client";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  client: { list: vi.fn(), stat: vi.fn(), read: vi.fn(), readRdf: vi.fn(), move: vi.fn() },
  push: vi.fn(),
  history: undefined as { push: (entry: object) => string } | undefined,
  toast: Object.assign(vi.fn(), {
    loading: vi.fn(),
    dismiss: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  usePathname: () => "/drive/my",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/shell/undo/provider", () => ({ useOptionalUndo: () => mocks.history ?? null }));
vi.mock("../src/apps/drive/state/drive-context", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useDrive: () => drive,
}));

import { DriveDialogs } from "../src/apps/drive/components/dialogs";
import { type BrowserItem, FileBrowser } from "../src/apps/drive/components/file-browser";
import { PreviewDialog } from "../src/apps/drive/components/preview";
import { TrashView } from "../src/apps/drive/components/views";
import * as operations from "../src/apps/drive/lib/operations/operations";
import { leavingOf } from "../src/apps/drive/state/leaving";
import { DriveUiProvider, useDriveActions, useDriveUi } from "../src/apps/drive/state/ui";
import type { UploadTask } from "../src/apps/drive/state/uploads";

const ROOT = "https://pod.example/drive/";
const file = (name: string): BrowserItem => ({
  url: `${ROOT}${name}`,
  name,
  kind: "file",
  contentType: "application/octet-stream",
  size: 4,
  etag: '"v1"',
  modified: new Date("2026-12-01T10:00:00Z"),
});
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
  uploads: { tasks: [] as UploadTask[], enqueue: vi.fn() },
  session: {
    mode: "demo",
    webId: "https://pod.example/profile#me",
    storageUrl: "https://pod.example/",
    fetch: vi.fn<typeof globalThis.fetch>(),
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
const A = file("A.bin");
const B = file("B.bin");
const C = file("C.bin");
const tree = (items: readonly BrowserItem[]) =>
  h(
    DriveUiProvider,
    null,
    h(
      Fragment,
      null,
      h(Probe),
      h(PreviewDialog),
      h(FileBrowser, {
        title: "My Drive",
        items,
        folder: ROOT,
        columns: ["modified", "size"],
        empty: { title: "Empty", icon: null },
      }),
    ),
  );
const at = (item: BrowserItem) => document.querySelector(`[data-url="${item.url}"]`) as HTMLElement;
const trash = vi.spyOn(operations, "trashItems");
const restore = vi.spyOn(operations, "restoreItems");
const upload = (name: string, change: Partial<UploadTask> = {}): UploadTask => ({
  id: name,
  name,
  folder: ROOT,
  size: 4,
  status: "uploading",
  ...change,
});

beforeEach(() => {
  mocks.client.stat.mockImplementation(async (url: string) =>
    [A, B, C].find((item) => item.url === url),
  );
  trash.mockImplementation(async (_client, _root, items) => ({
    done: items.map((item) => ({
      url: `${ROOT}.trash/1/${item.name}`,
      original: item.url,
      name: item.name,
      trashedAt: new Date(),
    })),
    failed: [],
  }));
});
afterEach(() => {
  // The next test has the same files again.
  leavingOf(drive.client).back([A, B, C].map(({ url }) => url));
  drive.uploads.tasks = [];
  drive.prefs.view = "list";
  mocks.history = undefined;
  vi.clearAllMocks();
});

describe("stepping through a preview", () => {
  const status = () =>
    [...document.querySelectorAll('.drv-preview-dialog [role="status"]')]
      .map((node) => node.textContent)
      .join("");
  const open = async () => {
    const page = await mount(tree([A, B, C]));
    await act(async () => ui.setPreview({ items: [A, B, C], index: 0, activationId: "one" }));
    return page;
  };

  // Only the dialog's name changed, which nothing reads out.
  it("says which file it is and where in the list", async () => {
    await open();
    expect(status()).not.toContain("A.bin");
    await key(document.body, "ArrowRight");
    expect(status()).toContain("B.bin, file 2 of 3");
    await key(document.body, "ArrowLeft");
    expect(status()).toContain("A.bin, file 1 of 3");
  });

  // Every button used to keep the arrow keys, though none has a use for them.
  it("goes on from a button, but not from a field or another dialog", async () => {
    await open();
    const button = (label: string) =>
      document.querySelector(`.drv-preview-dialog [aria-label="${label}"]`) as HTMLElement;
    button("Download").focus();
    await key(button("Download"), "ArrowRight");
    expect(ui.preview?.index).toBe(1);
    for (const [tag, role] of [
      ["input", ""],
      ["div", "slider"],
      ["div", "alertdialog"],
    ] as const) {
      const other = document.createElement(tag);
      if (role) other.setAttribute("role", role);
      const inside = other.appendChild(document.createElement("button"));
      document.body.append(other);
      await key(role === "alertdialog" ? inside : other, "ArrowRight");
      expect(ui.preview?.index).toBe(1);
      other.remove();
    }
  });

  it("keeps the keyboard in the preview at the last file", async () => {
    await open();
    for (const index of [1, 2]) {
      const next = document.querySelector('[aria-label="Next file"]') as HTMLElement;
      next.focus();
      await click(next);
      expect(ui.preview?.index).toBe(index);
    }
    await vi.waitFor(() =>
      expect(document.querySelector(".drv-preview-dialog")?.contains(document.activeElement)).toBe(
        true,
      ),
    );
  });

  it("names the star for what pressing it does, without a pressed state that says the opposite", async () => {
    await open();
    const star = document.querySelector('.drv-preview-dialog [aria-label="Star"]');
    expect(star?.hasAttribute("aria-pressed")).toBe(false);
  });
});

describe("deleting", () => {
  // The focused row answered to F2, M and S, but not to Delete.
  it("takes the focused row when nothing is selected", async () => {
    await mount(tree([A, B]));
    at(B).focus();
    await key(at(B), "Backspace");
    expect(trash).not.toHaveBeenCalled();
    await key(at(B), "Delete");
    await vi.waitFor(() => expect(trash).toHaveBeenCalled());
    expect(trash.mock.calls[0]?.[2]).toEqual([expect.objectContaining({ url: B.url })]);
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalled());
  });

  // On a real server the row stayed for many seconds, as if the key had done nothing.
  it("takes the row away at once, moves on to the next, and brings it back if that fails", async () => {
    const answer = deferred<Awaited<ReturnType<typeof operations.trashItems>>>();
    trash.mockImplementationOnce(() => answer.promise);
    await mount(tree([A, B, C]));
    at(B).focus();
    await key(at(B), "Delete");
    expect(at(B)).toBeNull();
    expect(at(C).contains(document.activeElement)).toBe(true);
    await act(async () =>
      answer.resolve({ done: [], failed: [{ url: B.url, error: new Error("offline") }] }),
    );
    await vi.waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
    await act(async () => {});
    expect(at(B)).not.toBeNull();
  });

  const ctrlClick = (item: BrowserItem) =>
    act(async () => {
      at(item).focus();
      at(item).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    });
  const deleted = () => trash.mock.calls.map(([, , items]) => items.map(({ name }) => name));

  // The file that had just been left out of the selection went, and the selected one stayed.
  it.each([
    "Delete",
    "Backspace",
  ])("%s takes the selected files when the focused one is not selected", async (name) => {
    await mount(tree([A, B, C]));
    for (const item of [A, B, B]) await ctrlClick(item);
    expect(document.activeElement).toBe(at(B));
    await key(at(B), name);
    await vi.waitFor(() => expect(trash).toHaveBeenCalled());
    expect(deleted()).toEqual([["A.bin"]]);
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalled());
  });

  // The next file has the focus once the first is gone, so a key held down took that one too.
  it.each(["Delete", "Backspace"])("happens once while %s is held down", async (name) => {
    const page = await mount(tree([A, B, C]));
    await click(at(A));
    at(A).focus();
    await key(at(A), name);
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    await page.render(tree([B, C]));
    at(B).focus();
    const held = new KeyboardEvent("keydown", {
      key: name,
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      at(B).dispatchEvent(held);
    });
    expect(deleted()).toEqual([["A.bin"]]);
    // Nor does it go up to the folder above.
    expect(held.defaultPrevented).toBe(true);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  // Ctrl+Z did nothing: the change never reached the shell's list of what can be undone.
  it("can be undone from the shell's history, which fails when something didn't come back", async () => {
    const push = vi.fn((_entry: object) => "1");
    mocks.history = { push };
    await mount(tree([A, B]));
    at(A).focus();
    await key(at(A), "Delete");
    await vi.waitFor(() => expect(push).toHaveBeenCalled());
    const entry = push.mock.calls[0]?.[0] as { label: string; undo: () => Promise<void> };
    expect(entry.label).toBe("Deleted 'A.bin'");
    expect(mocks.toast).not.toHaveBeenCalled();
    restore.mockImplementationOnce(async (_client, _root, entries) => ({
      done: entries.map((item) => ({ entry: item, url: item.original, renamed: false })),
      failed: [],
    }));
    await act(async () => entry.undo());
    // The shell says "Undone" itself.
    expect(mocks.toast.success).not.toHaveBeenCalled();
    restore.mockImplementationOnce(async (_client, _root, entries) => ({
      done: [],
      failed: entries.map((item) => ({ url: item.url, error: new Error("offline") })),
    }));
    await act(async () => expect(entry.undo()).rejects.toThrow("put back"));
  });
});

describe("stopping", () => {
  const stopped = () => new DOMException("Stopped", "AbortError");
  const said = () => mocks.toast.mock.calls.map(([text]) => text);

  // Each item that was left alone used to have a message of its own.
  it("says in one message what was and wasn't deleted", async () => {
    await mount(tree([A, B, C]));
    trash.mockImplementationOnce(async () => ({
      done: [],
      failed: [{ url: A.url, error: stopped() }],
    }));
    await act(async () => void (await actions.trash([A])));
    expect(said()).toEqual(["A.bin wasn't deleted"]);
    trash.mockImplementationOnce(async () => ({
      done: [],
      failed: [A, B].map(({ url }) => ({ url, error: stopped() })),
    }));
    await act(async () => void (await actions.trash([A, B])));
    expect(said().slice(1)).toEqual(["2 items weren't deleted"]);
    trash.mockImplementationOnce(async () => ({
      done: [
        { url: `${ROOT}.trash/1/A.bin`, original: A.url, name: "A.bin", trashedAt: new Date() },
      ],
      failed: [B, C].map(({ url }) => ({ url, error: stopped() })),
    }));
    await act(async () => void (await actions.trash([A, B, C])));
    expect(said().slice(2)).toEqual(["Deleted 'A.bin'. 2 items weren't deleted"]);
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  // The items left behind weren't mentioned at all.
  it("says how many items a move left behind, and stops it at the next one", async () => {
    await mount(tree([A, B]));
    let signal: AbortSignal | undefined;
    const move = vi.spyOn(operations, "moveItems").mockImplementation(async (...args) => {
      signal = args[3]?.signal;
      const cancel = mocks.toast.loading.mock.calls.at(-1)?.[1].action;
      cancel.onClick({ preventDefault: vi.fn() });
      const to = `${ROOT}Trip/A.bin`;
      return {
        done: [{ from: A.url, to, identity: { url: to, etag: '"v2"' } }],
        failed: [{ url: B.url, error: stopped() }],
      };
    });
    await act(async () => void (await actions.move([A, B], `${ROOT}Trip/`)));
    move.mockRestore();
    expect(signal?.aborted).toBe(true);
    expect(mocks.toast.success.mock.calls[0]?.[0]).toBe("Moved A.bin to Trip. 1 item wasn't moved");
  });
});

describe("opening a folder", () => {
  const listing = () => document.querySelector("[data-drive-listing]") as HTMLElement;
  const named = () => [listing().getAttribute("role"), listing().getAttribute("aria-label")];

  // It took focus with neither a role nor a name, so a screen reader had nothing to say.
  it("names the listing while the listing itself has focus, and leaves the rest to the grid", async () => {
    await mount(tree([A, B]));
    expect(named()).toEqual([null, null]);
    await act(async () => listing().focus());
    expect(named()).toEqual(["group", "My Drive"]);
    await act(async () => at(A).focus());
    expect(named()).toEqual([null, null]);
  });

  it("gives the listing the name of the folder opened next", async () => {
    const show = (title: string) =>
      h(
        DriveUiProvider,
        null,
        h(FileBrowser, {
          title,
          items: [],
          folder: ROOT,
          columns: [],
          empty: { title: "Empty", icon: null },
        }),
      );
    const page = await mount(show("Work"));
    await act(async () => listing().focus());
    await page.render(show("Trip"));
    expect(named()).toEqual(["group", "Trip"]);
  });
});

describe("files on their way", () => {
  const coming = (name: string) =>
    [...document.querySelectorAll<HTMLElement>("[data-uploading]")].find((node) =>
      node.textContent?.includes(name),
    );

  // A server lists a file from its first byte, and it opened empty.
  it.each(["list", "grid"])("are shown in the %s and can't be opened or selected", async (view) => {
    drive.prefs.view = view;
    drive.uploads.tasks = [
      upload("B.bin"),
      upload("new file.bin", { status: "queued" }),
      upload("deep.bin", { folder: `${ROOT}Trip/2026/` }),
      upload("elsewhere.bin", { folder: "https://pod.example/photos/" }),
      upload("A.bin", { choice: "keep-both" }),
      upload("bad\u0000name", { name: "." }),
    ];
    const page = await mount(tree([A, B]));
    expect(at(A)).not.toBeNull();
    // The one being replaced is not offered under its old address meanwhile.
    expect(at(B)).toBeNull();
    for (const name of ["B.bin", "new file.bin", "Trip"]) {
      const row = coming(name) as HTMLElement;
      expect(row.getAttribute("aria-busy")).toBe("true");
      expect(row.textContent).toContain("Uploading…");
      expect(row.querySelector("button")).toBeNull();
      await click(row);
      row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    }
    expect(coming("elsewhere")).toBeUndefined();
    expect(ui.preview).toBeUndefined();
    await act(async () => at(A).focus());
    const all = { key: "a", ctrlKey: true, bubbles: true, cancelable: true };
    await act(async () => at(A).dispatchEvent(new KeyboardEvent("keydown", all)));
    await key(at(A), "Delete");
    expect(trash.mock.calls[0]?.[2].map((item) => item.url)).toEqual([A.url]);

    // Stored: the row stays until the list that was read afterwards has it.
    drive.uploads.tasks = [upload("B.bin", { status: "done" })];
    const same = [A, B];
    await page.render(tree(same));
    expect(at(B)).not.toBeNull();
    expect(coming("B.bin")).toBeUndefined();
  });

  it("stay between the last byte and the list that has them, and no longer", async () => {
    const before = [A];
    drive.uploads.tasks = [upload("B.bin")];
    const page = await mount(tree(before));
    drive.uploads.tasks = [upload("B.bin", { status: "done" })];
    await page.render(tree(before));
    expect(coming("B.bin")).toBeDefined();
    await page.render(tree([A, B]));
    expect(at(B)).not.toBeNull();
    // Deleted later, while the upload is still in the dock: it doesn't come back.
    await page.render(tree([A]));
    expect(coming("B.bin")).toBeUndefined();
  });
});

describe("moving", () => {
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  const button = (name: string) =>
    [...dialog().querySelectorAll("button")].find((node) => node.textContent?.trim() === name);
  const type = async (value: string) => {
    const input = dialog().querySelector("input") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  };

  // The folder had to be made before, from another menu, and the move started again.
  it("makes the folder it goes to, without leaving the dialog", async () => {
    const made = `${ROOT}Trip/`;
    const create = vi.spyOn(operations, "createFolder").mockResolvedValue(made);
    mocks.client.list.mockResolvedValue([]);
    await mount(h(DriveUiProvider, null, h(Fragment, null, h(Probe), h(DriveDialogs))));
    await act(async () => ui.openDialog({ kind: "move", items: [A] }));
    // It opens where the file is, which isn't a mistake of the person's.
    const hint = dialog().querySelector('[role="status"]');
    expect(hint?.textContent).toBe("It's in this folder now. Choose another.");
    expect(hint?.className).not.toContain("error");
    expect(button("Move")?.disabled).toBe(true);

    await click(button("New folder") as HTMLElement);
    await type("a/b");
    expect(create).not.toHaveBeenCalled();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBeTruthy();
    mocks.client.list.mockResolvedValue([{ url: made, name: "Trip", kind: "folder" }]);
    await type("Trip");
    expect(create.mock.calls[0]?.slice(1, 3)).toEqual([ROOT, "Trip"]);
    await vi.waitFor(() =>
      expect(dialog().querySelector(`[data-node="${made}"]`)?.getAttribute("aria-selected")).toBe(
        "true",
      ),
    );
    expect(button("Move")?.disabled).toBe(false);
  });

  it("Escape closes the name's field, not the dialog", async () => {
    mocks.client.list.mockResolvedValue([]);
    await mount(h(DriveUiProvider, null, h(Fragment, null, h(Probe), h(DriveDialogs))));
    await act(async () => ui.openDialog({ kind: "move", items: [A, B] }));
    expect(dialog().textContent).toContain("They're in this folder now.");
    await click(button("New folder") as HTMLElement);
    await key(dialog().querySelector("input") as HTMLElement, "Escape");
    expect(dialog().querySelector("form")).toBeNull();
    expect(button("New folder")).toBeDefined();
  });
});

describe("Trash", () => {
  const list = vi.spyOn(operations, "listTrash");
  const page = () => mount(h(DriveUiProvider, null, h(TrashView)));
  const empty = () =>
    [...document.querySelectorAll("button")].find((node) => node.textContent === "Empty trash");

  it("offers only the remaining deletion for a board being deleted for ever", async () => {
    const plan = {
      trashedAt: new Date(),
      url: `${ROOT}.trash/1/plan.ttl`,
      original: "https://pod.example/whiteboards/plan.ttl",
      name: "Archive",
    };
    list.mockResolvedValueOnce([
      { ...plan, status: "deleting" },
      { ...plan, url: `${ROOT}.trash/2/notes`, original: `${ROOT}notes`, name: "Notes" },
    ]);
    const { host } = await page();
    const control = (name: string) => host.querySelector(`[aria-label="${name}"]`) as HTMLElement;
    const toolbar = control("Trash actions");
    expect(host.querySelector('[role="note"]')?.textContent).toContain("Deletion incomplete");
    expect(control("Restore: Archive")).toBeNull();
    expect(control("Delete for ever: Archive")).toBeTruthy();
    expect(control("Restore: Notes")).toBeTruthy();
    await click(control("Select Archive"));
    expect(toolbar.textContent).not.toContain("Restore");
    expect(toolbar.textContent).toContain("Delete for ever");
    await click(control("Select Notes"));
    expect(toolbar.textContent).not.toContain("Restore");
    await click(control("Select Archive"));
    expect(toolbar.textContent).toContain("Restore");
  });

  it("shows the suite's empty card, without a red button that can do nothing", async () => {
    const loaded = deferred<[]>();
    list.mockReturnValueOnce(loaded.promise);
    await page();
    expect(empty()).toBeUndefined();
    await act(async () => loaded.resolve([]));
    expect(document.querySelector("h2")?.textContent).toBe("Trash is empty");
    expect(document.querySelector('a[href="/drive/my"]')?.textContent).toBe("Go to My Drive");
    expect(empty()).toBeUndefined();
  });

  it("shows a folder as a folder", async () => {
    const entry = { trashedAt: new Date(), url: `${ROOT}.trash/1/x` };
    list.mockResolvedValueOnce([
      { ...entry, original: `${ROOT}Trip/`, name: "Trip" },
      { ...entry, url: `${ROOT}.trash/2/x`, original: `${ROOT}a.txt`, name: "a.txt" },
    ]);
    await page();
    const icon = (name: string) =>
      [...document.querySelectorAll("tr")]
        .find((row) => row.textContent?.includes(name))
        ?.querySelector(".drv-cell-name > :first-child")?.outerHTML;
    expect(icon("Trip")).toBeDefined();
    expect(icon("Trip")).toMatch(/folder/i);
    expect(icon("a.txt")).not.toMatch(/folder/i);
    expect(empty()).toBeDefined();
  });
});
