// AUTHORED-BY Codex
import { afterEach, describe, expect, it, vi } from "vitest";
import { imageConsent } from "../src/apps/docs/editor/document-fetch";
import { downloadDocument, readExportImage } from "../src/apps/docs/editor/export-document";
import type { PodSession } from "../src/lib/session/pod-session";

afterEach(() => vi.unstubAllGlobals());
const sessionFor = (fetchImpl: typeof fetch): PodSession => ({
  mode: "demo",
  webId: "https://pod.test/profile#me",
  displayName: "Alice",
  storageUrl: "https://pod.test/",
  fetch: fetchImpl,
  subscribe: () => () => {},
  reset: async () => {},
});
function imageEnvironment() {
  const close = vi.fn();
  const bitmap = { width: 100, height: 50, close };
  const drawImage = vi.fn();
  const png = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toBlob: (callback: (blob: Blob) => void) => callback(png),
  };
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => bitmap),
  );
  vi.stubGlobal("document", { createElement: () => canvas });
  return { close, drawImage, bitmap };
}
it("leaves images on other sites out of a Word file unless they were loaded in the document", async () => {
  imageEnvironment();
  const click = vi.fn();
  const canvas = document.createElement("canvas");
  vi.stubGlobal("document", {
    createElement: (tag: string) => (tag === "a" ? { click, remove() {} } : canvas),
    body: { append() {} },
  });
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:x",
      revokeObjectURL: () => {},
    }),
  );
  const answer = async () =>
    new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } });
  const own = vi.fn<typeof fetch>(answer);
  const other = vi.fn<typeof fetch>(answer);
  vi.stubGlobal("fetch", other);
  const session = sessionFor(own);
  const json = {
    type: "doc",
    content: ["https://pod.test/a.png", "https://one.test/b.png", "https://two.test/c.png"].map(
      (src) => ({ type: "image", attrs: { src, alt: "" } }),
    ),
  };
  const resource = "https://pod.test/docs/d/index.ttl";
  expect(await downloadDocument(json, "Plan", "docx", session, resource)).toBe(
    "Downloaded Plan.docx without 2 images from other sites. To include them, open the document, load the images, then download from there.",
  );
  expect(own).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();

  const images = imageConsent(session, () => resource);
  images.allow("https://one.test/b.png");
  expect(await downloadDocument(json, "Plan", "docx", session, resource, images)).toMatch(
    /without 1 image from another site/,
  );
  expect(other.mock.calls.map(([url]) => String(url))).toEqual(["https://one.test/b.png"]);
  images.allowAll();
  expect(await downloadDocument(json, "Plan", "docx", session, resource, images)).toBe(
    "Downloaded Plan.docx",
  );
});

describe("DOCX authenticated image loading", () => {
  it("round39 normalizes mixed-case image schemes before authenticated export", async () => {
    imageEnvironment();
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response("pixels", { headers: { "content-type": "image/png" } }),
    );
    await readExportImage(sessionFor(fetchImpl), "HTTPS://pod.test/logo.png");
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith("https://pod.test/logo.png", {
      redirect: "error",
    });
  });

  it("authenticates only pod-origin images, refuses credentialed redirects and strips credentials from external requests", async () => {
    const { close, drawImage, bitmap } = imageEnvironment();
    const response = () =>
      new Response(new Uint8Array([1]), { headers: { "content-type": "image/webp" } });
    const authenticated = vi.fn<typeof fetch>(async () => response());
    const anonymous = vi.fn<typeof fetch>(async () => response());
    vi.stubGlobal("fetch", anonymous);
    const session = sessionFor(authenticated);
    const image = await readExportImage(session, "https://pod.test/assets/private.webp");
    expect(authenticated).toHaveBeenCalledWith("https://pod.test/assets/private.webp", {
      redirect: "error",
    });
    expect(anonymous).not.toHaveBeenCalled();
    expect(image).toEqual({ type: "png", data: new Uint8Array([1, 2, 3]), width: 100, height: 50 });
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
    await readExportImage(session, "https://images.test/public.png");
    expect(authenticated).toHaveBeenCalledTimes(1);
    // Anonymous reads may follow redirects: nothing secret travels with them.
    expect(anonymous).toHaveBeenCalledWith("https://images.test/public.png", {
      redirect: "follow",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      referrer: "",
      cache: "no-store",
      headers: new Headers(),
    });
    expect(close).toHaveBeenCalledTimes(2);
  });
  it("rejects executable URLs and non-images so the converter can emit its unavailable fallback", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response("<html>not an image</html>", { headers: { "content-type": "text/html" } }),
    );
    const session = sessionFor(fetchImpl);
    for (const src of [
      "javascript:alert(1)",
      "data:image/png;base64,x",
      "https://user:pass@pod.test/image.png",
    ]) {
      await expect(readExportImage(session, src)).rejects.toThrow("Invalid image URL");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(readExportImage(session, "https://pod.test/image.png")).rejects.toThrow(
      "Image unavailable",
    );
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(readExportImage(session, "https://pod.test/missing.png")).rejects.toThrow(
      "Image unavailable",
    );
  });
});
