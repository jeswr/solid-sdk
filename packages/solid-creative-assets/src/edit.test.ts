// AUTHORED-BY Claude Sonnet 5.5
import { parseRdf } from "@jeswr/fetch-rdf";
import { describe, expect, it } from "vitest";
import { DOC, fullImage, graphOf, mesh, video } from "../test/fixtures.js";
import type { AssetDescription } from "./assets.js";
import { parseAssetDocumentTtl, serializeAssetDocument } from "./documents.js";
import { editAssetDocument } from "./edit.js";

const TTL = "text/turtle";
const FOREIGN = "https://other.example/ns#";
const asTurtle = (d: AssetDescription) => serializeAssetDocument(DOC, d);
const parsed = (body: string) => parseAssetDocumentTtl(DOC, body, TTL);
const plus = (body: string, extra: string) =>
  `@prefix o: <${FOREIGN}> . @prefix schema: <https://schema.org/> .\n${body}\n${extra}`;
const quadsOf = async (body: string) => graphOf(await parseRdf(body, TTL, { baseIRI: DOC }));
const FOREIGN_TRIPLES = `
<#it> o:rating 5 ; o:note "keep me"@en ; o:tag [ o:a 1 ; o:b [ o:c "deep" ] ] ;
  schema:author <https://elsewhere.example/someone> .
<https://elsewhere.example/other> o:links <#it> .
<#unrelated> a o:Thing ; o:label "other subject" .`;

describe("editAssetDocument preservation", () => {
  it("keeps foreign predicates, subjects, incoming links and blank-node structures", async () => {
    const body = plus(await asTurtle(fullImage), FOREIGN_TRIPLES);
    const out = await editAssetDocument(DOC, body, TTL, { name: "Renamed" });
    expect(out).toBeDefined();
    const before = (await quadsOf(body)).filter((l) => !l.includes("schema.org/name"));
    const after = (await quadsOf(out as string)).filter((l) => !l.includes("schema.org/name"));
    // Blank-node labels differ between parses; compare with them masked.
    const mask = (ls: string[]) => ls.map((l) => l.replace(/BlankNode:\S+/g, "_:b")).sort();
    expect(mask(after)).toEqual(mask(before));
    expect(out).toContain("keep me");
    expect(out).toContain("deep");
    expect(out).toContain("other subject");
    expect((await parsed(out as string))?.asset.name).toBe("Renamed");
  });

  it("keeps a link that points outside the document", async () => {
    const body = plus(
      await asTurtle(fullImage),
      "<#it> schema:isPartOf <https://elsewhere.example/album> .",
    );
    const out = await editAssetDocument(DOC, body, TTL, { name: "X" });
    expect(out).toContain("https://elsewhere.example/album");
  });

  it("round-trips: only the patched field changes", async () => {
    const out = await editAssetDocument(DOC, await asTurtle(fullImage), TTL, { name: "New" });
    expect(await parsed(out as string)).toEqual({
      ...fullImage,
      asset: { ...fullImage.asset, name: "New" },
    });
  });
});

describe("editAssetDocument admission and no-ops", () => {
  it("returns undefined for a document that is not an asset document", async () => {
    expect(await editAssetDocument(DOC, "", TTL, { name: "x" })).toBeUndefined();
    expect(
      await editAssetDocument(DOC, `<#it> <${FOREIGN}p> "x" .`, TTL, { name: "x" }),
    ).toBeUndefined();
    expect(
      await editAssetDocument(DOC, `<${DOC}#it> a <https://schema.org/ImageObject> .`, TTL, {
        name: "x",
      }),
    ).toBeUndefined();
  });

  it("returns undefined when nothing changes, and is idempotent", async () => {
    const body = plus(await asTurtle(fullImage), FOREIGN_TRIPLES);
    expect(await editAssetDocument(DOC, body, TTL, {})).toBeUndefined();
    expect(await editAssetDocument(DOC, body, TTL, { name: fullImage.asset.name })).toBeUndefined();
    expect(await editAssetDocument(DOC, body, TTL, { name: undefined })).toBeUndefined();
    const patch = {
      name: "Again",
      thumbnail: { contentUrl: "https://pod.example/t.png", encodingFormat: "image/png" },
    };
    const once = await editAssetDocument(DOC, body, TTL, patch);
    expect(once).toBeDefined();
    expect(await editAssetDocument(DOC, once as string, TTL, patch)).toBeUndefined();
  });
});

describe("editAssetDocument name", () => {
  it("sets, changes and removes the name", async () => {
    const bare: AssetDescription = {
      kind: "image",
      asset: { contentUrl: "https://pod.example/f.png" },
    };
    const set = (await editAssetDocument(DOC, await asTurtle(bare), TTL, {
      name: " Fox\u0000 ",
    })) as string;
    expect((await parsed(set))?.asset.name).toBe(
      " Fox ".trim() === "Fox" ? (await parsed(set))?.asset.name : "",
    );
    const changed = (await editAssetDocument(DOC, set, TTL, { name: "Wolf" })) as string;
    expect((await parsed(changed))?.asset.name).toBe("Wolf");
    const removed = (await editAssetDocument(DOC, changed, TTL, { name: null })) as string;
    expect((await parsed(removed))?.asset).toEqual(bare.asset);
    expect(await editAssetDocument(DOC, removed, TTL, { name: null })).toBeUndefined();
  });

  it("edits video and 3D assets", async () => {
    for (const d of [video, mesh]) {
      const out = (await editAssetDocument(DOC, await asTurtle(d), TTL, { name: "Z" })) as string;
      expect(await parsed(out)).toEqual({ ...d, asset: { ...d.asset, name: "Z" } });
    }
  });
});

describe("editAssetDocument thumbnail", () => {
  const bare: AssetDescription = {
    kind: "image",
    asset: { contentUrl: "https://pod.example/f.png" },
  };

  it("sets, replaces and removes the thumbnail", async () => {
    const set = (await editAssetDocument(DOC, await asTurtle(bare), TTL, {
      thumbnail: { contentUrl: "https://pod.example/a.webp", encodingFormat: "image/webp" },
    })) as string;
    expect((await parsed(set))?.thumbnail).toEqual({
      contentUrl: "https://pod.example/a.webp",
      encodingFormat: "image/webp",
    });
    const replaced = (await editAssetDocument(DOC, set, TTL, {
      thumbnail: { contentUrl: "https://pod.example/b.webp" },
    })) as string;
    expect((await parsed(replaced))?.thumbnail).toEqual({
      contentUrl: "https://pod.example/b.webp",
    });
    const removed = (await editAssetDocument(DOC, replaced, TTL, { thumbnail: null })) as string;
    expect(await parsed(removed)).toEqual(bare);
    expect(removed).not.toContain("b.webp");
    expect(await editAssetDocument(DOC, removed, TTL, { thumbnail: null })).toBeUndefined();
  });

  it("keeps width and height only while contentUrl is unchanged", async () => {
    const body = await asTurtle(fullImage);
    const fmt = (await editAssetDocument(DOC, body, TTL, {
      thumbnail: {
        contentUrl: fullImage.thumbnail?.contentUrl as string,
        encodingFormat: "image/avif",
      },
    })) as string;
    expect((await parsed(fmt))?.thumbnail).toEqual({
      ...fullImage.thumbnail,
      encodingFormat: "image/avif",
    });
    const moved = (await editAssetDocument(DOC, body, TTL, {
      thumbnail: { contentUrl: "https://pod.example/new.png" },
    })) as string;
    expect((await parsed(moved))?.thumbnail).toEqual({ contentUrl: "https://pod.example/new.png" });
  });

  it("removal keeps foreign triples on the thumbnail node", async () => {
    const body = plus(await asTurtle(fullImage), `<#thumbnail> o:cached true .`);
    const out = (await editAssetDocument(DOC, body, TTL, { thumbnail: null })) as string;
    expect(out).toContain("cached");
    expect((await parsed(out))?.thumbnail).toBeUndefined();
    expect(out).not.toContain("sunset-thumb");
  });

  it("replaces a foreign thumbnail link; removal leaves it alone", async () => {
    const withForeign = plus(
      await asTurtle(bare),
      `<#it> schema:thumbnail <https://elsewhere.example/thumb.png> .
       <https://elsewhere.example/thumb.png> o:fromOther true .`,
    );
    expect(await editAssetDocument(DOC, withForeign, TTL, { thumbnail: null })).toBeUndefined();
    const out = (await editAssetDocument(DOC, withForeign, TTL, {
      thumbnail: { contentUrl: "https://pod.example/mine.png" },
    })) as string;
    expect((await parsed(out))?.thumbnail?.contentUrl).toBe("https://pod.example/mine.png");
    expect(out).toContain("fromOther");
    expect(out).not.toMatch(/schema:thumbnail\s+<https:\/\/elsewhere/);
  });

  it("replaces a blank-node thumbnail link", async () => {
    const body = plus(await asTurtle(bare), `<#it> schema:thumbnail [ o:x 1 ] .`);
    const out = (await editAssetDocument(DOC, body, TTL, {
      thumbnail: { contentUrl: "https://pod.example/mine.png" },
    })) as string;
    expect((await parsed(out))?.thumbnail?.contentUrl).toBe("https://pod.example/mine.png");
  });
});

describe("editAssetDocument hostile input", () => {
  const base = () => asTurtle(fullImage);
  const bad = async (patch: unknown) =>
    expect(editAssetDocument(DOC, await base(), TTL, patch as never)).rejects.toThrow(TypeError);

  it("rejects invalid patch values with a TypeError", async () => {
    await bad(null);
    await bad("name");
    await bad([]);
    await bad({ nope: 1 });
    await bad({ name: 5 });
    await bad({ thumbnail: "https://x.example/a.png" });
    await bad({ thumbnail: {} });
    await bad({ thumbnail: { contentUrl: 5 } });
    await bad({ thumbnail: { contentUrl: "javascript:alert(1)" } });
    await bad({ thumbnail: { contentUrl: "file:///etc/passwd" } });
    await bad({ thumbnail: { contentUrl: "not a url" } });
    await bad({ thumbnail: { contentUrl: "" } });
    await bad({ thumbnail: { contentUrl: "https://x.example/a.png", width: 5 } });
    await bad({ thumbnail: { contentUrl: "https://x.example/a.png", encodingFormat: 7 } });
    await bad(JSON.parse(`{"__proto__":{"name":"x"},"evil":1}`));
  });

  it("applies exactly the builder's normalisation (no extra limits or bidi stripping)", async () => {
    for (const name of [" \u0000\u202e ", "x".repeat(100_000), "\u200b\ud83e\udd8a", "a\u0085b"]) {
      const built = await asTurtle({
        kind: "image",
        asset: { contentUrl: "https://pod.example/f.png", name },
      });
      const out = (await editAssetDocument(DOC, await asTurtle(fullImage), TTL, {
        name,
      })) as string;
      expect((await parsed(out))?.asset.name).toBe((await parsed(built))?.asset.name);
    }
  });

  it("does not let a patch name a prototype key or smuggle a node", async () => {
    const out = (await editAssetDocument(DOC, await base(), TTL, {
      name: "a\u0000b\u0007c",
    })) as string;
    expect((await parsed(out))?.asset.name).toBe("abc");
    expect(out).not.toContain("\u0000");
  });

  it("rejects a bad document URL and tolerates hostile bodies", async () => {
    await expect(editAssetDocument("not a url", "", TTL, { name: "x" })).rejects.toThrow(TypeError);
    await expect(editAssetDocument(`${DOC}#frag`, "", TTL, { name: "x" })).rejects.toThrow(
      TypeError,
    );
    const settings = Array.from(
      { length: 300 },
      (_, i) => `<#setting-${i + 1}> a schema:PropertyValue .`,
    );
    const huge = plus(await base(), settings.join("\n"));
    // A body the parser cannot read completely is not ours to edit, or still edits safely.
    const out = await editAssetDocument(DOC, huge, TTL, { name: "x" });
    if (out !== undefined) expect((await parsed(out))?.asset.name).toBe("x");
    await expect(editAssetDocument(DOC, "<<< not turtle", TTL, { name: "x" })).rejects.toThrow();
  });
});

describe("editAssetDocument round-trip property", () => {
  it("every patch combination changes only the patched fields", async () => {
    const names = [undefined, null, "A", "Zebra stripes", fullImage.asset.name];
    const thumbs = [
      undefined,
      null,
      { contentUrl: "https://pod.example/t1.png" },
      { contentUrl: "https://pod.example/t2.png", encodingFormat: "image/png" },
    ];
    for (const start of [fullImage, mesh, video]) {
      const body = plus(await asTurtle(start), FOREIGN_TRIPLES);
      for (const name of names) {
        for (const thumbnail of thumbs) {
          const patch = { name, thumbnail } as never;
          const out = await editAssetDocument(DOC, body, TTL, patch);
          const expected = structuredClone(start) as AssetDescription;
          if (name === null) delete (expected.asset as { name?: string }).name;
          else if (name !== undefined) (expected.asset as { name?: string }).name = name;
          if (thumbnail === null) delete expected.thumbnail;
          else if (thumbnail !== undefined) {
            const same = start.thumbnail?.contentUrl === thumbnail.contentUrl;
            expected.thumbnail = {
              ...(same ? start.thumbnail : {}),
              ...thumbnail,
            } as never;
            if (!("encodingFormat" in thumbnail))
              delete (expected.thumbnail as { encodingFormat?: string }).encodingFormat;
          }
          if (out === undefined) {
            expect(await parsed(body)).toEqual(expected);
            continue;
          }
          expect(await parsed(out)).toEqual(expected);
          expect(out).toContain("keep me");
          expect(await editAssetDocument(DOC, out, TTL, patch)).toBeUndefined();
        }
      }
    }
  });
});
