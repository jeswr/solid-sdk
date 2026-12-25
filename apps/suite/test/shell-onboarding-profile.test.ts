// AUTHORED-BY Claude Opus 5.5
import { Parser } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  loadProfileEditor,
  MAX_PHOTO_BYTES,
  photoUrlFor,
  READ_ONLY_PROFILE,
} from "../src/shell/onboarding/profile";
import type { SuiteAccount } from "../src/shell/session/types";

const doc = "https://pods.example/sam/profile/card";
const webId = `${doc}#me`;
const account: SuiteAccount = {
  id: "solid:sam",
  webId,
  name: "sam",
  storageUrl: "https://pods.example/sam/",
  issuer: "https://pods.example/",
  kind: "solid",
};
const profile = `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#me> a foaf:Person; foaf:name "sam"; solid:oidcIssuer <https://pods.example/>.`;

function server(headers: Record<string, string> = {}, status = 200) {
  const puts: Request[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET")
      return new Response(profile, {
        status,
        headers: {
          "content-type": "text/turtle",
          "wac-allow": 'user="read write", public="read"',
          etag: '"v1"',
          ...headers,
        },
      });
    puts.push(request);
    return new Response(null, { status: 205, headers: { etag: `"v${puts.length + 1}"` } });
  });
  return { fetch, puts };
}

async function written(request: Request | undefined) {
  return new Parser({ baseIRI: doc }).parse(await (request as Request).text());
}

describe("onboarding profile editor", () => {
  it("is read-only for demo sessions, unreadable profiles and missing write access", async () => {
    const f = server();
    expect(await loadProfileEditor({ ...account, kind: "demo" }, f.fetch)).toBe(READ_ONLY_PROFILE);
    expect(await loadProfileEditor({ ...account, webId: "not a url" }, f.fetch)).toBe(
      READ_ONLY_PROFILE,
    );
    expect(await loadProfileEditor({ ...account, webId: "urn:x:y" }, f.fetch)).toBe(
      READ_ONLY_PROFILE,
    );
    expect(await loadProfileEditor(account, server({}, 403).fetch)).toBe(READ_ONLY_PROFILE);
    expect(await loadProfileEditor(account, server({ "wac-allow": 'user="read"' }).fetch)).toBe(
      READ_ONLY_PROFILE,
    );
    expect(await loadProfileEditor(account, server({ "wac-allow": "broken" }).fetch)).toBe(
      READ_ONLY_PROFILE,
    );
    const noEtag = server();
    noEtag.fetch.mockImplementationOnce(
      async () =>
        new Response(profile, {
          headers: { "content-type": "text/turtle", "wac-allow": 'user="write"' },
        }),
    );
    expect(await loadProfileEditor(account, noEtag.fetch)).toBe(READ_ONLY_PROFILE);
    const failing = vi.fn<typeof globalThis.fetch>(async () => {
      throw new Error("offline");
    });
    expect(await loadProfileEditor(account, failing)).toBe(READ_ONLY_PROFILE);
  });

  it("offers a profile in the account's own storage when the server sends no WAC-Allow", async () => {
    // Servers with ACP send none, so the first run said the name couldn't be changed.
    const plain = async () =>
      new Response(profile, { headers: { "content-type": "text/turtle", etag: '"v1"' } });
    expect((await loadProfileEditor(account, plain)).writable).toBe(true);
    const elsewhere = { ...account, storageUrl: "https://files.example/sam/" };
    expect(await loadProfileEditor(elsewhere, plain)).toBe(READ_ONLY_PROFILE);
  });

  it("saves the name conditionally and keeps the other statements", async () => {
    const f = server();
    const editor = await loadProfileEditor(account, f.fetch, {
      signal: new AbortController().signal,
    });
    expect(editor.writable).toBe(true);
    await editor.saveName?.("  Sam River ");
    expect(f.puts[0]?.headers.get("if-match")).toBe('"v1"');
    const quads = await written(f.puts[0]);
    const value = (predicate: string) =>
      quads.find((quad) => quad.predicate.value === predicate)?.object.value;
    expect(value("http://xmlns.com/foaf/0.1/name")).toBe("Sam River");
    expect(value("http://www.w3.org/2006/vcard/ns#fn")).toBe("Sam River");
    expect(value("http://www.w3.org/ns/solid/terms#oidcIssuer")).toBe("https://pods.example/");
    // The next write chains on the returned ETag.
    await editor.saveName?.("Sam");
    expect(f.puts[1]?.headers.get("if-match")).toBe('"v2"');
    await expect(editor.saveName?.("  ")).rejects.toThrow("Enter a name.");
  });

  it("uploads a photo beside the profile and links it", async () => {
    const f = server();
    const editor = await loadProfileEditor(account, f.fetch, { now: () => 42 });
    await expect(
      editor.uploadPhoto?.(new File(["x"], "me.png", { type: "image/png" })),
    ).resolves.toMatch(/photo-/);
    expect(f.puts[0]?.url).toBe("https://pods.example/sam/profile/photo-42.png");
    expect(f.puts[0]?.headers.get("if-none-match")).toBe("*");
    const quads = await written(f.puts[1]);
    expect(
      quads.find((quad) => quad.predicate.value === "http://www.w3.org/2006/vcard/ns#hasPhoto")
        ?.object.value,
    ).toBe("https://pods.example/sam/profile/photo-42.png");
  });

  it("refuses unsupported or large photos and reports failed writes", async () => {
    const f = server();
    const editor = await loadProfileEditor(account, f.fetch);
    await expect(
      editor.uploadPhoto?.(new File(["x"], "a.svg", { type: "image/svg+xml" })),
    ).rejects.toThrow("JPEG");
    const big = new File(["x"], "a.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: MAX_PHOTO_BYTES + 1 });
    await expect(editor.uploadPhoto?.(big)).rejects.toThrow("5 MB");
    f.fetch.mockImplementationOnce(async () => new Response(null, { status: 403 }));
    await expect(
      editor.uploadPhoto?.(new File(["x"], "a.jpg", { type: "image/jpeg" })),
    ).rejects.toThrow("couldn't upload");
    f.fetch.mockImplementationOnce(async () => new Response(null, { status: 500 }));
    await expect(editor.saveName?.("Sam")).rejects.toThrow("couldn't save");
    // A failed write does not block the next one.
    await editor.saveName?.("Sam");
    expect(f.puts.at(-1)?.headers.get("if-match")).toBe('"v1"');
  });

  it("saves again on a server that doesn't say which version a save made", async () => {
    // Community Solid Server answers a PUT without an ETag, so a photo added after changing the
    // name was always refused with "Your profile changed somewhere else".
    let stored = profile;
    let version = 1;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const request = new Request(input, init);
      const etag = `"v${version}"`;
      if (request.method === "GET")
        return new Response(stored, { headers: { "content-type": "text/turtle", etag } });
      if (request.headers.get("if-match") !== etag) return new Response(null, { status: 412 });
      stored = await request.text();
      version++;
      return new Response(null, { status: 205 });
    });
    const editor = await loadProfileEditor(account, fetch);
    await editor.saveName?.("Sam R");
    await editor.saveName?.("Sam River");
    expect(stored).toContain("Sam River");
    // The suite links its settings to a new profile while the step is open: that is kept.
    stored +=
      "\n<#me> <http://www.w3.org/2000/01/rdf-schema#seeAlso> <https://pods.example/sam/more> .";
    version++;
    await editor.saveName?.("Sam");
    expect(stored).toContain("https://pods.example/sam/more");
  });

  it("says so when the profile keeps changing, or can't be read again", async () => {
    const f = server();
    const editor = await loadProfileEditor(account, f.fetch);
    const answer = f.fetch.getMockImplementation() as typeof globalThis.fetch;
    f.fetch.mockImplementation(async (input, init) =>
      init?.method === "PUT" ? new Response(null, { status: 412 }) : answer(input, init),
    );
    await expect(editor.saveName?.("Sam")).rejects.toThrow("changed somewhere else");
    f.fetch.mockImplementation(async () => new Response(null, { status: 503 }));
    await expect(editor.saveName?.("Sam")).rejects.toThrow("couldn't save that");
    f.fetch.mockImplementation(answer);
    await editor.saveName?.("Sam");
    expect(f.puts).toHaveLength(1);
  });

  it("names photos by type", () => {
    expect(photoUrlFor(doc, "image/webp", 1)).toBe("https://pods.example/sam/profile/photo-1.webp");
    expect(photoUrlFor(doc, "text/plain", 1)).toBeNull();
  });
});
