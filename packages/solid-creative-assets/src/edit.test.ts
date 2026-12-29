// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.6
import { isDeepStrictEqual } from "node:util";
import { parseRdf } from "@jeswr/fetch-rdf";
import { describe, expect, it } from "vitest";
import { audio, DOC, fullImage, graphOf, mesh, video } from "../test/fixtures.js";
import type { AssetDescription } from "./assets.js";
import { parseAssetDocumentTtl, serializeAssetDocument } from "./documents.js";
import { AssetEditRefusedError, editAssetDocument } from "./edit.js";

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
    expect((await parsed(set))?.asset.name).toBe("Fox");
    const changed = (await editAssetDocument(DOC, set, TTL, { name: "Wolf" })) as string;
    expect((await parsed(changed))?.asset.name).toBe("Wolf");
    const removed = (await editAssetDocument(DOC, changed, TTL, { name: null })) as string;
    expect((await parsed(removed))?.asset).toEqual(bare.asset);
    expect(await editAssetDocument(DOC, removed, TTL, { name: null })).toBeUndefined();
  });

  it("edits video, audio and 3D assets", async () => {
    for (const d of [video, audio, mesh]) {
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
    for (const name of ["x".repeat(100_000), "\u200b\ud83e\udd8a", "a\u0085b"]) {
      const built = await asTurtle({
        kind: "image",
        asset: { contentUrl: "https://pod.example/f.png", name },
      });
      const out = (await editAssetDocument(DOC, await asTurtle(fullImage), TTL, {
        name,
      })) as string;
      expect((await parsed(out))?.asset.name).toBe(
        (await parsed(built))?.asset.name?.replace(
          /^[\s\u200b-\u200d\u2060\ufeff]+|[\s\u200b-\u200d\u2060\ufeff]+$/g,
          "",
        ),
      );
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
    const out = (await editAssetDocument(DOC, huge, TTL, { name: "x" })) as string;
    expect((await parsed(out))?.asset.name).toBe("x");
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
    for (const start of [fullImage, mesh, video, audio]) {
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
          const noop = isDeepStrictEqual(expected, await parsed(body));
          expect(out === undefined).toBe(noop);
          if (out === undefined) continue;
          expect(await parsed(out)).toEqual(expected);
          expect(out).toContain("keep me");
          expect(await editAssetDocument(DOC, out, TTL, patch)).toBeUndefined();
        }
      }
    }
  });
});

const mask = (ls: string[]) => ls.map((l) => l.replace(/BlankNode:\S+/g, "_:b")).sort();
/** Full quad-set difference between input and output; no predicate filtering. */
async function delta(input: string, output: string) {
  const a = mask(await quadsOf(input));
  const b = mask(await quadsOf(output));
  const minus = (x: string[], y: string[]) => {
    const rest = [...y];
    return x.filter((l) => {
      const i = rest.indexOf(l);
      if (i < 0) return true;
      rest.splice(i, 1);
      return false;
    });
  };
  return { removed: minus(a, b), added: minus(b, a) };
}
const it0 = `${DOC}#it`;
const refused = (p: Promise<unknown>, reason: string) =>
  p.then(
    () => {
      throw new Error("expected a refusal");
    },
    (e) => {
      expect(e).toBeInstanceOf(AssetEditRefusedError);
      expect((e as AssetEditRefusedError).reason).toBe(reason);
    },
  );

describe("review findings", () => {
  const bare: AssetDescription = {
    kind: "image",
    asset: { contentUrl: "https://pod.example/f.png" },
  };

  it("F1: only the four thumbnail fields and class are replaced; foreign triples stay", async () => {
    const body = plus(
      await asTurtle(fullImage),
      `<#thumbnail> schema:name "T" ; schema:description "d" ; schema:keywords "k" ;
        schema:creator <https://x.example/c> ; o:n [ o:deep 1 ] ; schema:thumbnail [ o:inner 2 ] .`,
    );
    const out = (await editAssetDocument(DOC, body, TTL, {
      thumbnail: {
        contentUrl: fullImage.thumbnail?.contentUrl as string,
        encodingFormat: "image/avif",
      },
    })) as string;
    const d = await delta(body, out);
    expect(d.removed).toHaveLength(1);
    expect(d.removed[0]).toContain("image/webp");
    expect(d.added).toHaveLength(1);
    expect(d.added[0]).toContain("image/avif");
    const gone = (await editAssetDocument(DOC, body, TTL, { thumbnail: null })) as string;
    const g = await delta(body, gone);
    expect(g.removed).toHaveLength(6); // link, class, contentUrl, encodingFormat, width, height
    expect(g.added).toEqual([]);
  });

  it("F1: an unlinked #thumbnail node is never touched; setting over it is refused", async () => {
    const body = plus(
      await asTurtle(bare),
      `<#thumbnail> a schema:ImageObject ; schema:contentUrl <https://x.example/a.png> ; schema:name "mine" .`,
    );
    expect(await editAssetDocument(DOC, body, TTL, { thumbnail: null })).toBeUndefined();
    await refused(
      editAssetDocument(DOC, body, TTL, { thumbnail: { contentUrl: "https://pod.example/n.png" } }),
      "foreign-thumbnail",
    );
  });

  it("F1: a foreign thumbnail link is not replaced; removal leaves it alone", async () => {
    for (const link of ["<https://elsewhere.example/t.png>", "[ o:x 1 ]"]) {
      const body = plus(await asTurtle(bare), `<#it> schema:thumbnail ${link} .`);
      expect(await editAssetDocument(DOC, body, TTL, { thumbnail: null })).toBeUndefined();
      await refused(
        editAssetDocument(DOC, body, TTL, {
          thumbnail: { contentUrl: "https://pod.example/n.png" },
        }),
        "foreign-thumbnail",
      );
    }
    const two = plus(
      await asTurtle(fullImage),
      `<#it> schema:thumbnail <https://elsewhere.example/t.png> .`,
    );
    await refused(
      editAssetDocument(DOC, two, TTL, { thumbnail: { contentUrl: "https://pod.example/n.png" } }),
      "ambiguous-thumbnail",
    );
  });

  it("F2: foreign legacy-typed subjects and legacy predicates are untouched", async () => {
    const body = plus(
      await asTurtle(fullImage),
      `<https://elsewhere.example/x> a <http://schema.org/ImageObject> .
       <#q> a <http://schema.org/PropertyValue> ; <http://schema.org/author> "x" .`,
    );
    const out = (await editAssetDocument(DOC, body, TTL, { name: "N" })) as string;
    const d = await delta(body, out);
    expect(d.removed).toHaveLength(1);
    expect(d.added).toHaveLength(1);
    expect(out).toContain("http://schema.org/ImageObject");
  });

  it("F2: a legacy class on #it or #thumbnail is refused, not migrated", async () => {
    const legacy = (await asTurtle(fullImage)).replace(
      /(<[^>]*#it>) a schema:ImageObject/,
      "$1 a <http://schema.org/ImageObject>",
    );
    expect(legacy).toContain("<http://schema.org/ImageObject>");
    await refused(editAssetDocument(DOC, legacy, TTL, { name: "N" }), "legacy-aliases");
    expect(
      await editAssetDocument(DOC, legacy, TTL, { name: fullImage.asset.name }),
    ).toBeUndefined();
  });

  it("F4: several or non-plain names are refused, not collapsed", async () => {
    for (const extra of [`"Renard"@fr`, `"x"`, `5`, `<https://x.example/n>`]) {
      const body = plus(await asTurtle(fullImage), `<#it> schema:name ${extra} .`);
      await refused(
        editAssetDocument(DOC, body, TTL, { name: fullImage.asset.name }),
        "ambiguous-name",
      );
      await refused(editAssetDocument(DOC, body, TTL, { name: null }), "ambiguous-name");
      expect(await editAssetDocument(DOC, body, TTL, {})).toBeUndefined();
    }
  });

  it("F5: unnormalised thumbnail values are normalised, not rejected", async () => {
    const body = await asTurtle(fullImage);
    for (const contentUrl of [
      "https://pod.example",
      "HTTPS://POD.example/x.png",
      "https://pod.example/a b.png",
    ]) {
      const out = (await editAssetDocument(DOC, body, TTL, {
        thumbnail: { contentUrl },
      })) as string;
      expect((await parsed(out))?.thumbnail?.contentUrl).toBe(new URL(contentUrl).href);
    }
    const same = (await editAssetDocument(DOC, body, TTL, {
      thumbnail: {
        contentUrl: "HTTPS://POD.example/creative/files/sunset-thumb.webp",
        encodingFormat: " image/avif ",
      },
    })) as string;
    expect((await parsed(same))?.thumbnail).toMatchObject({ width: 128, height: 96 });
  });

  it("F6/F7: legacy predicates elsewhere do not block an edit; a huge document is a typed refusal", async () => {
    const body = plus(await asTurtle(fullImage), `<#u> <http://schema.org/author> "x" .`);
    expect(await editAssetDocument(DOC, body, TTL, { name: "N" })).toBeDefined();
    const kw = Array.from({ length: 5000 }, (_, i) => `"k${i}"`).join(", ");
    const big = plus(await asTurtle(fullImage), `<#it> schema:keywords ${kw} .`);
    const outcome = await editAssetDocument(DOC, big, TTL, { name: "N" }).then(
      () => "ok",
      (e) => (e instanceof AssetEditRefusedError ? e.reason : `other:${e}`),
    );
    expect(outcome).toBe("too-large");
  });

  it("F8: blank names and formats are invalid patch values", async () => {
    const body = await asTurtle(fullImage);
    for (const patch of [
      { name: "" },
      { name: "   " },
      { name: "\u200b\u2060" },
      { name: " \u0000\u202e " },
      { thumbnail: { contentUrl: "https://x.example/a.png", encodingFormat: "\u200b" } },
      { thumbnail: { contentUrl: "https://x.example/a.png", encodingFormat: "" } },
      { thumbnail: { contentUrl: "https://x.example/a.png", encodingFormat: "  " } },
      { thumbnail: { contentUrl: "https://x.example/a.png", encodingFormat: "\u0000\u200b" } },
    ]) {
      await expect(editAssetDocument(DOC, body, TTL, patch)).rejects.toThrow(TypeError);
    }
  });

  it("F9: inherited patch keys are ignored", async () => {
    const body = await asTurtle(fullImage);
    expect(await editAssetDocument(DOC, body, TTL, Object.create({ name: "x" }))).toBeUndefined();
    const inner = Object.create({ contentUrl: "https://x.example/a.png" });
    await expect(editAssetDocument(DOC, body, TTL, { thumbnail: inner })).rejects.toThrow(
      TypeError,
    );
  });

  it("F10: null removes the link to an invalid own thumbnail node", async () => {
    const body = (await asTurtle(fullImage)).replace(
      /schema:contentUrl <[^>]*sunset-thumb[^>]*>/,
      "schema:contentUrl 5",
    );
    expect((await parsed(body))?.thumbnail).toBeUndefined();
    const out = (await editAssetDocument(DOC, body, TTL, { thumbnail: null })) as string;
    expect(out).not.toContain("#thumbnail");
    const d = await delta(body, out);
    expect(d.added).toEqual([]);
    expect(d.removed.some((l) => l.includes(it0) && l.includes("thumbnail"))).toBe(true);
  });

  it("F11: output is Turtle even for JSON-LD input; named graphs are rejected by the parser", async () => {
    const jsonld = JSON.stringify({
      "@context": { schema: "https://schema.org/" },
      "@id": it0,
      "@type": "schema:ImageObject",
      "schema:contentUrl": { "@id": "https://pod.example/f.png" },
    });
    const out = (await editAssetDocument(DOC, jsonld, "application/ld+json", {
      name: "J",
    })) as string;
    expect(out).toMatch(/^@prefix/);
    expect((await parsed(out))?.asset.name).toBe("J");
    await expect(
      editAssetDocument(
        DOC,
        `<${it0}> a <https://schema.org/ImageObject> <https://g.example/g> .`,
        "application/n-quads",
        { name: "x" },
      ),
    ).rejects.toThrow();
  });
});

describe("N1 padding", () => {
  it("trims name and encodingFormat before writing", async () => {
    const out = (await editAssetDocument(DOC, await asTurtle(fullImage), TTL, {
      name: " \u200bA name\u2060 ",
      thumbnail: { contentUrl: "https://pod.example/p.png", encodingFormat: " image/webp " },
    })) as string;
    const d = await parsed(out);
    expect(d?.asset.name).toBe("A name");
    expect(d?.thumbnail?.encodingFormat).toBe("image/webp");
    expect(await editAssetDocument(DOC, out, TTL, { name: "  A name " })).toBeUndefined();
  });

  it("trims encodingFormat again after control characters are stripped", async () => {
    for (const raw of ["\u0000 image/png", "image/png \u0001"]) {
      const out = (await editAssetDocument(DOC, await asTurtle(fullImage), TTL, {
        thumbnail: { contentUrl: "https://pod.example/p.png", encodingFormat: raw },
      })) as string;
      expect((await parsed(out))?.thumbnail?.encodingFormat).toBe("image/png");
    }
  });
});
