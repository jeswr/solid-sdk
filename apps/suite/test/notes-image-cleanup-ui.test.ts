// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { beforeEach, expect, it, vi } from "vitest";
import type {
  NoteImageCleanupPlan,
  NoteImageCleanupResult,
} from "../src/apps/notes/lib/image-cleanup";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  online: true,
  scan: vi.fn(),
  remove: vi.fn(),
  outbox: null as null | { outbox: { ready: Promise<void>; pending: () => unknown[] } },
}));
vi.mock("../src/shell/sync/outbox-session", () => ({ useOutboxSession: () => mocks.outbox }));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("../src/shell/sync/connection-state", () => ({
  useConnectionState: () => (mocks.online ? "online" : "offline"),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
  useRouter: () => ({ push: vi.fn() }),
}));
const { NotesSidebar } = await import("../src/apps/notes/components/sidebar");
const plan: NoteImageCleanupPlan = {
  images: [{ url: "https://pod.example/notes/media/bird.png", bytes: 2048, etag: '"v1"' }],
  totalBytes: 2048,
};
const text = () => document.body.textContent ?? "";
/** The closed dialog hands focus back a moment later, which would shut a menu opened before then. */
const closed = () => vi.waitFor(() => expect(document.activeElement).toBe(button("More")));
function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  expect(found, label).toBeDefined();
  return found as HTMLButtonElement;
}
async function open() {
  const trigger = button("More");
  await act(() => trigger.focus());
  await key(trigger, "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent?.trim() === "Clean up unused images",
  );
  await click(item as Element);
  return trigger;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.online = true;
  mocks.outbox = null;
  mocks.scan.mockReset().mockResolvedValue(plan);
  mocks.remove.mockReset().mockResolvedValue({ deleted: 1, kept: 0, failed: 0 });
  mocks.context = {
    session: { webId: "https://pod.example/profile/card#me", mode: "demo" },
    labels: [],
    persistLabels: vi.fn(),
    store: { imageCleanup: { scan: mocks.scan, delete: mocks.remove } },
  };
});

it("opens from maintenance actions, previews count and total size, then requires confirmation", async () => {
  await mount(h(NotesSidebar));
  const trigger = await open();
  expect(mocks.scan).toHaveBeenCalledOnce();
  expect(mocks.remove).not.toHaveBeenCalled();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  expect(dialog).not.toBeNull();
  const title = document.getElementById(dialog?.getAttribute("aria-labelledby") as string);
  expect(title?.textContent).toBe("Clean up unused images");
  expect(dialog?.getAttribute("aria-describedby")).toBeTruthy();
  expect(text()).toContain("1 unused image · 2 KB. Nothing has been deleted.");
  expect(text()).toContain("Deleting unused images can't be undone.");
  await vi.waitFor(() => expect(dialog?.contains(document.activeElement)).toBe(true));
  await click(button("Delete unused images"));
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(
    plan,
    expect.any(Function),
    expect.any(Function),
    expect.any(Function),
  );
  // No shell outbox session (demo): nothing is waiting.
  expect(await mocks.remove.mock.calls[0]?.[3]()).toEqual([]);
  expect(text()).toContain("Deleted 1 image. Kept 0 images. Failed 0 images.");
  await click(button("Close"));
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
});

it("cancels without deletion and rescans when reopened", async () => {
  await mount(h(NotesSidebar));
  await open();
  await key(document.querySelector('[role="dialog"]') as HTMLElement, "Escape");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(mocks.remove).not.toHaveBeenCalled();
  mocks.scan.mockResolvedValue({ images: [], totalBytes: 0 });
  await closed();
  await open();
  expect(text()).toContain("No unused images found.");
  expect(
    [...document.querySelectorAll("button")].some((b) => b.textContent === "Delete unused images"),
  ).toBe(false);
  await click(button("Scan again"));
  expect(mocks.scan).toHaveBeenCalledTimes(3);
});

it.each([
  "success",
  "failure",
])("ignores an older scan's %s after closing and retains the latest dry-run", async (outcome) => {
  const first = deferred<NoteImageCleanupPlan>();
  mocks.scan.mockReturnValueOnce(first.promise);
  await mount(h(NotesSidebar));
  await open();
  expect(text()).toContain("Checking every note and document in your pod…");
  expect(button("Scan again").disabled).toBe(true);
  await click(button("Close"));
  await closed();
  await open();
  await act(() => {
    if (outcome === "success") first.resolve({ images: [], totalBytes: 0 });
    else first.reject(new Error("Unreadable note"));
  });
  expect(text()).toContain("1 unused image");
});

it("shows a fail-closed read error and allows a new scan", async () => {
  mocks.scan.mockRejectedValueOnce(new Error("Unreadable note"));
  await mount(h(NotesSidebar));
  await open();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Nothing was deleted");
  expect(mocks.remove).not.toHaveBeenCalled();
  await click(button("Scan again"));
  expect(text()).toContain("1 unused image");
});

it("handles offline opening and reconnecting, and disables confirmation while offline", async () => {
  mocks.online = false;
  const ui = await mount(h(NotesSidebar));
  await open();
  expect(text()).toContain("You're offline. Reconnect");
  expect(mocks.scan).not.toHaveBeenCalled();
  expect(button("Scan again").disabled).toBe(true);
  mocks.online = true;
  await ui.render(h(NotesSidebar));
  expect(button("Scan again").disabled).toBe(false);
  await click(button("Scan again"));
  mocks.online = false;
  await ui.render(h(NotesSidebar));
  expect(button("Delete unused images").disabled).toBe(true);
  await click(button("Delete unused images"));
  expect(mocks.remove).not.toHaveBeenCalled();
});

it("names the recordings before an irreversible clean-up and keeps refusals visible", async () => {
  const voice = { url: "https://pod.example/notes/media/song.ogg", bytes: 1024, etag: '"v2"' };
  mocks.scan.mockResolvedValueOnce({ images: [...plan.images, voice], totalBytes: 3072 });
  mocks.remove.mockResolvedValueOnce({
    deleted: 1,
    kept: 0,
    failed: 1,
    stopped: "failed",
    denied: true,
  });
  await mount(h(NotesSidebar));
  await open();
  expect(text()).toContain("2 unused files · 3.1 KB.");
  expect(text()).toContain("This includes 1 recording.");
  const remove = button("Delete unused files");
  expect(document.getElementById(remove.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
    "Deleting unused files can't be undone.",
  );
  expect(mocks.remove).not.toHaveBeenCalled();
  await click(remove);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("You don't have access");
  expect(text()).toContain("Deleted 1 file. Kept 0 files. Failed 1 file.");
  mocks.scan.mockResolvedValueOnce({ images: [voice], totalBytes: 1024 });
  await click(button("Scan again"));
  expect(text()).toContain("1 unused recording · 1 KB.");
  expect(text()).toContain("Deleting unused recordings can't be undone.");
  await click(button("Delete unused recordings"));
  expect(text()).toContain("Deleted 1 recording. Kept 0 recordings. Failed 0 recordings.");
  mocks.scan.mockResolvedValueOnce({ images: [], totalBytes: 0, recent: 1, hasRecordings: true });
  await click(button("Scan again"));
  expect(text()).toContain(
    "No unused files found. 1 file added or changed in the last 30 days was kept.",
  );
  expect(text()).not.toContain("can't be undone");
});

it("reports a refused scan without offering deletion", async () => {
  mocks.scan.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { status: 403 }));
  await mount(h(NotesSidebar));
  await open();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("You don't have access");
  expect(text()).toContain("Nothing was deleted.");
  expect(text()).not.toContain("Delete unused");
  expect(mocks.remove).not.toHaveBeenCalled();
});

it("keeps confirmation busy until rechecks finish, then reports newly referenced images", async () => {
  const deleting = deferred<NoteImageCleanupResult>();
  mocks.remove.mockReturnValueOnce(deleting.promise);
  await mount(h(NotesSidebar));
  await open();
  await click(button("Delete unused images"));
  expect(text()).toContain("Rechecking notes and deleting");
  expect(button("Close").disabled).toBe(true);
  await key(document.querySelector('[role="dialog"]') as HTMLElement, "Escape");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(() => deleting.resolve({ deleted: 0, kept: 1, failed: 0 }));
  expect(text()).toContain("Deleted 0 images. Kept 1 image. Failed 0 images.");
});

it("reports a failed rescan as deleting nothing and allows a fresh preview", async () => {
  mocks.remove.mockRejectedValueOnce(new Error("Unreadable note"));
  await mount(h(NotesSidebar));
  await open();
  await click(button("Delete unused images"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Nothing was deleted");
  expect(
    [...document.querySelectorAll("button")].some((b) => b.textContent === "Delete unused images"),
  ).toBe(false);
  await click(button("Scan again"));
  expect(mocks.scan).toHaveBeenCalledTimes(2);
});

it("reports partial deletion counts after failure and requires a fresh preview for retry", async () => {
  mocks.remove.mockResolvedValueOnce({ deleted: 2, kept: 1, failed: 1, stopped: "failed" });
  await mount(h(NotesSidebar));
  await open();
  await click(button("Delete unused images"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Cleanup stopped");
  expect(text()).toContain("Deleted 2 images. Kept 1 image. Failed 1 image.");
  expect(text()).toContain("Scan again to check what remains");
  expect(
    [...document.querySelectorAll("button")].some((b) => b.textContent === "Delete unused images"),
  ).toBe(false);
  await click(button("Scan again"));
  expect(mocks.scan).toHaveBeenCalledTimes(2);
});

it("stops clean-up on a session change and hides late results", async () => {
  let active = true;
  Object.assign(mocks.context.session as object, { active: () => active });
  const deleting = deferred<NoteImageCleanupResult>();
  mocks.remove.mockReturnValueOnce(deleting.promise);
  await mount(h(NotesSidebar));
  await open();
  await click(button("Delete unused images"));
  const canContinue = mocks.remove.mock.calls[0]?.[1] as () => boolean;
  expect(canContinue()).toBe(true);
  active = false;
  expect(canContinue()).toBe(false);
  await act(() => deleting.resolve({ deleted: 1, kept: 0, failed: 0 }));
  expect(text()).not.toContain("Deleted 1 image");
});

it("does not offer a clean-up plan after switching accounts", async () => {
  let active = true;
  Object.assign(mocks.context.session as object, { active: () => active });
  const reading = deferred<NoteImageCleanupPlan>();
  mocks.scan.mockReturnValueOnce(reading.promise);
  await mount(h(NotesSidebar));
  await open();
  active = false;
  await act(() => reading.resolve(plan));
  expect(text()).not.toContain("Delete unused images");
});

it("uses current connectivity during deletion and keeps partial counts visible offline", async () => {
  const deleting = deferred<NoteImageCleanupResult>();
  mocks.remove.mockReturnValueOnce(deleting.promise);
  const ui = await mount(h(NotesSidebar));
  await open();
  await click(button("Delete unused images"));
  const isOnline = mocks.remove.mock.calls[0]?.[1] as () => boolean;
  expect(isOnline()).toBe(true);
  mocks.online = false;
  await ui.render(h(NotesSidebar));
  expect(isOnline()).toBe(false);
  await act(() => deleting.resolve({ deleted: 1, kept: 0, failed: 0, stopped: "offline" }));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("after going offline");
  expect(text()).toContain("Deleted 1 image. Kept 0 images. Failed 0 images.");
  expect(button("Close").disabled).toBe(false);
  expect(button("Scan again").disabled).toBe(true);
  mocks.online = true;
  await ui.render(h(NotesSidebar));
  expect(text()).toContain("Deleted 1 image. Kept 0 images. Failed 0 images.");
  await click(button("Scan again"));
  expect(mocks.scan).toHaveBeenCalledTimes(2);
});

it("reports images kept because the storage gives them no version tag", async () => {
  mocks.scan.mockResolvedValueOnce({ ...plan, unversioned: 1 });
  await mount(h(NotesSidebar));
  await open();
  expect(text()).toContain(
    "1 unused image was kept because your storage gives it no version tag, so deleting it here isn't safe.",
  );
  mocks.scan.mockResolvedValueOnce({ images: [], totalBytes: 0, unversioned: 3 });
  await click(button("Scan again"));
  expect(text()).toContain(
    "No unused images found. 3 unused images were kept because your storage gives them no version tag, so deleting them here isn't safe.",
  );
});

it("says why images added in the last month were kept, and surfaces the cause of a blocked scan", async () => {
  mocks.scan.mockResolvedValueOnce({ ...plan, recent: 2 });
  await mount(h(NotesSidebar));
  await open();
  expect(text()).toContain("2 images added or changed in the last 30 days were kept.");
  const { ImageCleanupBlockedError } = await import("../src/apps/notes/lib/image-cleanup");
  mocks.scan.mockRejectedValueOnce(
    new ImageCleanupBlockedError("A note could not be read. Check or remove notes/stray.txt."),
  );
  await click(button("Scan again"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("notes/stray.txt");
});

it("passes the shell outbox's waiting changes to the scan (sst-3nlb)", async () => {
  const item = { op: "write", url: "https://pod.example/notes/a.ttl" };
  mocks.outbox = { outbox: { ready: Promise.resolve(), pending: () => [item] } };
  await mount(h(NotesSidebar));
  await open();
  expect(await mocks.scan.mock.calls.at(-1)?.[1]()).toEqual([item]);
});

it("blocks a signed-in account whose outbox session has not opened (M3)", async () => {
  mocks.context = {
    ...mocks.context,
    session: { webId: "https://pod.example/profile/card#me", mode: "solid" },
  };
  await mount(h(NotesSidebar));
  await open();
  await expect(mocks.scan.mock.calls.at(-1)?.[1]()).rejects.toMatchObject({
    name: "ImageCleanupBlockedError",
  });
});
