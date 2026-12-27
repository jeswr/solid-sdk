// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** What Drive does to a document in a folder before it has looked up which document that is. */
import "./drive-ui-dom";
import { toast } from "@jeswr/suite-ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSolidDriveClient, type DriveItem } from "../src/apps/drive/lib/client/client";
import { listDocuments } from "../src/apps/drive/lib/documents/documents";
import {
  placeDocument,
  readShortcut,
  shortcutName,
} from "../src/apps/drive/lib/documents/shortcuts";
import { listTrash } from "../src/apps/drive/lib/operations/operations";
import {
  isUnplaced,
  loadTitles,
  placedRows,
  useTitledItems,
  withTitles,
} from "../src/apps/drive/state/documents";
import type { DriveContextValue } from "../src/apps/drive/state/drive-context";
import { leavingOf } from "../src/apps/drive/state/leaving";
import { DriveUiProvider, useDriveActions, useDriveUi } from "../src/apps/drive/state/ui";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { buildDemoStory } from "../src/lib/demo-pod/story";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("../src/apps/drive/state/drive-context", () => ({ useDrive: () => drive }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  usePathname: () => "/drive/my",
  useRouter: () => ({ push }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    warning: vi.fn(),
  }),
}));

const DRIVE = `${DEMO_ROOT}drive/`;
const BRIEF = `${DEMO_ROOT}docs/harbour-map-brief.ttl`;
let drive: DriveContextValue;
let actions: ReturnType<typeof useDriveActions>;
let ui: ReturnType<typeof useDriveUi>;
let prefs: { starred: string[] };
let refused: number | undefined;
/** The row as it is listed first, under the name of the file that points to the document. */
let row: DriveItem;
let unmount: () => Promise<void> | void;

const files = async () => (await drive.client.list(DRIVE)).map(({ url }) => url);
const titleOf = async (url: string) => {
  const { items } = await listDocuments(drive.client, (folder) => url.startsWith(folder));
  const found = items.filter((item) => item.url === url);
  await loadTitles(drive.client, found);
  return withTitles(drive.client, found)[0]?.name;
};

beforeEach(async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return refused && url.endsWith(".shortcut.ttl")
      ? new Response(null, { status: refused })
      : pod.fetch(input, init);
  };
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, webId: DEMO_WEBID, fetch });
  prefs = { starred: [] };
  drive = {
    client,
    driveRoot: DRIVE,
    session: { storageUrl: DEMO_ROOT, webId: DEMO_WEBID, fetch } as unknown as PodSession,
    prefs,
    updatePrefs: (change: (current: typeof prefs) => typeof prefs) => {
      prefs = change(prefs);
    },
    invalidate: vi.fn(),
  } as unknown as DriveContextValue;
  const { url } = await placeDocument(client, DRIVE, { url: BRIEF, title: "Harbour" });
  const file = (await client.list(DRIVE)).find((item) => item.url === url) as DriveItem;
  row = { ...file, name: shortcutName(url) };
  function Probe() {
    actions = useDriveActions();
    ui = useDriveUi();
    return null;
  }
  ({ unmount } = await mount(h(DriveUiProvider, null, h(Probe))));
});
afterEach(async () => {
  await unmount();
  leavingOf(drive.client).back([row.url, BRIEF]);
  refused = undefined;
  vi.clearAllMocks();
  localStorage.clear();
});

it("offers Share for the document itself when filing it in a shared folder, and waits for a choice", async () => {
  await act(async () => {
    await actions.place(
      [{ url: BRIEF, name: "Harbour Map brief", kind: "file", app: "docs" }],
      `${DRIVE}Lisbon/`,
    );
  });
  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      "2 other people can open Lisbon",
      expect.objectContaining({ action: expect.objectContaining({ label: "Share…" }) }),
    ),
  );
  expect(ui.dialog).toBeUndefined();
  const action = vi
    .mocked(toast)
    .mock.calls.find(([text]) => text === "2 other people can open Lisbon")?.[1]
    ?.action as unknown as {
    onClick: () => void;
  };
  await act(async () => action.onClick());
  expect(ui.dialog).toMatchObject({ kind: "share", item: { url: BRIEF } });
});

it("also warns when a new spreadsheet opens straight from the folder", async () => {
  await act(async () => {
    await actions.createDocument("sheets", `${DRIVE}Work/`);
  });
  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      "1 other person can open Work",
      expect.objectContaining({ description: expect.stringContaining("Share") }),
    ),
  );
});

// These used to reach the file: a rename took its ending away, and with it the document's place.
it("renames the document, and leaves the file that points to it where it is", async () => {
  const before = await files();
  await act(async () => {
    expect(await actions.rename(row, "Seed swap")).toBe(row.url);
  });
  expect(await titleOf(BRIEF)).toBe("Seed swap");
  expect(await files()).toEqual(before);
  expect(await readShortcut(drive.client, row.url)).toBe(BRIEF);
});

it("deletes the document", async () => {
  await act(async () => actions.trash([row]));
  expect((await listTrash(drive.client, DRIVE)).map(({ original }) => original)).toContain(BRIEF);
  expect(await files()).toContain(row.url);
});

it("calls a document by its new title as soon as it is renamed", async () => {
  await act(async () => {
    await actions.rename(row, "Seed swap");
    await actions.trash([row]);
  });
  expect(vi.mocked(toast).mock.calls.map(([message]) => message)).toContain("Deleted 'Seed swap'");
});

it("copies, stars and shares the document", async () => {
  await act(async () => {
    const copy = await actions.makeCopy(row);
    expect(copy).toMatch(/\.shortcut\.ttl$/);
    expect(await readShortcut(drive.client, copy as string)).not.toBe(BRIEF);
  });
  await act(async () => actions.toggleStar([row]));
  await vi.waitFor(() => expect(prefs.starred).toEqual([BRIEF]));
  await act(async () => actions.share(row));
  await vi.waitFor(() =>
    expect(ui.dialog).toMatchObject({ kind: "share", item: { url: BRIEF, app: "docs" } }),
  );
});

it("changes nothing when it can't be told what the document is", async () => {
  refused = 503;
  const before = await files();
  await act(async () => {
    expect(await actions.rename(row, "Seed swap")).toBeUndefined();
    await actions.trash([row]);
  });
  expect(toast.error).toHaveBeenCalledTimes(2);
  expect(toast.error).toHaveBeenCalledWith("Couldn't read Harbour. Try again in a moment.");
  expect(await files()).toEqual(before);
  // The listing is asked to look again.
  expect(drive.invalidate).toHaveBeenCalledWith(row.url);
  // Opening it used to show the file's own page.
  await act(async () => actions.open(row));
  await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(3));
  expect(push).not.toHaveBeenCalled();
  refused = undefined;
  expect(await titleOf(BRIEF)).not.toBe("Seed swap");
});

it("takes a file that stands for nothing as the file it is, and leaves other rows alone", async () => {
  const named = { ...row, name: "Harbour.shortcut.ttl" };
  expect(isUnplaced(row, DEMO_ROOT)).toBe(true);
  for (const other of [named, { ...row, target: BRIEF }, { url: DRIVE, name: "Drive" }])
    expect(isUnplaced(other as DriveItem, DEMO_ROOT)).toBe(false);
  expect(isUnplaced({ ...row, url: "https://bob.example/a.shortcut.ttl" }, DEMO_ROOT)).toBe(false);
  const [same, known] = await placedRows(drive.client, [named, row]);
  expect(same).toBe(named);
  expect(known).toMatchObject({ url: row.url, target: BRIEF, app: "docs" });
});

describe("a listing", () => {
  let listed: readonly DriveItem[] | undefined;
  const Listing = ({ items }: { items: readonly DriveItem[] }) => {
    listed = useTitledItems(items);
    return null;
  };
  const again = () => [{ ...row, name: "Harbour.shortcut.ttl" }];

  // One failed read used to list the file itself, and a change would then have reached it.
  it("keeps what it knew of a document that can't be read for a moment", async () => {
    const page = await mount(h(Listing, { items: again() }));
    await vi.waitFor(() => expect(listed?.[0]?.target).toBe(BRIEF));
    refused = 503;
    const read = vi.spyOn(drive.client, "readRdf");
    await page.render(h(Listing, { items: again() }));
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(listed?.[0]).toMatchObject({ target: BRIEF, app: "docs" });
    await page.unmount();
  });

  it("doesn't take one it has never read for a file until the storage says so", async () => {
    refused = 503;
    const page = await mount(h(Listing, { items: again() }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(listed?.[0]?.name).toBe("Harbour");
    expect(isUnplaced(listed?.[0] as DriveItem, DEMO_ROOT)).toBe(true);
    refused = 403;
    await page.render(h(Listing, { items: again() }));
    await vi.waitFor(() => expect(listed?.[0]?.name).toBe("Harbour.shortcut.ttl"));
    // And it stays one while the storage doesn't answer again.
    refused = 503;
    await page.render(h(Listing, { items: again() }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(listed?.[0]?.name).toBe("Harbour.shortcut.ttl");
    // Another file at that address is another matter.
    await page.render(h(Listing, { items: again().map((item) => ({ ...item, etag: '"new"' })) }));
    expect(listed?.[0]?.name).toBe("Harbour");
    await page.unmount();
  });
});
