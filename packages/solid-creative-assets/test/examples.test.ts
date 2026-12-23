// AUTHORED-BY Claude Opus 5.6
/** Keeps examples/ equal to what the package writes, and checks that what is there is still read. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type AssetDescription,
  parseAssetDocumentTtl,
  parseCollectionTtl,
  parseProjectDocumentTtl,
  serializeAssetDocument,
  serializeCollection,
  serializeProjectDocument,
} from "../src/index.js";
import { ALICE, audio, DOC, fullImage, mesh, splat, video } from "./fixtures.js";

const awkward: AssetDescription = {
  kind: "image",
  asset: {
    name: 'She said "fox" \\ 🦊',
    description: "First line\nSecond line\twith a tab\r\nthird",
    contentUrl: "https://pod.example/creative/files/f%C3%BCchse%20(1).png",
    keywords: ["a, b", "naïve", "日本語"],
  },
  generation: {
    prompt: '"""triple""" quotes, a \\n that is not a newline,\nand one that is',
    settings: [
      { propertyID: "seed", value: "18446744073709551615" },
      { propertyID: "negative prompt", value: "blur; 'noise'" },
    ],
  },
};
const assets: Record<string, AssetDescription> = {
  "image-full": fullImage,
  "image-minimal": {
    kind: "image",
    asset: { contentUrl: "https://pod.example/creative/files/f.png" },
  },
  "image-awkward-text": awkward,
  "video-prompt-and-seed": video,
  "audio-with-cover": audio,
  "model3d-mesh-no-run": mesh,
  "model3d-splat": splat,
};
const project = {
  name: "Scene",
  contentUrl: "https://pod.example/creative/files/scene.json",
  encodingFormat: "application/json",
  schemaVersion: "1",
  additionalType: "scene_3d",
  hasPart: ["https://pod.example/creative/assets/a#it", "https://pod.example/creative/assets/b#it"],
  dateCreated: new Date("2026-01-01T00:00:00Z"),
  dateModified: new Date("2026-01-02T00:00:00Z"),
  creator: ALICE,
};
const collection = {
  name: "Foxes",
  hasPart: ["https://pod.example/creative/assets/a#it"],
  dateCreated: new Date("2026-01-01T00:00:00Z"),
};

const folder = new URL("../examples/", import.meta.url);
const file = (name: string) => new URL(name, folder).pathname;
const text = (name: string) => readFileSync(new URL(name, folder), "utf8");
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

describe("the example documents", () => {
  for (const [name, input] of Object.entries(assets)) {
    it(`${name} is what the package writes, and is read back whole`, async () => {
      await expect(json(input)).toMatchFileSnapshot(file(`${name}.json`));
      await expect(await serializeAssetDocument(DOC, input)).toMatchFileSnapshot(
        file(`${name}.ttl`),
      );
      expect(await parseAssetDocumentTtl(DOC, text(`${name}.ttl`))).toMatchObject(input);
    });
  }

  it("a project and a collection are what the package writes, and are read back whole", async () => {
    await expect(json(project)).toMatchFileSnapshot(file("project.json"));
    await expect(await serializeProjectDocument(DOC, project)).toMatchFileSnapshot(
      file("project.ttl"),
    );
    await expect(json(collection)).toMatchFileSnapshot(file("collection.json"));
    await expect(await serializeCollection(DOC, collection)).toMatchFileSnapshot(
      file("collection.ttl"),
    );
    expect(await parseProjectDocumentTtl(DOC, text("project.ttl"))).toEqual(project);
    expect(await parseCollectionTtl(DOC, text("collection.ttl"))).toEqual(collection);
  });

  it("reads an older class in full, and an asset with two names without either", async () => {
    const older = await parseAssetDocumentTtl(DOC, text("legacy-classes.ttl"));
    expect(older).toMatchObject({ kind: "image", asset: { name: "Older class" } });
    const twoNames = await parseAssetDocumentTtl(DOC, text("ambiguous-name.ttl"));
    expect(twoNames?.asset.contentUrl).toBe("https://pod.example/f.png");
    expect(twoNames?.asset.name).toBeUndefined();
  });

  it("refuses every document in refused/", async () => {
    const names = readdirSync(new URL("refused/", folder));
    expect(names.length).toBeGreaterThan(3);
    for (const name of names) {
      expect(await parseAssetDocumentTtl(DOC, text(`refused/${name}`)), name).toBeUndefined();
    }
  });
});
