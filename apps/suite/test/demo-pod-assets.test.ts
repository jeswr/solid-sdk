// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { afterEach, describe, expect, it, vi } from "vitest";
import { MIN_SONG_SECONDS, songBytes, songMarker } from "@/apps/music/demo/songs/spec";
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

  it("reports a composed song's size without composing it, and composes it when read", async () => {
    const song = { style: "rain", seed: 3, seconds: MIN_SONG_SECONDS } as const;
    expect(assetOf(songMarker(song))).toEqual({ song, size: songBytes(song), path: "" });
    const pod = createDemoPod({
      root,
      seed: [{ path: "a/b.wav", body: songMarker(song), contentType: "audio/wav" }],
    });
    const url = `${root}a/b.wav`;
    const head = await pod.fetch(url, { method: "HEAD" });
    expect(head.headers.get("content-length")).toBe(String(songBytes(song)));
    const copy = await pod.fetch(url, { headers: { "X-Solid-Demo-Copy": "stored" } });
    expect(copy.headers.get("content-length")).toBe(String(songMarker(song).byteLength));
    expect(copy.headers.get("etag")).toBe(head.headers.get("etag"));
    expect(new Uint8Array(await copy.arrayBuffer())).toEqual(songMarker(song));
    for (const known of ["*", head.headers.get("etag") ?? ""]) {
      const same = await pod.fetch(url, {
        headers: { "If-None-Match": known, "X-Solid-Demo-Copy": "stored" },
      });
      expect(same.status).toBe(304);
      expect(same.body).toBeNull();
    }
    const wav = new Uint8Array(await (await pod.fetch(url)).arrayBuffer());
    expect(wav.byteLength).toBe(songBytes(song));
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
  });

  it("keeps a copy of a composed song as the song, and a changed one as it is", async () => {
    const song = { style: "garden", seed: 8, seconds: MIN_SONG_SECONDS } as const;
    const pod = createDemoPod({
      root,
      seed: [{ path: "a/b.wav", body: songMarker(song), contentType: "audio/wav" }],
    });
    const put = (name: string, body: Uint8Array<ArrayBuffer>) =>
      pod.fetch(`${root}a/${name}`, {
        method: "PUT",
        headers: { "content-type": "audio/wav" },
        body,
      });
    const wav = new Uint8Array(await (await pod.fetch(`${root}a/b.wav`)).arrayBuffer());
    expect((await put("copy.wav", wav)).status).toBe(201);
    const changed = wav.slice();
    changed[changed.length - 1] = (changed.at(-1) as number) ^ 1;
    expect((await put("changed.wav", changed)).status).toBe(201);
    const stored = new Map(pod.snapshot().resources);
    expect(stored.get(`${root}a/copy.wav`)?.body).toEqual(songMarker(song));
    expect(stored.get(`${root}a/changed.wav`)?.body.byteLength).toBe(wav.byteLength);
    const copy = new Uint8Array(await (await pod.fetch(`${root}a/copy.wav`)).arrayBuffer());
    expect(Buffer.compare(copy, wav)).toBe(0);
  });
});
