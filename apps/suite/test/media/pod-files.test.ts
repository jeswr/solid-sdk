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
it("checks the exact private destination before uploading a picture", async () => {
  const { storage, files, requireMember } = setUp();
  const create = vi.spyOn(storage, "create");
  requireMember.mockRejectedValueOnce(new Error("shared"));
  await expect(files.saveCover(jpeg())).rejects.toThrow("shared");
  expect(create.mock.calls.every(([, picture]) => picture === null)).toBe(true);
  const url = await files.saveCover(jpeg());
  expect(requireMember).toHaveBeenLastCalledWith(url);
  expect(create.mock.calls.at(-1)?.[2]?.exactUrl).toBe(url);
});
it("does not delete a replacement or another file kept beside the covers", async () => {
  const { storage, files } = setUp();
  const url = await files.saveCover(jpeg());
  await storage.write(url, jpeg(7), {
    contentType: "image/jpeg",
    ifMatch: (await storage.head(url)).etag as string,
  });
  const { url: other } = await storage.create(`${root}media/covers/`, jpeg(8), {
    contentType: "image/jpeg",
    name: "other.jpg",
  });
  await files.readImage(other);
  const remove = vi.spyOn(storage, "delete");
  await files.removeCover(url);
  await files.removeCover(other);
  expect(remove).not.toHaveBeenCalled();
  expect((await (await storage.read(url)).blob()).size).toBe(7);
  expect((await (await storage.read(other)).blob()).size).toBe(8);
});
it("keeps the selected cover version through failed HEAD, failed DELETE and a racing replacement", async () => {
  const { storage, files } = setUp();
  const url = await files.saveCover(jpeg());
  const version = (await storage.head(url)).etag as string;
  vi.spyOn(storage, "head").mockRejectedValueOnce(new Error("offline"));
  await expect(files.removeCover(url)).rejects.toThrow("offline");
  const drop = storage.delete.bind(storage);
  vi.spyOn(storage, "delete")
    .mockRejectedValueOnce(new Error("denied"))
    .mockImplementationOnce(async (...args) => {
      await storage.write(url, jpeg(9), { contentType: "image/jpeg", ifMatch: version });
      return drop(...args);
    });
  await expect(files.removeCover(url)).rejects.toThrow("denied");
  await expect(files.removeCover(url)).rejects.toMatchObject({ code: "precondition-failed" });
  await files.removeCover(url);
  expect((await (await storage.read(url)).blob()).size).toBe(9);
});
it("evicts older uploads just like older downloads and leaves unseen files alone", async () => {
  const { storage, files } = setUp();
  const url = await files.saveCover(jpeg());
  for (let i = 0; i < 60; i++) await files.saveCover(jpeg());
  const remove = vi.spyOn(storage, "delete");
  await files.removeCover(url);
  expect(remove).not.toHaveBeenCalled();
  const read = vi.spyOn(storage, "read");
  expect((await files.readImage(url)).size).toBe(3);
  expect(read).toHaveBeenCalledOnce();
});
it("limits uploads and keeps a newer image read even when a previous read fails after eviction", async () => {
  const { storage, files } = setUp();
  await expect(files.saveCover(jpeg(12 * 1024 * 1024 + 1))).rejects.toThrow("too large");
  const url = await files.saveCover(jpeg());
  const hold = Promise.withResolvers<never>();
  const opened = mediaFiles(
    storage,
    async () => {},
    async () => {},
  );
  const read = vi.spyOn(storage, "read").mockReturnValueOnce(hold.promise);
  const first = opened.readImage(url);
  for (let i = 0; i < 60; i++) await opened.saveCover(jpeg());
  expect((await opened.readImage(url)).size).toBe(3);
  hold.reject(new Error("connection"));
  await expect(first).rejects.toThrow("connection");
  await opened.readImage(url);
  expect(read).toHaveBeenCalledTimes(2);
});
it.each([
  null,
  'W/"weak"',
  '"follow-up"',
])("uses the saved bytes for an upload with version %s", async (etag) => {
  const { storage, files } = setUp();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (...args) => {
    const reply = await create(...args);
    return args[1]
      ? { ...reply, etag, etagSource: etag === '"follow-up"' ? "follow-up" : "response" }
      : reply;
  });
  const read = vi.spyOn(storage, "read");
  const url = await files.saveCover(jpeg());
  expect(read).toHaveBeenCalledOnce();
  await files.removeCover(url);
  await expect(storage.read(url)).rejects.toMatchObject({ code: "not-found" });
});
it("refuses changed uploads and never deletes an image without a trusted version", async () => {
  const { storage, files } = setUp();
  const create = storage.create.bind(storage);
  const read = storage.read.bind(storage);
  let changed: Blob | undefined = new Blob(["abc"]);
  vi.spyOn(storage, "create").mockImplementation(async (...args) => {
    const reply = await create(...args);
    return { ...reply, etag: null };
  });
  vi.spyOn(storage, "read").mockImplementation(async (...args) => {
    const file = await read(...args);
    return { ...file, etag: null, blob: async () => changed ?? jpeg() };
  });
  await expect(files.saveCover(jpeg())).rejects.toThrow();
  changed = jpeg(6);
  await expect(files.saveCover(jpeg())).rejects.toThrow();
  changed = undefined;
  const url = await files.saveCover(jpeg());
  const remove = vi.spyOn(storage, "delete");
  await files.removeCover(url);
  expect(remove).not.toHaveBeenCalled();
  expect((await files.readImage(url)).size).toBe(3);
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
it("does not let an ignored late read accept a goal that was never shown", async () => {
  const { storage, files, requirePrivate, requireMember } = setUp();
  const other = mediaFiles(storage, requirePrivate, requireMember);
  await files.saveGoal("2026", 12);
  const read = storage.read.bind(storage);
  const hold = Promise.withResolvers<void>();
  vi.spyOn(storage, "read").mockImplementationOnce(async (...args) => {
    await hold.promise;
    return read(...args);
  });
  const ignored = files.goals();
  expect(await files.goals()).toEqual({ 2026: 12 });
  await other.saveGoal("2026", 30);
  hold.resolve();
  await ignored;
  await expect(files.saveGoal("2026", 40)).rejects.toMatchObject({ goals: { 2026: 30 } });
  expect(await other.goals()).toEqual({ 2026: 30 });
});
it.each([
  20, 30,
])("a delayed save for %i cannot acknowledge a different goal behind the current editor", async (next) => {
  const { storage, files, requirePrivate, requireMember } = setUp();
  const other = mediaFiles(storage, requirePrivate, requireMember);
  await files.saveGoal("2026", 12);
  await files.goals();
  await other.saveGoal("2026", 20);
  const read = storage.read.bind(storage);
  const hold = Promise.withResolvers<void>();
  vi.spyOn(storage, "read").mockImplementationOnce(async (...args) => {
    const file = await read(...args);
    await hold.promise;
    return file;
  });
  const saving = files.saveGoal("2026", next);
  await other.saveGoal("2026", 35);
  expect(await files.goals()).toEqual({ 2026: 35 });
  hold.resolve();
  if (next === 20) expect(await saving).toEqual({ 2026: 20 });
  else await expect(saving).rejects.toBeInstanceOf(GoalChanged);
  expect(await files.saveGoal("2026", 40)).toEqual({ 2026: 40 });
});
it("never confirms a goal that wasn't created, changed or removed and can retry each one", async () => {
  const { storage, files } = setUp();
  const url = `${root}media/settings/goals.json`;
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation(async (...args) =>
    args[1] ? { url, created: true, etag: null } : create(...args),
  );
  await expect(files.saveGoal("2026", 12)).rejects.toThrow();
  vi.mocked(storage.create).mockRestore();
  expect(await files.saveGoal("2026", 12)).toEqual({ 2026: 12 });
  const write = vi.spyOn(storage, "write");
  for (const goal of [15, undefined]) {
    write.mockResolvedValueOnce({ url, created: false, etag: null });
    await expect(files.saveGoal("2026", goal)).rejects.toThrow();
    expect(await files.saveGoal("2026", goal)).toEqual(goal ? { 2026: goal } : {});
  }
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
