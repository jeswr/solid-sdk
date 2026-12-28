// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { revalidated } from "../src/lib/session/revalidate";

const url = "https://pod.example/notes/first.ttl";

describe("revalidated", () => {
  // Firefox showed a list without the note that was just saved: the folder's earlier answer had no
  // Cache-Control, so the browser reused it after a reload.
  it("asks the pod before a stored answer to a read is used", () => {
    const headers = { accept: "text/turtle" };
    expect(revalidated(url)).toEqual({ cache: "no-cache" });
    expect(revalidated(url, { headers })).toEqual({ headers, cache: "no-cache" });
    expect(revalidated(url, { method: "head" })).toEqual({ method: "head", cache: "no-cache" });
    expect(revalidated(new Request(url))).toEqual({ cache: "no-cache" });
  });

  it("reads a folder afresh, whose version can stay the same when a file in it changes", () => {
    expect(revalidated("https://pod.example/notes/?a=b")).toEqual({ cache: "no-store" });
    expect(revalidated(new URL("https://pod.example/notes/"))).toEqual({ cache: "no-store" });
  });

  it("leaves writes, and a caller's own choice, alone", () => {
    const write = { method: "PUT", body: "a" };
    expect(revalidated(url, write)).toBe(write);
    expect(revalidated(new Request(url, { method: "DELETE" }))).toBeUndefined();
    const stored = { cache: "force-cache" } as const;
    expect(revalidated(url, stored)).toBe(stored);
    expect(revalidated(new Request(url, { cache: "no-store" }))).toBeUndefined();
  });
});
