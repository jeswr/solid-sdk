// AUTHORED-BY Claude Opus 5.6
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import type { DriveClient, DriveItem } from "@/apps/drive/lib/client/client";
import { markdownHtml } from "@/apps/drive/lib/preview/markdown";
import { zipEntries } from "@/apps/drive/lib/preview/zip";
import { FIT, swipe, within, zoomAt } from "@/apps/drive/lib/preview/zoom";
import { readAhead, takePicture } from "@/apps/drive/state/picture-cache";

describe("Markdown previews", () => {
  it("keep words and structure", () => {
    const html = markdownHtml(
      "# Notes\n\nSome **bold** text.\n\n- [x] done\n- [ ] not yet\n\n| a | b |\n|---|---|\n| 1 | 2 |",
    );
    expect(html).toContain("<h1>Notes</h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<td>2</td>");
    expect(html).toContain("☑");
    expect(html).toContain("☐");
  });
  it("never run a script, load a picture or keep a dangerous link", () => {
    const html = markdownHtml(
      [
        "<script>alert(1)</script>",
        '<b onclick="alert(1)" style="position:fixed">hi</b>',
        "![A boat](https://tracker.example/pixel.png)",
        "[bad](javascript:alert(1)) [file](other.md) [ok](https://example.org/)",
        '<iframe src="https://evil.example"></iframe><svg onload="x()"></svg>',
      ].join("\n\n"),
    );
    expect(html).not.toMatch(/script|onclick|onload|style=|<img|tracker|iframe|<svg|other\.md/i);
    expect(html).toContain("A boat");
    expect(html).toMatch(/href="https:\/\/example\.org\/"[^>]*rel="noopener noreferrer"/);
  });
});

it("lists what is in a ZIP without unpacking it", () => {
  const bytes = zipSync({
    "photos/b.jpg": strToU8("12345"),
    "a.txt": strToU8("hello there"),
    "__MACOSX/a.txt": strToU8("x"),
  });
  expect(zipEntries(bytes)).toEqual({
    total: 2,
    entries: [
      { path: "a.txt", size: 11 },
      { path: "photos/b.jpg", size: 5 },
    ],
  });
  expect(() => zipEntries(strToU8("not a zip"))).toThrow();
});

describe("zooming a picture", () => {
  const frame = { width: 400, height: 300 };
  it("keeps the spot under the pointer still, and stops at the ends", () => {
    const at = { x: 100, y: 50 };
    const zoomed = zoomAt(FIT, 2, at);
    // The picture point under the pointer: (point - offset) / scale, before and after.
    expect((at.x - zoomed.x) / zoomed.scale).toBe(100);
    expect((at.y - zoomed.y) / zoomed.scale).toBe(50);
    expect(zoomAt(FIT, 100, at).scale).toBe(8);
    expect(zoomAt(zoomed, 0.1, at).scale).toBe(1);
  });
  it("cannot be dragged out of sight", () => {
    const picture = { width: 400, height: 200 };
    expect(within({ scale: 2, x: 900, y: -900 }, picture, frame)).toEqual({
      scale: 2,
      x: 200,
      y: -50,
    });
    expect(within({ scale: 1, x: 30, y: 30 }, picture, frame)).toEqual(FIT);
  });
  it("tells a swipe from a tap and from scrolling", () => {
    expect(swipe(-120, 10)).toBe(1);
    expect(swipe(120, -10)).toBe(-1);
    expect(swipe(-20, 0)).toBe(0);
    expect(swipe(-80, 90)).toBe(0);
  });
});

describe("pictures read ahead", () => {
  const storageUrl = "https://me.example/";
  const item: DriveItem = {
    url: `${storageUrl}drive/a.jpg`,
    name: "a.jpg",
    kind: "file",
    contentType: "image/jpeg",
    size: 1000,
  };
  const fake = () => {
    const readVersion = vi.fn(async () => ({ body: new Blob(["x"]), etag: '"1"' }));
    return { client: { storageUrl, readVersion } as unknown as DriveClient, readVersion };
  };
  it("are used only at the version they were read at", async () => {
    const { client, readVersion } = fake();
    readAhead(client, item);
    readAhead(client, item);
    expect(readVersion).toHaveBeenCalledOnce();
    expect(await takePicture(client, item.url, '"1"')).toBeInstanceOf(Blob);
    expect(await takePicture(client, item.url, '"2"')).toBeUndefined();
    expect(await takePicture(client, item.url, '"1"')).toBeUndefined();
  });
  it("are never announced items, another person's, huge, or not pictures", () => {
    const { client, readVersion } = fake();
    readAhead(client, { ...item, announced: true } as DriveItem);
    readAhead(client, { ...item, url: "https://bob.example/a.jpg" });
    readAhead(client, { ...item, size: 50_000_000 });
    readAhead(client, { ...item, name: "a.txt", contentType: "text/plain" });
    readAhead(client, undefined);
    expect(readVersion).not.toHaveBeenCalled();
  });
});
