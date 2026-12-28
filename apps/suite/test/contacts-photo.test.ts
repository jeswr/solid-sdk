// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isStoredPhoto,
  newPhotoUrl,
  PHOTO_KEEP_BYTES,
  PHOTO_MAX_BYTES,
  PHOTO_SOURCE_BYTES,
  photoType,
  preparePhoto,
  readPhoto,
  removePhoto,
  savePhoto,
} from "../src/apps/contacts/lib/model/photo";

const BOOK = "https://pod.example/alice/contacts/book.ttl";
const JPEG = "\xff\xd8\xff\xe0";
const picture = (start: string, size = 100, type = "") => {
  const bytes = new Uint8Array(Math.max(size, start.length));
  bytes.set([...start].map((char) => char.charCodeAt(0)));
  return new Blob([bytes], { type });
};
function pod(status = 201) {
  const files = new Map<string, Blob>();
  const requests: string[] = [];
  const fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    requests.push(method);
    if (status >= 400) return new Response(null, { status });
    if (method === "PUT") {
      const headers = new Headers(init?.headers);
      expect(headers.get("if-none-match")).toBe("*");
      const body = init?.body;
      if (!(body instanceof Blob)) throw new Error("Expected the photo's bytes");
      expect(headers.get("content-type")).toBe(body.type);
      files.set(url, body);
      return new Response(null, { status });
    }
    const file = files.get(url);
    if (!file) return new Response(null, { status: 404 });
    if (method === "DELETE") files.delete(url);
    return method === "DELETE" ? new Response(null, { status: 204 }) : new Response(file);
  }) as typeof globalThis.fetch;
  return { files, requests, fetch };
}
/** A browser that can open and draw a `width` by `height` picture. */
function browser(
  { width = 4000, height = 3000, context = true } = {},
  output: Blob | null = picture(JPEG, 5000, "image/jpeg"),
) {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => (context ? { fillRect() {}, drawImage() {} } : null),
    toBlob: (done: (blob: Blob | null) => void) => done(output),
  };
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width, height, close })),
  );
  vi.stubGlobal("document", { createElement: () => canvas });
  return { canvas, close };
}
afterEach(() => vi.unstubAllGlobals());

describe("a contact's photo", () => {
  it.each([
    [JPEG, "image/jpeg"],
    ["\x89PNG\r\n\x1a\n", "image/png"],
    ["GIF89a", "image/gif"],
    ["RIFF1234WEBPVP8 ", "image/webp"],
    ["<svg onload=x>", undefined],
    ["\0\0\0\x18ftypheic", undefined],
  ])("goes by its content (%j), whatever the file is called", async (start, type) => {
    expect(await photoType(picture(start, 100, "image/svg+xml"))).toBe(type);
  });
  it("is stored in the address book's own folder, and removed again", async () => {
    const { files, fetch } = pod();
    const small = picture(JPEG, 2000, "text/html");
    const url = await savePhoto(fetch, BOOK, small);
    expect(url).toMatch(/^https:\/\/pod\.example\/alice\/contacts\/photos\/[0-9a-f-]{36}\.jpg$/);
    expect(isStoredPhoto(BOOK, url)).toBe(true);
    expect(files.get(url)?.type).toBe("image/jpeg");
    expect(files.get(url)?.size).toBe(2000);
    const shown = await readPhoto(fetch, BOOK, url, new AbortController().signal);
    expect([shown?.type, shown?.size]).toEqual(["image/jpeg", 2000]);
    await removePhoto(fetch, BOOK, url);
    expect(files.size).toBe(0);
    // Already gone is what was wanted.
    await removePhoto(fetch, BOOK, url);
    expect(await readPhoto(fetch, BOOK, url)).toBeUndefined();
  });
  it("only ever reads or removes a photo of this address book", async () => {
    const { fetch, requests } = pod();
    for (const url of [
      undefined,
      "https://photos.example/a.jpg",
      "https://pod.example/alice/contacts/people.ttl",
      "https://pod.example/alice/contacts/photos/../people.ttl",
    ]) {
      expect(isStoredPhoto(BOOK, url)).toBe(false);
      await removePhoto(fetch, BOOK, url);
      expect(await readPhoto(fetch, BOOK, url)).toBeUndefined();
    }
    expect(requests).toEqual([]);
  });
  it("isn't shown when what is stored there is no picture", async () => {
    const { fetch, files } = pod();
    const url = await savePhoto(fetch, BOOK, picture(JPEG));
    files.set(url, picture("<html>"));
    expect(await readPhoto(fetch, BOOK, url)).toBeUndefined();
  });
  it("reports a refusal, for saving and for removing", async () => {
    const refused = pod(403);
    await expect(savePhoto(refused.fetch, BOOK, picture(JPEG))).rejects.toMatchObject({
      status: 403,
    });
    const url = newPhotoUrl(BOOK, picture(JPEG, 10, "image/jpeg"));
    await expect(removePhoto(refused.fetch, BOOK, url)).rejects.toMatchObject({ status: 403 });
    expect(() => newPhotoUrl(BOOK, picture("<svg", 10, "image/svg+xml"))).toThrow("Prepare");
  });
  it("is made smaller when it is large, and another format is drawn again", async () => {
    const { canvas, close } = browser();
    const made = await preparePhoto(picture(JPEG, PHOTO_MAX_BYTES * 3));
    expect([made.type, made.size]).toEqual(["image/jpeg", 5000]);
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    expect(close).toHaveBeenCalledOnce();
    expect((await preparePhoto(picture("\0\0\0\x18ftypheic"))).type).toBe("image/jpeg");
  });
  it("is kept as it is, up to the limit, where the browser can't make it smaller", async () => {
    const large = picture(JPEG, PHOTO_KEEP_BYTES + 1);
    const kept = async () => (await preparePhoto(large)).size;
    expect(await kept()).toBe(large.size);
    browser({ context: false });
    expect(await kept()).toBe(large.size);
    for (const output of [null, picture("no picture")]) {
      browser({}, output);
      expect(await kept()).toBe(large.size);
    }
    browser();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => Promise.reject(new Error("damaged"))),
    );
    expect(await kept()).toBe(large.size);
    await expect(preparePhoto(picture(JPEG, PHOTO_MAX_BYTES + 1))).rejects.toThrow("too large");
  });
  it("is refused when it is no picture, or far too large to open", async () => {
    await expect(preparePhoto(picture("<svg", 100, "image/png"))).rejects.toThrow(
      "Try a JPEG or PNG.",
    );
    await expect(
      preparePhoto({ size: PHOTO_SOURCE_BYTES + 1 } as unknown as Blob),
    ).rejects.toMatchObject({ name: "ContactPhotoError", message: "That picture is too large." });
  });
});
