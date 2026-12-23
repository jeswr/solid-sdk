// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { assetMarker, assetOf, storedSize } from "@/lib/demo-pod/assets";
import { createDemoPod } from "@/lib/demo-pod/pod";

const root = "https://alice.demo.pod/";
const asset = { path: "/samples/photos/canal-1.webp", size: 4 };

describe("demo assets", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads back only markers of its own samples", () => {
    expect(assetOf(assetMarker(asset))).toEqual(asset);
    const encode = (text: string) => new TextEncoder().encode(text);
    const marker = (value: unknown) =>
      encode(`solid-suite-demo-asset:${typeof value === "string" ? value : JSON.stringify(value)}`);
    for (const body of [
      encode(""),
      encode("plain text"),
      encode("solid"),
      encode("s".repeat(600)),
      marker("{"),
      marker(null),
      marker({ path: "https://example.org/a.png", size: 1 }),
      marker({ path: "//example.org/a.png", size: 1 }),
      marker({ path: "/samples/../secret.png", size: 1 }),
      marker({ path: asset.path, size: 0 }),
    ])
      expect(assetOf(body)).toBeUndefined();
    expect(storedSize(encode("abc"))).toBe(3);
    expect(() => assetMarker({ path: "/other.png", size: 1 })).toThrow(TypeError);
  });

  it("reports the asset's size without loading it, and streams it when read", async () => {
    const load = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4])));
    vi.stubGlobal("fetch", load);
    const pod = createDemoPod({
      root,
      seed: [{ path: "a/b.webp", body: assetMarker(asset), contentType: "image/webp" }],
    });
    const url = `${root}a/b.webp`;
    const head = await pod.fetch(url, { method: "HEAD" });
    expect(head.headers.get("content-length")).toBe("4");
    expect(await (await pod.fetch(`${root}a/`)).text()).toContain("posix:size 4");
    expect(load).not.toHaveBeenCalled();
    const read = await pod.fetch(url);
    expect(read.headers.get("content-type")).toBe("image/webp");
    expect([...new Uint8Array(await read.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    expect(load).toHaveBeenCalledWith(asset.path);
  });

  it("breaks the body off when the asset cannot be loaded", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    const pod = createDemoPod({
      root,
      seed: [{ path: "b.webp", body: assetMarker(asset), contentType: "image/webp" }],
    });
    await expect((await pod.fetch(`${root}b.webp`)).arrayBuffer()).rejects.toThrow("unavailable");
  });
});
