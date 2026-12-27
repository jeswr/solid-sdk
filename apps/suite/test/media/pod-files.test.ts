// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it, vi } from "vitest";
import {
  GoalChanged,
  goalKey,
  mediaFiles,
  UnreadableGoals,
} from "../../src/apps/media/lib/pod-files";

const root = "https://pod.example/";
const jpeg = (bytes = 3) => new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
function setUp() {
  const storage = createMemoryStorage({ root, protocol: "solid" });
  const requirePrivate = vi.fn(async (_container: string, _created: boolean) => {});
  const requireMember = vi.fn(async (_url: string) => {});
  return {
    storage,
    requirePrivate,
    requireMember,
    files: mediaFiles(storage, requirePrivate, requireMember),
  };
}
it("keeps a cover in its own private folder and shows it without another read", async () => {
  const { storage, requirePrivate, files } = setUp();
  const read = vi.spyOn(storage, "read");
  const url = await files.saveCover(jpeg());
  expect(url).toMatch(/^https:\/\/pod\.example\/media\/covers\/[\w-]+\.jpg$/);
  expect(requirePrivate.mock.calls).toEqual([
    [`${root}media/`, true],
    [`${root}media/covers/`, true],
  ]);
  expect((await files.readImage(url)).size).toBe(3);
  expect(read).not.toHaveBeenCalled();
  expect(files.owns(url)).toBe(true);
  expect(files.owns("https://elsewhere.example/a.jpg")).toBe(false);
  expect(files.canStore).toBe(true);
  requirePrivate.mockClear();
  expect(await files.saveCover(new Blob(["x"], { type: "image/webp" }))).toMatch(/\.webp$/);
  expect(requirePrivate.mock.calls.map(([, created]) => created)).toEqual([false, false]);
});
it("stores nothing when the folder cannot be shown to be private", async () => {
  const { storage, files, requirePrivate } = setUp();
  requirePrivate.mockRejectedValue(new Error("shared"));
  const create = vi.spyOn(storage, "create");
  await expect(files.saveCover(jpeg())).rejects.toThrow("shared");
  expect(create.mock.calls.every(([, body]) => body === null)).toBe(true);
});
it("deletes only covers that it stored itself", async () => {
  const { storage, files } = setUp();
  const url = await files.saveCover(jpeg());
  const photo = await storage.create(root, jpeg(), { contentType: "image/jpeg", name: "a.jpg" });
  await files.removeCover(photo.url);
  expect((await files.readImage(photo.url)).type).toBe("image/jpeg");
  // Without a version there is no saying what would be deleted, so it stays.
  vi.spyOn(storage, "head").mockResolvedValueOnce({ etag: null } as never);
  await files.removeCover(url);
  expect((await files.readImage(url)).size).toBe(3);
  await files.removeCover(url);
  await expect(files.readImage(url)).rejects.toMatchObject({ code: "not-found" });
});
it("reads a picture once and never treats another kind of file as one", async () => {
  const { storage, files } = setUp();
  const photo = await storage.create(root, jpeg(), {
    contentType: "image/jpeg; q=1",
    name: "a.jpg",
  });
  const read = vi.spyOn(storage, "read");
  expect((await files.readImage(photo.url)).type).toBe("image/jpeg");
  await files.readImage(photo.url);
  expect(read).toHaveBeenCalledOnce();
  const svg = await storage.create(root, "<svg/>", { contentType: "image/svg+xml", name: "b" });
  await expect(files.readImage(svg.url)).rejects.toThrow("not a picture");
  // A failure is not kept.
  await expect(files.readImage(svg.url)).rejects.toThrow("not a picture");
  expect(read).toHaveBeenCalledTimes(3);
  read.mockResolvedValue({
    contentType: null,
    blob: async () => new Blob(["x"]),
  } as unknown as Awaited<ReturnType<StorageClient["read"]>>);
  await expect(files.readImage(`${root}c`)).rejects.toThrow("not a picture");
});
it("forgets the oldest pictures", async () => {
  const { storage, files } = setUp();
  const read = vi
    .spyOn(storage, "read")
    .mockImplementation(
      async () =>
        ({ contentType: "image/png", blob: async () => new Blob(["x"]) }) as unknown as Awaited<
          ReturnType<StorageClient["read"]>
        >,
    );
  for (let n = 0; n <= 60; n++) await files.readImage(`${root}${n}`);
  await files.readImage(`${root}60`);
  expect(read).toHaveBeenCalledTimes(61);
  await files.readImage(`${root}0`);
  expect(read).toHaveBeenCalledTimes(62);
});
it("keeps a goal for each year, changes them against the version it read, and clears them", async () => {
  const { storage, files } = setUp();
  expect(await files.goals()).toEqual({});
  expect(await files.saveGoal("2025", 12)).toEqual({ 2025: 12 });
  const write = vi.spyOn(storage, "write");
  expect(await files.saveGoal("2026", 24)).toEqual({ 2025: 12, 2026: 24 });
  expect(write.mock.calls[0]?.[2]?.ifMatch).toBeTruthy();
  expect(await files.saveGoal("2025", undefined)).toEqual({ 2026: 24 });
  expect(await files.goals()).toEqual({ 2026: 24 });
});
it("ignores goals that make no sense and passes on failures", async () => {
  const { storage, files } = setUp();
  await files.saveGoal("2026", 24);
  const url = `${root}media/settings/goals.json`;
  const put = async (text: string) =>
    storage.write(url, text, {
      contentType: "application/json",
      ifMatch: (await storage.head(url)).etag as string,
    });
  await put('{"2024":10,"2025":0,"2026":1.5,"2027":1000,"soon":3,"2024-book":6,"2024-song":6}');
  expect(await files.goals()).toEqual({ 2024: 10, "2024-book": 6 });
  await put("null");
  expect(await files.goals()).toEqual({});
  await put("7");
  expect(await files.goals()).toEqual({});
  const down = new StorageError("network", { url, method: "GET" });
  vi.spyOn(storage, "read").mockRejectedValue(down);
  await expect(files.goals()).rejects.toBe(down);
  vi.spyOn(storage, "head").mockRejectedValue(down);
  await expect(files.saveCover(jpeg())).rejects.toBe(down);
});
it("keeps the goal for one kind under a name of its own", () => {
  expect(goalKey(2026, "all")).toBe("2026");
  expect(goalKey(2026, "book")).toBe("2026-book");
});
// Saving one goal used to delete what a newer version of Media had put in the file.
it("leaves what it doesn't know in the goals file as it is", async () => {
  const { storage, files } = setUp();
  await files.saveGoal("2026", 24);
  const url = `${root}media/settings/goals.json`;
  await storage.write(url, '{"2025":5,"2026-song":6,"pages":{"2026":9000}}', {
    contentType: "application/json",
    ifMatch: (await storage.head(url)).etag as string,
  });
  expect(await files.saveGoal("2026", 30)).toEqual({ 2025: 5, 2026: 30 });
  expect(JSON.parse(await (await storage.read(url)).text())).toEqual({
    2025: 5,
    2026: 30,
    "2026-song": 6,
    pages: { 2026: 9000 },
  });
});

it("asks again for the goal that changed while editing, preserves other changes, and recognises lost replies", async () => {
  const { storage, files, requirePrivate, requireMember } = setUp();
  const other = mediaFiles(storage, requirePrivate, requireMember);
  expect(await files.goals()).toEqual({});
  await other.saveGoal("2025-book", 20);
  await other.saveGoal("2026", 30);
  await expect(files.saveGoal("2026", 40)).rejects.toBeInstanceOf(GoalChanged);
  await expect(files.saveGoal("2025-book", 10)).rejects.toBeInstanceOf(GoalChanged);
  expect(await other.goals()).toEqual({ "2025-book": 20, "2026": 30 });
  expect(await files.saveGoal("2026", 40)).toEqual({ "2025-book": 20, "2026": 40 });
  await other.goals();
  await other.saveGoal("2026", undefined);
  await expect(files.saveGoal("2026", 10)).rejects.toMatchObject({ goals: { "2025-book": 20 } });
  await other.saveGoal("2026", 10);
  const write = vi.spyOn(storage, "write");
  expect(await files.saveGoal("2026", 10)).toEqual({ "2025-book": 20, "2026": 10 });
  expect(write).not.toHaveBeenCalled();
});

it("leaves unrecognised, too large and unversioned settings alone", async () => {
  const { storage, files } = setUp();
  await files.saveGoal("2023", 5);
  const url = `${root}media/settings/goals.json`;
  const replace = async (body: string) =>
    storage.write(url, body, {
      contentType: "application/json",
      ifMatch: (await storage.head(url)).etag as string,
    });
  await replace("null");
  await expect(files.saveGoal("2024", 12)).rejects.toBeInstanceOf(UnreadableGoals);
  expect(await (await storage.read(url)).text()).toBe("null");
  await replace(JSON.stringify({ extra: "a".repeat(65520) }));
  await expect(files.saveGoal("2024", 12)).rejects.toBeInstanceOf(UnreadableGoals);
  await replace('{"2026":1}');
  const file = await storage.read(url);
  for (const etag of [null, "*", 'W/"weak"', '"first", "other"', '"first", *']) {
    vi.spyOn(storage, "read").mockResolvedValueOnce({
      ...file,
      etag,
      text: async () => '{"2026":1}',
    });
    await expect(files.saveGoal("2026", undefined)).rejects.toBeInstanceOf(UnreadableGoals);
  }
  expect(await files.goals()).toEqual({ "2026": 1 });
});

it("won't present a goal as private after its file or folder was shared", async () => {
  const { storage, files, requirePrivate, requireMember } = setUp();
  await files.saveGoal("2026", 40);
  const create = vi.spyOn(storage, "create");
  const write = vi.spyOn(storage, "write");
  for (const policy of ["folder", "file"]) {
    // A failed policy lookup isn't evidence that there's no goals file.
    const problem = new StorageError("not-found", { url: root, method: "GET" });
    if (policy === "folder") requirePrivate.mockResolvedValueOnce().mockRejectedValueOnce(problem);
    else requireMember.mockRejectedValueOnce(problem);
    await expect(files.goals()).rejects.toBe(problem);
  }
  expect(await files.goals()).toEqual({ 2026: 40 });
  expect(requirePrivate).toHaveBeenLastCalledWith(`${root}media/settings/`, false);
  expect(requireMember).toHaveBeenLastCalledWith(`${root}media/settings/goals.json`);
  expect(create).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it("checks both folders and the exact file before each goal write or removal, and retries each failure", async () => {
  const url = `${root}media/settings/goals.json`;
  for (const step of ["read", "media", "settings", "file", "write"]) {
    const { storage, files, requirePrivate, requireMember } = setUp();
    await files.goals();
    await files.saveGoal("2026", 40);
    const down = new Error(step);
    if (step === "read") vi.spyOn(storage, "read").mockRejectedValueOnce(down);
    if (step === "media") requirePrivate.mockRejectedValueOnce(down);
    if (step === "settings") requirePrivate.mockResolvedValueOnce().mockRejectedValueOnce(down);
    if (step === "file") requireMember.mockRejectedValueOnce(down);
    if (step === "write") vi.spyOn(storage, "write").mockRejectedValueOnce(down);
    await expect(files.saveGoal("2026", undefined)).rejects.toBe(down);
    expect(await (await storage.read(url)).text()).toBe('{"2026":40}');
    expect(await files.saveGoal("2026", undefined)).toEqual({});
    expect(requireMember).toHaveBeenLastCalledWith(url);
  }
});
it("doesn't create goals with a pre-existing reader or create a second file when the first write races", async () => {
  const { files, storage, requireMember } = setUp();
  const url = `${root}media/settings/goals.json`;
  requireMember.mockRejectedValueOnce(new Error("other reader"));
  await expect(files.saveGoal("2026", 5)).rejects.toThrow("other reader");
  await expect(storage.read(url)).rejects.toMatchObject({ code: "not-found" });
  requireMember.mockImplementationOnce(async () => {
    await storage.create(`${root}media/settings/`, '{"2026":6}', {
      contentType: "application/json",
      exactUrl: url,
    });
  });
  await expect(files.saveGoal("2026", 5)).rejects.toThrow();
  expect(await files.goals()).toEqual({ "2026": 6 });
});
