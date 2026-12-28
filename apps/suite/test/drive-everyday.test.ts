// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** Everyday file work: boxes, copies between folders, names already taken, folder counts. */
import { expect, it, vi } from "vitest";
import { type DriveClient, DriveError, type DriveItem } from "../src/apps/drive/lib/client/client";
import {
  copyItem,
  isNameTaken,
  moveItems,
  renameItem,
  surveyTree,
} from "../src/apps/drive/lib/operations/operations";
import { withInboxShares } from "../src/apps/drive/lib/sharing/inbox-rows";
import {
  boxBetween,
  edgeScroll,
  marqueeSelection,
  touched,
} from "../src/apps/drive/lib/view/marquee";
import { initials } from "../src/apps/drive/lib/view/view";

const ROOT = "https://alice.example/drive/";
const file = (path: string, size = 1): DriveItem => ({
  url: ROOT + path,
  name: decodeURIComponent(path.split("/").filter(Boolean).at(-1) ?? ""),
  kind: path.endsWith("/") ? "folder" : "file",
  size,
});
const client = (listings: Record<string, DriveItem[]>, extra: Partial<DriveClient> = {}) =>
  ({ list: vi.fn(async (url: string) => listings[url] ?? []), ...extra }) as unknown as DriveClient;

it("a box drawn in any direction selects what it touches", () => {
  const rows = [0, 1, 2].map((n) => ({
    id: `r${n}`,
    box: { left: 0, right: 100, top: n * 50, bottom: n * 50 + 48 },
  }));
  const box = boxBetween({ x: 90, y: 120 }, { x: 40, y: 60 });
  expect(touched(box, rows)).toEqual(["r1", "r2"]);
  expect(marqueeSelection(["r0"], ["r1"], false)).toEqual(["r1"]);
  expect(marqueeSelection(["r0", "r1"], ["r1", "r2"], true)).toEqual(["r0", "r1", "r2"]);
});

it("scrolls only near an edge, faster further out", () => {
  expect(edgeScroll(300, 0, 600)).toBe(0);
  expect(edgeScroll(30, 0, 600)).toBeLessThan(0);
  expect(edgeScroll(700, 0, 600)).toBeGreaterThan(edgeScroll(570, 0, 600));
});

it("a copy keeps its name in another folder, or takes the next free one", async () => {
  const copy = vi.fn(async () => undefined);
  const pod = client({ [`${ROOT}Trips/`]: [file("Trips/a.txt")] }, { copy } as never);
  expect(await copyItem(pod, `${ROOT}a.txt`, `${ROOT}Trips/`)).toBe(`${ROOT}Trips/a%20(1).txt`);
  expect(await copyItem(pod, `${ROOT}b.txt`, `${ROOT}Trips/`)).toBe(`${ROOT}Trips/b.txt`);
  expect(await copyItem(pod, `${ROOT}b.txt`)).toBe(`${ROOT}Copy%20of%20b.txt`);
  // Every copy keeps its source's access.
  for (const call of copy.mock.calls as unknown[][])
    expect(call[2]).toEqual({ kind: "preserve-source" });
  await expect(copyItem(pod, `${ROOT}Trips/`, `${ROOT}Trips/Lisbon/`)).rejects.toThrow("conflict");
});

it("a taken name fails the move until the person keeps both", async () => {
  const taken = `${ROOT}Trips/a.txt`;
  const move = vi.fn(async (_from: string, to: string) => {
    if (to === taken) throw new DriveError("conflict", 412, to);
    return { url: to, etag: '"1"' };
  });
  const pod = client({ [`${ROOT}Trips/`]: [file("Trips/a.txt")] }, { move } as never);
  const first = await moveItems(pod, [`${ROOT}a.txt`], `${ROOT}Trips/`);
  expect(first.done).toEqual([]);
  expect(isNameTaken(first.failed[0]?.error, taken)).toBe(true);
  const second = await moveItems(pod, [`${ROOT}a.txt`], `${ROOT}Trips/`, { keepBoth: true });
  expect(second.done[0]?.to).toBe(`${ROOT}Trips/a%20(1).txt`);
  // A source changed since it was listed, or a folder into itself, is not a name clash.
  expect(isNameTaken(new DriveError("conflict", 412, `${ROOT}a.txt`), taken)).toBe(false);
  expect(isNameTaken(new DriveError("conflict", 409, `${ROOT}Trips/`), taken)).toBe(false);
});

it("a rename hands back what Undo needs", async () => {
  const identity = { url: `${ROOT}b.txt`, etag: '"2"' };
  const seen = vi.fn();
  const pod = client({}, { move: vi.fn(async () => identity) } as never);
  expect(await renameItem(pod, file("a.txt"), "b.txt", seen)).toBe(`${ROOT}b.txt`);
  expect(seen).toHaveBeenCalledWith(identity);
});

it("counts a folder's files and folders, and says when it stopped early", async () => {
  const pod = client({
    [ROOT]: [file("a.txt", 3), file("Trips/")],
    [`${ROOT}Trips/`]: [file("Trips/b.txt", 4)],
  });
  expect(await surveyTree(pod, ROOT)).toMatchObject({
    bytes: 7,
    files: 2,
    folders: 1,
    partial: false,
  });
  expect(await surveyTree(pod, ROOT, { maxContainers: 1 })).toMatchObject({
    files: 1,
    partial: true,
  });
});

it("counts sample files in a Drive folder but only uses space for the files you keep", async () => {
  const pod = client({
    [ROOT]: [file("mine.jpg", 10), file("Photos/")],
    [`${ROOT}Photos/`]: [file("Photos/free.jpg", 90_000), file("Photos/mine.jpg", 20)],
  });
  const samples = new Set([`${ROOT}Photos/free.jpg`]);
  expect(await surveyTree(pod, ROOT, { samples })).toMatchObject({
    bytes: 30,
    files: 3,
    folders: 1,
    partial: false,
  });
  // An ordinary pod, or a sample the person has replaced, counts the same name at full size.
  expect((await surveyTree(pod, ROOT)).bytes).toBe(90_030);
});

it("a shared row carries who the notification names and whether anything supports it", () => {
  const share = {
    url: "https://bob.example/pod/plan.ttl",
    name: "Plan",
    app: "docs",
    kind: "document",
    source: "inbox",
    announced: true,
    sharedBy: "https://carol.example/profile/card#me",
  } as const;
  expect(withInboxShares([], [{ ...share, fromAnotherPod: true }])[0]).toMatchObject({
    sharedBy: share.sharedBy,
    senderElsewhere: true,
  });
  expect(withInboxShares([], [share])[0]).not.toHaveProperty("senderElsewhere");
});

it("makes initials from any name", () => {
  expect(initials("Bob Meadow")).toBe("BM");
  expect(initials(" ana maria de souza ")).toBe("AS");
  expect(initials("bob.example")).toBe("B");
});
