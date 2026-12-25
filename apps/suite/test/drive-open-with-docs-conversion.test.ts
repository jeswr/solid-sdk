// AUTHORED-BY Codex GPT-6.1
// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { SolidUpdateStore } from "@jeswr/y-solid";
import type { JSONContent } from "@tiptap/react";
import { yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyUpdate, Doc } from "yjs";
import { copyDocument } from "../src/apps/docs/editor/copy";
import { openWithDocs } from "../src/apps/docs/hooks/open-with-docs";
import { importTransaction } from "../src/apps/docs/lib/convert/import-transaction";
import { createDocsStore, docContainerUrls, type StoredDocument } from "../src/apps/docs/lib/model";
import { validatorOf } from "../src/apps/docs/lib/model/rdf-io";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("File", NodeFile);
});
afterEach(() => vi.unstubAllGlobals());

async function fixture(name: string, contents: string | Uint8Array = "# Original") {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const url = `${DEMO_ROOT}drive/${name}`;
  await pod.fetch(url, { method: "PUT", body: contents as BodyInit });
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const source = { url, name };
  const store = createDocsStore({ podRoot: DEMO_ROOT, webId: DEMO_WEBID, fetchImpl: pod.fetch });
  return { pod, source, session, store };
}

describe("Drive conversion through Docs' real create and import path", () => {
  it.each([
    ["plan.md", "# Plan\n\n**Ready**", "heading"],
    [
      "plan.html",
      '<html><head><title>Hidden</title></head><body><h1>Plan</h1><p onclick="bad()">Ready</p></body></html>',
      "heading",
    ],
    ["plan.htm", "<h1>Plan</h1><p>Ready</p>", "heading"],
    ["plan.txt", "# Plan\r\n<Ready>", "paragraph"],
    ["plan.docx", "", "heading"],
  ])("converts %s, persists its layout and Yjs identity, and preserves the source", async (name, contents, firstType) => {
    const bytes = name.endsWith("docx")
      ? await readFile("e2e/fixtures/docs-import.docx")
      : contents;
    const { pod, source, session, store } = await fixture(name, bytes);
    const original = await pod.fetch(source.url);
    const originalBytes = await original.arrayBuffer();
    const result = await openWithDocs(source, session, vi.fn());
    expect(result.url).not.toBe(source.url);
    const stored = await store.read(result.url);
    expect(stored?.data.title).toBe("plan");
    expect(stored?.data.instanceId).toEqual(expect.any(String));
    expect(stored?.data.body).not.toContain("onclick");
    expect(stored?.data.body).not.toContain("Hidden");
    const layout = docContainerUrls(result.url);
    for (const url of [layout.container, layout.updateLog, layout.assets, layout.comments])
      expect(pod.has(url), url).toBe(true);
    expect(stored?.data.updateLog).toBe(layout.updateLog);
    const updates = await new SolidUpdateStore({
      container: layout.updateLog,
      fetch: pod.fetch,
    }).loadUpdates();
    expect(updates.length).toBeGreaterThan(0);
    const doc = new Doc();
    try {
      for (const { update } of updates) applyUpdate(doc, update);
      expect(doc.getMap("document").get("instanceId")).toBe(stored?.data.instanceId);
      const json = yDocToProsemirrorJSON(doc) as JSONContent;
      expect(json.content?.[0]?.type).toBe(firstType);
      if (name.endsWith("txt")) {
        expect(json.content?.[0]?.content?.[0]?.text).toBe("# Plan");
        expect(json.content?.[1]?.content?.[0]?.text).toBe("<Ready>");
      }
    } finally {
      doc.destroy();
    }
    const unchanged = await pod.fetch(source.url);
    expect(unchanged.headers.get("etag")).toBe(original.headers.get("etag"));
    expect(await unchanged.arrayBuffer()).toEqual(originalBytes);
  });

  it.each([
    "snapshot",
    "image",
    "log",
    "container",
  ])("removes every partial import after a failed %s write", async (stage) => {
    const name = ["image", "log"].includes(stage) ? "broken.docx" : "broken.md";
    const { pod, session, source } = await fixture(
      name,
      ["image", "log"].includes(stage)
        ? await readFile("e2e/fixtures/docs-import.docx")
        : "# Broken",
    );
    const before = pod.snapshot();
    let failed = false;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "PUT" && url.startsWith(`${DEMO_ROOT}docs/broken`)) {
        const matches =
          stage === "snapshot"
            ? url.endsWith(".ttl") && new Headers(init.headers).has("if-match")
            : stage === "image"
              ? url.includes("/assets/") && !url.endsWith("/")
              : stage === "log"
                ? url.includes("/updates/") && !url.endsWith("/")
                : url.endsWith("/assets/");
        if (matches) {
          failed = true;
          return new Response(null, { status: 500 });
        }
      }
      return pod.fetch(input, init);
    };
    await expect(openWithDocs(source, { ...session, fetch: fetchImpl }, vi.fn())).rejects.toThrow();
    expect(failed).toBe(true);
    const after = pod.snapshot();
    const docsUrls = (state: typeof before) =>
      [...state.resources.map(([url]) => url), ...state.containers.map(([url]) => url)]
        .filter((url) => url.startsWith(`${DEMO_ROOT}docs/`))
        .sort();
    expect(docsUrls(after)).toEqual(docsUrls(before));
    expect(after.resources.find(([url]) => url === source.url)).toEqual(
      before.resources.find(([url]) => url === source.url),
    );
  });

  // Community Solid Server answers a save without an ETag. No file could be imported there: the
  // second save was refused before it was sent, and so was tidying up what the first had made.
  describe("on a server that doesn't answer a save with a validator", () => {
    const quiet =
      (http: typeof fetch): typeof fetch =>
      async (input, init) => {
        const response = await http(input, init);
        if (init?.method === "PUT") response.headers.delete("etag");
        return response;
      };
    it("imports a document and copies it", async () => {
      const { pod, source, session } = await fixture("plan.md", "# Plan\n\n**Ready**");
      const http = quiet(pod.fetch);
      const { url } = await openWithDocs(source, { ...session, fetch: http }, vi.fn());
      const store = createDocsStore({ podRoot: DEMO_ROOT, webId: DEMO_WEBID, fetchImpl: http });
      const stored = (await store.read(url)) as StoredDocument;
      expect(stored.data.body).toContain("Ready");
      const copy = await copyDocument(store, stored, { ...session, fetch: http });
      expect((await store.read(copy.url))?.data.body).toContain("Ready");
    });
    it("leaves nothing behind when the import fails", async () => {
      const { pod, source, session } = await fixture("broken.md");
      const before = pod.snapshot().resources.map(([url]) => url);
      const http: typeof fetch = async (input, init) =>
        init?.method === "PUT" && new Headers(init.headers).has("if-match")
          ? new Response(null, { status: 500 })
          : quiet(pod.fetch)(input, init);
      const failed = openWithDocs(source, { ...session, fetch: http }, vi.fn());
      await expect(failed).rejects.not.toThrow("couldn't be fully removed");
      expect(pod.snapshot().resources.map(([url]) => url)).toEqual(before);
    });
    it("doesn't take another writer's version for its own", async () => {
      const http = vi.fn<typeof fetch>(async (_input, init) =>
        init?.method === "PUT"
          ? new Response(null, { status: 201 })
          : new Response("theirs", { headers: { etag: '"theirs"' } }),
      );
      const url = `${DEMO_ROOT}docs/x.ttl`;
      expect(await validatorOf(url, "theirs", http)).toBe('"theirs"');
      expect(await validatorOf(url, new TextEncoder().encode("other!"), http)).toBeNull();
      expect(
        await validatorOf(url, "longer", async () => new Response(null, { status: 404 })),
      ).toBe(null);
    });
  });

  it.each([
    false,
    true,
  ])("imports on a server whose PUT answers have no ETag (fails: %s)", async (fails) => {
    // Community Solid Server. Every import into Docs used to fail there, and so did its clean-up.
    const { pod, session, source } = await fixture(
      "versionless.docx",
      await readFile("e2e/fixtures/docs-import.docx"),
    );
    const before = pod.snapshot();
    const versionless: typeof fetch = async (input, init) => {
      if (fails && init?.method === "PUT" && /\/updates\/[^/]+$/.test(String(input)))
        return new Response(null, { status: 500 });
      const response = await pod.fetch(input, init);
      if (init?.method !== "PUT") return response;
      const headers = new Headers(response.headers);
      headers.delete("etag");
      // It answers a replaced file with 205, which may not have a body.
      const status = new Headers(init.headers).has("if-match") ? 205 : response.status;
      return new Response(null, { status, headers });
    };
    const opened = openWithDocs(source, { ...session, fetch: versionless }, vi.fn());
    const documents = ({ resources }: typeof before) =>
      resources.map(([url]) => url).filter((url) => url.startsWith(`${DEMO_ROOT}docs/`));
    if (!fails) {
      await opened;
      expect(documents(pod.snapshot()).some((url) => url.includes("/assets/"))).toBe(true);
      return;
    }
    await expect(opened).rejects.not.toThrow("couldn't be fully removed");
    expect(documents(pod.snapshot())).toEqual(documents(before));
  });

  it("reports a cleanup refusal instead of hiding a partial create", async () => {
    const { pod, source, session } = await fixture("broken.md");
    const fetchImpl: typeof fetch = async (input, init) => {
      if (init?.method === "DELETE") return new Response(null, { status: 403 });
      if (
        init?.method === "PUT" &&
        String(input).endsWith("broken.ttl") &&
        new Headers(init.headers).has("if-match")
      )
        return new Response(null, { status: 500 });
      return pod.fetch(input, init);
    };
    await expect(openWithDocs(source, { ...session, fetch: fetchImpl }, vi.fn())).rejects.toThrow(
      "incomplete document couldn't be fully removed",
    );
  });
});

describe("Import rollback ownership", () => {
  const root = "https://pod.test/";
  const file = `${root}docs/import.ttl`;
  it("ignores reads, common setup, other origins, refused creates and unowned replacements", async () => {
    const http = vi.fn<typeof fetch>(
      async () => new Response(null, { headers: { etag: '"one"' } }),
    );
    const transaction = importTransaction({ storageUrl: root, fetch: http });
    await transaction.fetch(file);
    await transaction.fetch(`${root}docs/`, { method: "PUT", headers: { "if-none-match": "*" } });
    await transaction.fetch("https://elsewhere.test/docs/import.ttl", {
      method: "PUT",
      headers: { "if-none-match": "*" },
    });
    await transaction.fetch(`${root}docs/type-index`, {
      method: "PUT",
      headers: { "if-none-match": "*" },
    });
    await transaction.fetch(file, { method: "PUT", headers: { "if-match": '"old"' } });
    http.mockResolvedValueOnce(new Response(null, { status: 412 }));
    await transaction.fetch(file, { method: "PUT", headers: { "if-none-match": "*" } });
    await transaction.rollback();
    expect(http.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
  it("uses the final file validator and refuses to delete a concurrent replacement", async () => {
    const http = vi.fn<typeof fetch>(
      async () => new Response(null, { headers: { etag: '"created"' } }),
    );
    const transaction = importTransaction({ storageUrl: root, fetch: http });
    await transaction.fetch(file, { method: "PUT", headers: { "if-none-match": "*" } });
    http.mockResolvedValueOnce(new Response(null, { headers: { etag: '"saved"' } }));
    await transaction.fetch(file, { method: "PUT", headers: { "if-match": '"created"' } });
    http.mockResolvedValueOnce(new Response(null, { status: 412 }));
    await expect(transaction.rollback()).rejects.toThrow("Couldn't remove");
    expect(http).toHaveBeenLastCalledWith(file, {
      method: "DELETE",
      redirect: "error",
      headers: { "if-match": '"saved"' },
    });
  });
  it.each([null, 'W/"weak"'])("refuses unvalidated cleanup (%s)", async (etag) => {
    const http = vi.fn<typeof fetch>(
      async () => new Response(null, { headers: etag ? { etag } : {} }),
    );
    const transaction = importTransaction({ storageUrl: root, fetch: http });
    await transaction.fetch(file, { method: "PUT", headers: { "if-none-match": "*" } });
    await expect(transaction.rollback()).rejects.toThrow("validator");
  });
  it("leaves a file that someone else changed on a server without PUT ETags", async () => {
    let body = "theirs";
    const http = vi.fn<typeof fetch>(async (_, init) =>
      init?.method === "PUT"
        ? new Response(null, { status: 201 })
        : new Response(body, { headers: { etag: '"theirs"' } }),
    );
    for (const url of [file, `${root}docs/import/picture.png`])
      for (body of ["theirs", "longer than ours"]) {
        const transaction = importTransaction({ storageUrl: root, fetch: http });
        const put = { method: "PUT", headers: { "if-none-match": "*" }, body: "ours!!" };
        expect((await transaction.fetch(url, put)).headers.get("etag")).toBeNull();
        await expect(transaction.rollback()).rejects.toThrow("validator");
      }
    expect(http.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
  it("cleans up the rest when a file is gone already", async () => {
    const http = vi.fn<typeof fetch>(async (input, init) =>
      init?.method === "PUT"
        ? new Response(null, { status: 201 })
        : init?.method === "DELETE"
          ? new Response(null, { status: 205 })
          : String(input).endsWith("1.png")
            ? new Response(null, { status: 404 })
            : new Response("ours", { headers: { etag: '"ours"' } }),
    );
    const transaction = importTransaction({ storageUrl: root, fetch: http });
    const put = { method: "PUT", headers: { "if-none-match": "*" }, body: "ours" };
    for (const name of ["1.png", "2.png"])
      await transaction.fetch(`${root}docs/import/${name}`, put);
    await transaction.rollback();
    const removed = http.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(removed.map(([url]) => url)).toEqual([`${root}docs/import/2.png`]);
  });
  it("keeps an import going when the file can't be read back", async () => {
    const http = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockRejectedValueOnce(new TypeError("offline"));
    const transaction = importTransaction({ storageUrl: root, fetch: http });
    const put = { method: "PUT", headers: { "if-none-match": "*" }, body: "ours" };
    expect((await transaction.fetch(file, put)).status).toBe(201);
  });
  it.each([404, 410])("accepts already absent files and containers (%s)", async (status) => {
    const http = vi.fn<typeof fetch>(
      async () => new Response(null, { headers: { etag: '"created"' } }),
    );
    const transaction = importTransaction({ storageUrl: root, fetch: http });
    await transaction.fetch(file, { method: "PUT", headers: { "if-none-match": "*" } });
    await transaction.fetch(`${root}docs/import/`, {
      method: "PUT",
      headers: { "if-none-match": "*" },
    });
    http.mockImplementation(async () => new Response(null, { status }));
    await transaction.rollback();
    expect(http.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  });
  it("reports failure to inspect a container", async () => {
    const http = vi.fn<typeof fetch>(
      async () => new Response(null, { headers: { etag: '"created"' } }),
    );
    const transaction = importTransaction({ storageUrl: root, fetch: http });
    await transaction.fetch(`${root}docs/import/`, {
      method: "PUT",
      headers: { "if-none-match": "*" },
    });
    http.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(transaction.rollback()).rejects.toThrow("Couldn't inspect");
  });
});
