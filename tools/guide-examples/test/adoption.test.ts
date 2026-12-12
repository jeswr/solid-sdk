// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createTrashClient } from "@jeswr/storage-client/trash";
import { createVersionsClient } from "@jeswr/storage-client/versions";
import { describe, expect, it } from "vitest";
import { openReadingList, updateWithRetry } from "../src/reading-list.js";

describe.each(["solid", "lws"] as const)("guide on %s memory storage", (protocol) => {
  it("reopens an edited bookmark, rejects a stale write and recovers both changes", async () => {
    const storage = createMemoryStorage({ protocol });
    const list = await openReadingList(storage);
    const link = { url: "https://example.org/article", title: "Draft" };
    const original = await list.add(link);
    expect(original.bookmark).toMatchObject({ ...link, archived: false });
    expect(await storage.parentOf(original.url)).toBe(list.container);

    const edited = await list.update(original, { title: "Published" });
    expect(edited.url).toBe(original.url);
    expect(edited.etag).not.toBe(original.etag);
    expect(edited.bookmark.title).toBe("Published");

    // Rebuild the app from the remembered container, keeping the same in-memory pod.
    const reopened = await openReadingList(storage, list.container);
    expect(await reopened.list()).toEqual([edited]);
    await expect(list.update(original, { archived: true })).rejects.toMatchObject({
      code: "precondition-failed",
      status: 412,
      etag: edited.etag,
    });
    expect(await reopened.get(original.url)).toEqual(edited);

    // Reapply only the independent change to the latest copy.
    const recovered = await updateWithRetry(list, original, { archived: true });
    expect(recovered.bookmark).toMatchObject({ ...link, title: "Published", archived: true });
    expect(recovered.etag).not.toBe(edited.etag);
    expect(await reopened.get(original.url)).toEqual(recovered);
    expect(await reopened.list()).toEqual([recovered]);
  });

  it("keeps the live resource intact when optional services are absent", async () => {
    const storage = createMemoryStorage({ protocol });
    const { url } = await storage.create(storage.root, "keep", { contentType: "text/plain" });
    await expect(createVersionsClient(storage).versions(url)).rejects.toMatchObject({
      code: "unsupported",
      feature: "versioning",
    });
    await expect(createTrashClient(storage).trash(url)).rejects.toMatchObject({
      code: "unsupported",
      feature: "trash",
    });
    expect(await (await storage.read(url)).text()).toBe("keep");
  });

  it("restores a chosen version and uses the URL returned by trash restore", async () => {
    const storage = createMemoryStorage({ protocol, versioning: true, trash: true });
    const versions = createVersionsClient(storage);
    const trash = createTrashClient(storage);
    const contentType = "text/plain";
    const { url } = await storage.create(storage.root, "first", { contentType });
    const [first] = await versions.versions(url);
    if (!first) throw new Error("Missing initial version");
    const draft = await storage.read(url);
    expect(await draft.text()).toBe("first");
    if (!draft.etag) throw new Error("Missing validator");
    await storage.write(url, "second", { contentType, ifMatch: draft.etag });
    expect(await (await storage.read(url)).text()).toBe("second");
    await versions.restoreVersion(url, first.url);
    expect(await (await storage.read(url)).text()).toBe("first");

    const copy = await trash.trash(url);
    await expect(storage.head(url)).rejects.toMatchObject({ code: "not-found" });
    expect(await trash.listTrash()).toMatchObject([{ url: copy.url, original: url }]);
    const restored = await trash.restore(copy.url);
    if (protocol === "lws") expect(restored.url).not.toBe(url);
    else expect(restored.url).toBe(url);
    expect(await (await storage.read(restored.url)).text()).toBe("first");
    expect(await trash.listTrash()).toEqual([]);
  });
});
