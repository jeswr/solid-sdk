// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnly } from "@jeswr/pod-access";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recipeStore, recipeSubject } from "../src/index.js";

vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(),
}));
beforeEach(() => {
  vi.mocked(checkOwnerOnly).mockReset().mockResolvedValue({ private: true });
});
const recipe = { name: "Soup", ingredients: ["2 tins beans"], instructions: ["Boil"] };
const picture = new Blob(["picture"], { type: "image/webp" });
async function setup(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol, pageSize: 1 });
  const { url: container } = await storage.create(storage.root, null, {
    kind: "container",
    name: "recipes",
  });
  const open = () => recipeStore(storage, container, container, "https://pod.example/profile#me");
  return { storage, container, open, store: open() };
}

describe.each(["solid", "lws"] as const)("pictures on %s", (protocol) => {
  it("keeps pictures beside the recipes without listing them as recipes", async () => {
    const { store, open } = await setup(protocol);
    const url = await store.addPicture(picture);
    expect(store.ownsPicture(url)).toBe(true);
    expect(await (await store.readPicture(url)).text()).toBe("picture");
    // A second opening finds the same folder.
    const again = open();
    const second = await again.addPicture(new Blob(["b"], { type: "image/png" }));
    expect((await again.readPicture(second)).type).toBe("image/png");
    expect(await store.list()).toEqual({ recipes: [], plans: [], skipped: [] });
    await again.removePicture(url);
    await again.removePicture(url);
    await expect(store.readPicture(url)).rejects.toMatchObject({ code: "not-found" });
  });
  it("deletes only the recipe version that was read", async () => {
    const { store } = await setup(protocol);
    const first = await store.create(recipe);
    const second = await store.update(first, { ...recipe, name: "Better soup" });
    await expect(store.remove(first)).rejects.toMatchObject({ code: "precondition-failed" });
    await store.remove(second);
    expect((await store.list()).recipes).toEqual([]);
    expect(await store.remove(second)).toBeUndefined();
    await expect(
      store.savePlan({ name: "2026-11-09", monday: recipeSubject(first.url) }),
    ).rejects.toThrow();
  });
});

// Undoing a deletion must not lose what other apps wrote into the recipe's document.
it("puts a deleted recipe back at its address, with everything it held", async () => {
  const { store, storage } = await setup();
  const { url } = await store.create(recipe);
  const file = await storage.read(url);
  const note = `<${url}#note> <https://other.example/says> "Keep me" .`;
  await storage.write(url, `${await file.text()}\n${note}`, {
    ifMatch: file.etag as string,
    contentType: "text/turtle",
  });
  const [record] = (await store.list()).recipes;
  if (!record) throw new Error("No recipe");
  const deleted = await store.remove(record);
  expect(deleted).toMatchObject({ url, body: expect.stringContaining("Keep me") });
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() as string);
  const restored = await store.create(record.data, name, deleted);
  expect(restored).toMatchObject({ url, data: record.data });
  expect((await store.list()).recipes).toEqual([restored]);
  expect(await (await storage.read(url)).text()).toContain("Keep me");
  // Another address needs a document about that address.
  const moved = await store.create(record.data, "elsewhere", deleted);
  expect(moved.url).not.toBe(url);
  expect((await store.list()).recipes).toHaveLength(2);
});

it("leaves pictures and files that it did not add", async () => {
  const { store, storage, container } = await setup();
  const { url } = await store.create(recipe);
  await store.removePicture(url); // No pictures folder yet.
  await store.addPicture(picture);
  await store.removePicture(url);
  await store.removePicture("https://elsewhere.example/a.webp");
  await store.removePicture("relative");
  expect((await store.list()).recipes).toHaveLength(1);
  expect(store.ownsPicture("https://elsewhere.example/a.webp")).toBe(false);
  expect(store.ownsPicture("relative")).toBe(false);
  await expect(store.readPicture("https://elsewhere.example/a.webp")).rejects.toMatchObject({
    code: "scope",
  });
  await expect(store.readPicture("relative")).rejects.toMatchObject({ code: "scope" });
  await expect(store.readPicture(url)).rejects.toMatchObject({ code: "unsupported" });
  expect(storage.isWithinStorage(container)).toBe(true);
});

it("refuses other file types, large files and folders that are not private", async () => {
  const { store, storage } = await setup();
  await expect(store.addPicture(new Blob(["<svg/>"], { type: "image/svg+xml" }))).rejects.toThrow(
    "JPEG",
  );
  await expect(
    store.addPicture(new Blob([new Uint8Array(10 * 1_048_576 + 1)], { type: "image/png" })),
  ).rejects.toThrow("10 MB");
  // Everything is private except the new, still empty, file.
  vi.mocked(checkOwnerOnly).mockImplementation(async ({ url }) => {
    if (url.endsWith(".webp")) throw new Error("public");
    return { private: true };
  });
  const write = vi.spyOn(storage, "write");
  await expect(store.addPicture(picture)).rejects.toThrow("owner-only");
  expect(write).not.toHaveBeenCalled();
  const left = [];
  for await (const entry of storage.listAll("https://pod.example/recipes/pictures/"))
    left.push(entry);
  expect(left).toEqual([]);
});

it("uses a pictures folder made by another tab, and reports one it can't open", async () => {
  const { store, storage, container, open } = await setup();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => {
    await create(...args);
    return create(...args);
  });
  expect(await store.addPicture(picture)).toContain(`${container}pictures/`);
  vi.spyOn(storage, "head").mockRejectedValueOnce(
    new StorageError("forbidden", { method: "HEAD", url: container }),
  );
  await expect(open().addPicture(picture)).rejects.toMatchObject({ code: "forbidden" });
  vi.mocked(storage.create).mockRejectedValueOnce(new Error("full"));
  await expect(store.addPicture(picture)).rejects.toThrow("full");
});

it("checks the recipes folder once for many pictures, and each picture's folder every time", async () => {
  const { store, container } = await setup();
  await store.addPicture(picture);
  const checked = () => vi.mocked(checkOwnerOnly).mock.calls.map(([{ url }]) => url);
  expect(checked()).toContain(container);
  vi.mocked(checkOwnerOnly).mockClear();
  const url = await store.addPicture(picture);
  const folder = `${container}pictures/`;
  expect(checked()).toEqual([folder, folder, url]);
  // A folder that isn't private any more stops the next one before there is a file.
  vi.mocked(checkOwnerOnly).mockImplementation(async (options) =>
    options.url === folder ? { private: false, reasons: [] } : { private: true },
  );
  await expect(store.addPicture(picture)).rejects.toThrow("owner-only");
});
