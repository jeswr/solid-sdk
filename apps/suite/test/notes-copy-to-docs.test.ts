// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2-Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { uploadPodImage } from "../src/apps/docs/lib/editor/image-upload";
import { DocsStore } from "../src/apps/docs/lib/model/store";
import {
  CopyToDocsPrivacyError,
  copyNoteImages,
  createNoteDocsConverter,
  readCappedImage,
} from "../src/apps/notes/lib/copy-to-docs";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import "./drive-ui-dom";

const ROOT = "https://pod.example/";
const SOURCE = `${ROOT}notes/media/bird.png`;
const SECOND = `${ROOT}notes/media/cat.png`;
const FOREIGN = "https://foreign.example/notes/media/bird.png";
const note: StoredNote = {
  url: `${ROOT}notes/original.ttl`,
  title: "Birds",
  body: `<p>Body</p><img src="${SOURCE}" alt="Bird" title="Robin" width="24" height="32"><img src="${SOURCE}" alt="Again"><img src="${SECOND}" alt="Cat"><img src="${FOREIGN}" alt="Remote"><img alt="No source"><img src="${ROOT}docs/other/assets/pasted.png" alt="Pasted">`,
  labels: ["Wildlife"],
  location: "active",
  format: "text/html",
  revisions: [],
  etag: '"v1"',
};
beforeEach(() => {
  vi.spyOn(DocsStore.prototype, "ensureRegistered").mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());
async function fixture() {
  const pod = createDemoPod({ root: ROOT });
  for (const source of [SOURCE, SECOND])
    await pod.fetch(source, {
      method: "PUT",
      body: "pixels",
      headers: { "content-type": "image/png" },
    });
  const http = vi.fn<typeof fetch>((...args) => pod.fetch(...args));
  const dependencies = {
    fetchImpl: http,
    podRoot: ROOT,
    webId: `${ROOT}profile/card#me`,
    assertMovable: vi.fn(async () => {}),
    trash: vi.fn(async () => {}),
    destinationIsOwnerOnly: vi.fn<(url: string) => Promise<boolean>>(async () => true),
    noteTreatedAsPrivate: vi.fn<(url: string) => Promise<boolean>>(async () => true),
    audienceWithin: vi.fn<(source: string, destination: string) => Promise<boolean>>(
      async () => false,
    ),
    confirmPrivateWrite: vi.fn<(url: string, etag?: string) => Promise<boolean>>(async () => true),
  };
  const convert = createNoteDocsConverter();
  const documents = () =>
    pod.snapshot().resources.filter(([url]) => /\/docs\/[^/]+\.ttl$/.test(url));
  const images = () =>
    pod.snapshot().resources.filter(([url]) => url.includes("/assets/") && url.endsWith(".png"));
  return { pod, http, dependencies, convert, documents, images };
}

it.each([
  "copy",
  "move",
] as const)("%s copies distinct Notes images, preserving attributes and foreign URLs", async (mode) => {
  const f = await fixture();
  const original = structuredClone(note);
  const result = await f.convert(note, mode, f.dependencies);
  expect(note).toEqual(original);
  const parsed = new window.DOMParser().parseFromString(result.data.body, "text/html");
  const elements = [...parsed.querySelectorAll("img")];
  expect(elements[0]?.getAttribute("src")).toBe(elements[1]?.getAttribute("src"));
  expect(elements[0]?.getAttribute("src")?.startsWith(result.data.assets as string)).toBe(true);
  expect(elements[0]?.outerHTML).toContain('alt="Bird" title="Robin" width="24" height="32"');
  expect(elements[3]?.getAttribute("src")).toBe(FOREIGN);
  expect(elements[5]?.getAttribute("src")).toBe(`${ROOT}docs/other/assets/pasted.png`);
  expect(f.images()).toHaveLength(2);
  for (const [url, resource] of f.images()) {
    expect(new TextDecoder().decode(resource.body)).toBe("pixels");
    expect(f.http).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        method: "PUT",
        redirect: "manual",
        headers: { "content-type": "image/png", "if-none-match": "*" },
      }),
    );
  }
  expect(f.documents()).toHaveLength(1);
  expect(f.http.mock.calls.some(([url]) => String(url).startsWith("https://foreign.example"))).toBe(
    false,
  );
  if (mode === "copy") {
    expect(f.dependencies.assertMovable).not.toHaveBeenCalled();
    expect(f.dependencies.trash).not.toHaveBeenCalled();
  } else {
    expect(f.dependencies.assertMovable).toHaveBeenCalledWith(note);
    expect(f.dependencies.trash).toHaveBeenCalledWith(note);
  }
});

it("preserves image-free HTML verbatim and supplies an untitled document title", async () => {
  const f = await fixture();
  const body = "<p>Text</p>";
  expect(await copyNoteImages(body, ROOT, vi.fn())).toBe(body);
  expect((await f.convert({ ...note, title: "", body }, "copy", f.dependencies)).data.title).toBe(
    "Untitled document",
  );
});

it.each([
  "read",
  "upload",
])("aborts an image %s failure before publishing or trashing, then resumes", async (kind) => {
  const f = await fixture();
  let fail = true;
  f.http.mockImplementation((url, init) => {
    if (
      fail &&
      ((kind === "read" && url === SECOND) ||
        (kind === "upload" && init?.method === "PUT" && String(url).endsWith(".png")))
    )
      return Promise.resolve(new Response(null, { status: 503 }));
    return f.pod.fetch(url, init);
  });
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow();
  expect(f.documents()).toHaveLength(0);
  expect(f.dependencies.trash).not.toHaveBeenCalled();
  const prior = f.images().map(([url]) => url);
  fail = false;
  await f.convert(note, "move", f.dependencies);
  expect(f.images()).toHaveLength(2);
  expect(f.images().map(([url]) => url)).toEqual(expect.arrayContaining(prior));
  expect(f.documents()).toHaveLength(1);
  expect(f.dependencies.trash).toHaveBeenCalledOnce();
});

it.each([
  "image",
  "document",
])("recovers a lost %s acknowledgement without duplicate resources", async (kind) => {
  const f = await fixture();
  let fail = true;
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (
      fail &&
      response.ok &&
      init?.method === "PUT" &&
      String(url).endsWith(kind === "image" ? ".png" : ".ttl")
    ) {
      fail = false;
      throw new TypeError("response lost");
    }
    return response;
  });
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("response lost");
  expect(f.dependencies.trash).not.toHaveBeenCalled();
  await f.convert(note, "move", f.dependencies);
  expect(f.documents()).toHaveLength(1);
  expect(f.images()).toHaveLength(2);
});

it("reuses the document and images after trash fails, then starts a fresh intentional copy", async () => {
  const f = await fixture();
  f.dependencies.trash.mockRejectedValueOnce(new Error("Offline"));
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("Offline");
  const images = f.images().map(([url]) => url);
  const result = await f.convert(note, "move", f.dependencies);
  expect(f.documents()).toHaveLength(1);
  expect(f.images().map(([url]) => url)).toEqual(images);
  const copy = await f.convert(note, "copy", f.dependencies);
  expect(copy.url).not.toBe(result.url);
  expect(f.documents()).toHaveLength(2);
});

it.each([
  "success",
  "conflict",
  "offline",
  "image failure",
])("refreshes edited notes after a failed move (%s)", async (outcome) => {
  const f = await fixture();
  f.dependencies.trash.mockRejectedValueOnce(new Error("Offline"));
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("Offline");
  const originalUrl = f.documents()[0]?.[0] as string;
  const edited = {
    ...note,
    title: "Edited",
    body: `<p>Changed</p><img src="${SOURCE}"><img src="${ROOT}notes/media/new.png">`,
  };
  await f.pod.fetch(`${ROOT}notes/media/new.png`, {
    method: "PUT",
    body: "new pixels",
    headers: { "content-type": "image/png" },
  });
  let fail = outcome === "offline" || outcome === "image failure";
  if (outcome === "conflict")
    await f.pod.fetch(originalUrl, {
      method: "PUT",
      body: await (await f.pod.fetch(originalUrl)).text(),
      headers: { "content-type": "text/turtle" },
    });
  f.http.mockImplementation((url, init) => {
    if (
      fail &&
      ((outcome === "offline" && url === originalUrl && init?.method === "PUT") ||
        (outcome === "image failure" && url === `${ROOT}notes/media/new.png`))
    )
      return Promise.resolve(new Response(null, { status: 503 }));
    return f.pod.fetch(url, init);
  });
  if (fail) {
    await expect(f.convert(edited, "move", f.dependencies)).rejects.toThrow();
    expect(f.dependencies.trash).toHaveBeenCalledOnce();
    fail = false;
  }
  const result = await f.convert(edited, "move", f.dependencies);
  expect(result.data.title).toBe("Edited");
  expect(result.data.body).toContain("Changed");
  expect(result.data.body).not.toContain("notes/media/");
  expect(f.dependencies.trash).toHaveBeenCalledTimes(2);
  expect(result.url === originalUrl).toBe(outcome !== "conflict");
  expect(f.documents()).toHaveLength(outcome === "conflict" ? 2 : 1);
});

it("does no work if move preflight fails", async () => {
  const f = await fixture();
  f.dependencies.assertMovable.mockRejectedValue(new Error("Shared"));
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("Shared");
  expect(f.http).not.toHaveBeenCalled();
});

it.each([
  "missing",
  "length",
  "bytes",
])("refuses to reuse occupied image targets with %s bytes", async (kind) => {
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 412 }))
    .mockResolvedValueOnce(
      kind === "missing"
        ? new Response(null, { status: 404 })
        : new Response(kind === "length" ? "longer" : "other"),
    );
  await expect(
    uploadPodImage(
      new Blob(["image"], { type: "image/png" }),
      `${ROOT}docs/a/assets/`,
      http,
      crypto.randomUUID(),
    ),
  ).rejects.toThrow("Upload failed");
});

it("reads an occupied image target no further than the upload's own size (D3)", async () => {
  const file = new Blob(["image"], { type: "image/png" });
  const upload = (existing: Response) =>
    uploadPodImage(
      file,
      `${ROOT}docs/a/assets/`,
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 412 }))
        .mockResolvedValueOnce(existing),
      crypto.randomUUID(),
    );
  const declared = new Response("x".repeat(64), { headers: { "content-length": "999999999" } });
  const buffered = vi.spyOn(declared, "arrayBuffer");
  await expect(upload(declared)).rejects.toThrow("Upload failed");
  expect(buffered).not.toHaveBeenCalled();
  let pulls = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      controller.enqueue(new Uint8Array(1024));
    },
  });
  await expect(upload(new Response(endless))).rejects.toThrow("Upload failed");
  expect(pulls).toBeLessThan(4);
  const unreadable = new Response("image");
  Object.defineProperty(unreadable, "body", { value: null });
  await expect(upload(unreadable)).rejects.toThrow("can't be read");
  await expect(upload(new Response("image"))).resolves.toContain(`${ROOT}docs/a/assets/`);
});

it("updates recovered Docs to include note edits made after a lost publication response", async () => {
  const f = await fixture();
  let lost = false;
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (!lost && response.ok && init?.method === "PUT" && String(url).endsWith(".ttl")) {
      lost = true;
      throw new Error("Lost publication");
    }
    return response;
  });
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("Lost publication");
  const edited = { ...note, title: "Recent title", body: `${note.body}<p>Recent body</p>` };
  const result = await f.convert(edited, "move", f.dependencies);
  expect(result.data.title).toBe("Recent title");
  expect(result.data.body).toContain("Recent body");
  expect(f.documents()).toHaveLength(1);
  expect(f.images()).toHaveLength(2);
});

const writes = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.http.mock.calls.filter(([, init]) => ["PUT", "POST", "PATCH"].includes(init?.method ?? ""));

it("proceeds only after the owner-only verifier approves the Docs folder and the new assets (D1)", async () => {
  const f = await fixture();
  await f.convert(note, "copy", f.dependencies);
  const checked = f.dependencies.destinationIsOwnerOnly.mock.calls.map(([url]) => url);
  expect(checked[0]).toMatch(/^https:\/\/pod\.example\/docs\/[^/]+\.ttl$/);
  // The verifier takes prospective documents, never a container URL.
  expect(checked.some((url) => /\/docs\/[^/]+\/assets\/[^/]+$/.test(url))).toBe(true);
  expect(checked.every((url) => !url.endsWith("/"))).toBe(true);
});

it.each([
  ["a shared or public Docs folder", async () => false],
  ["an unverifiable Docs folder", async () => Promise.reject(new Error("no policy"))],
])("refuses %s for a private note and writes nothing (D1)", async (_name, verdict) => {
  for (const mode of ["copy", "move"] as const) {
    const f = await fixture();
    f.dependencies.destinationIsOwnerOnly.mockImplementation(verdict);
    await expect(f.convert(note, mode, f.dependencies)).rejects.toBeInstanceOf(
      CopyToDocsPrivacyError,
    );
    expect(writes(f)).toEqual([]);
    expect(f.documents()).toEqual([]);
    expect(f.images()).toEqual([]);
    expect(f.dependencies.trash).not.toHaveBeenCalled();
  }
});

it("refuses when the note's own exposure cannot be verified, but allows an already shared note (D1)", async () => {
  const f = await fixture();
  f.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
  f.dependencies.noteTreatedAsPrivate.mockRejectedValue(new Error("unreadable"));
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  expect(writes(f)).toEqual([]);
  f.dependencies.noteTreatedAsPrivate.mockResolvedValue(false);
  await f.convert(note, "copy", f.dependencies);
  expect(f.documents()).toHaveLength(1);
});

it("refuses a public note whose own images are private for a Docs folder that is not owner-only (E2)", async () => {
  const f = await fixture();
  f.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
  f.dependencies.noteTreatedAsPrivate.mockImplementation(async (url) => url === SECOND);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  expect(writes(f)).toEqual([]);
  // Each embedded Notes image was checked once; foreign and Docs images are not copied.
  expect(f.dependencies.noteTreatedAsPrivate.mock.calls.map(([url]) => url)).toEqual([
    note.url,
    SOURCE,
    SECOND,
  ]);
  f.dependencies.noteTreatedAsPrivate.mockResolvedValue(false);
  const fresh = await fixture();
  fresh.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
  fresh.dependencies.noteTreatedAsPrivate.mockResolvedValue(false);
  await fresh.convert(note, "copy", fresh.dependencies);
  expect(fresh.documents()).toHaveLength(1);
});

it("never writes ACLs to make a destination pass (D1)", async () => {
  const f = await fixture();
  f.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow();
  expect(f.http.mock.calls.some(([url]) => /\.(acl|acr)$/.test(String(url)))).toBe(false);
});

it("caps image bytes while streaming, before they are buffered (D3)", async () => {
  const declared = new Response("x", { headers: { "content-length": "100" } });
  await expect(readCappedImage(declared, 10)).rejects.toThrow("under 20 MB");
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(8));
    },
  });
  await expect(readCappedImage(new Response(stream), 20)).rejects.toThrow("under 20 MB");
  expect(pulled).toBeLessThan(10);
  const ok = await readCappedImage(
    new Response("abc", { headers: { "content-type": "image/png" } }),
    10,
  );
  expect(ok.size).toBe(3);
  expect(ok.type).toBe("image/png");
});

it("refuses an over-cap source image without publishing (D3)", async () => {
  const f = await fixture();
  f.dependencies.fetchImpl = vi.fn<typeof fetch>(async (input, init) =>
    String(input) === SOURCE && !init?.method
      ? new Response("x", { headers: { "content-length": String(21 * 1024 * 1024) } })
      : f.pod.fetch(input, init),
  );
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("under 20 MB");
  expect(f.documents()).toEqual([]);
});

it("preserves the read error when the source image stream fails", async () => {
  const error = new TypeError("Image stream interrupted");
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(error);
    },
  });
  await expect(readCappedImage(new Response(stream))).rejects.toBe(error);
  expect(stream.locked).toBe(false);
});

it.each([
  "declared",
  "streamed",
])("preserves the %s size-limit error when cancellation fails", async (size) => {
  const cancel = vi.fn(async () => {
    throw new Error("Cancellation failed");
  });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(2));
    },
    cancel,
  });
  const headers = new Headers();
  if (size === "declared") headers.set("content-length", "2");
  await expect(readCappedImage(new Response(stream, { headers }), 1)).rejects.toThrow(
    "Images must be under 20 MB",
  );
  expect(cancel).toHaveBeenCalledOnce();
  expect(stream.locked).toBe(false);
});
