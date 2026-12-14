// AUTHORED-BY GPT 6.2 Astra (Codex)
import { type Entry, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { ROOT, withoutResponseEtags } from "../test/support.js";
import { missing, ProjectDirectory } from "./document-layout.js";

const opts = { contentType: "application/json" };
const prefix = "project-document-store/";
describe("project directory", () => {
  it("ignores unsafe, indirect and wrong-kind Solid listing entries", async () => {
    const storage = createMemoryStorage({ protocol: "solid", root: ROOT });
    const dir = new ProjectDirectory(storage, ROOT);
    vi.spyOn(storage, "listAll").mockImplementation(async function* () {
      for (const [url, kind] of [
        [`${ROOT}a.acl`, "resource"],
        [`${ROOT}elsewhere/doc`, "resource"],
        [`${ROOT}projects`, "resource"],
        [`${ROOT}nested/`, "container"],
        [`${ROOT}valid`, "resource"],
      ] as const)
        yield {
          url,
          kind,
          types: [],
          size: null,
          contentType: null,
          modified: null,
        } satisfies Entry;
    });
    expect([...(await dir.entries())]).toEqual([["valid", `${ROOT}valid`]]);
  });

  it("ignores unrelated metadata and unlisted LWS pointers and refuses ambiguous bindings", async () => {
    const storage = createMemoryStorage({ protocol: "lws", root: ROOT });
    const dir = new ProjectDirectory(storage, ROOT);
    const a = await dir.create("first", "{}", opts);
    const b = await storage.create(ROOT, "{}", opts);
    async function link(href: string, title: string) {
      const { etag } = await storage.metadata(ROOT);
      await storage.setMetadata(ROOT, [{ op: "add", rel: "related", href, title }], {
        ifMatch: etag as string,
      });
    }
    await link(b.url, "unrelated");
    await link("https://outside.example/secret", `${prefix}spoof`);
    const read = vi.spyOn(storage, "read");
    expect([...(await dir.entries())]).toEqual([["first", a]]);
    expect(read).not.toHaveBeenCalled();
    await expect(dir.create("first", "{}", opts)).rejects.toMatchObject({
      error: { kind: "conflict" },
    });
    await dir.unlink("first", b.url); // a stale unbind cannot erase another resource's mapping
    expect(await dir.lookup("first")).toBe(a);
    await link(b.url, `${prefix}first`);
    await expect(dir.entries()).rejects.toMatchObject({ error: { kind: "conflict" } });
  });

  it("rejects misleading create results before publishing or writing to the returned identifier", async () => {
    for (const protocol of ["solid", "lws"] as const) {
      const storage = createMemoryStorage({ protocol, root: ROOT });
      const parent = (await storage.create(ROOT, null, { name: "parent", kind: "container" })).url;
      const other = await storage.create(ROOT, "{}", opts);
      const dir = new ProjectDirectory(storage, parent);
      const create = vi.spyOn(storage, "create");
      for (const url of [other.url, "https://outside.example/secret"]) {
        create.mockResolvedValueOnce({ ...other, url });
        await expect(
          dir.create("a", async () => "unwritten", { contentType: "text/turtle" }),
        ).rejects.toMatchObject({ error: { reason: "out-of-scope" } });
      }
      expect(await (await storage.read(other.url)).text()).toBe("{}");
    }
  });

  it.each([
    "response",
    "follow-up",
    "missing",
    "delete-fails",
    "unknown",
  ] as const)("handles %s validators or lost acknowledgements when publishing an LWS name", async (mode) => {
    const pod = createMemoryStorage({ protocol: "lws", root: ROOT });
    const storage = mode === "follow-up" ? withoutResponseEtags(pod) : pod;
    if (mode === "missing") {
      const create = pod.create.bind(pod);
      vi.spyOn(pod, "create").mockImplementation(async (...args) => ({
        ...(await create(...args)),
        etag: null,
      }));
    }
    const cause = new StorageError(mode === "unknown" ? "network" : "precondition-failed", {
      method: "PATCH",
      url: ROOT,
    });
    vi.spyOn(pod, "setMetadata").mockRejectedValue(cause);
    if (mode === "delete-fails") vi.spyOn(pod, "delete").mockRejectedValue(new Error());
    const dir = new ProjectDirectory(storage, ROOT);
    const result = dir.create("name", "{}", opts);
    if (mode === "response") {
      await expect(result).rejects.toBe(cause);
      expect((await pod.list(ROOT)).items).toHaveLength(0);
    } else {
      await expect(result).rejects.toMatchObject({ error: { orphans: [`${ROOT}name`] } });
      expect(await (await pod.read(`${ROOT}name`)).text()).toBe("{}");
    }
  });

  it("treats only a missing delete target as already removed", async () => {
    const storage = createMemoryStorage({ protocol: "solid", root: ROOT });
    await expect(
      missing(storage.delete(`${ROOT}missing`, { ifMatch: '"old"' })),
    ).resolves.toBeUndefined();
    const other = new Error("offline");
    await expect(missing(Promise.reject(other))).rejects.toBe(other);
  });
});
