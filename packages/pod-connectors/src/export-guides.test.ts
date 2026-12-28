// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { EXPORT_GUIDES, exportGuideFor } from "./export-guides.js";
import { FILE_ADAPTERS } from "./file-adapters.js";

const guides = Object.entries(EXPORT_GUIDES);

describe("export guides", () => {
  it("has exactly one guide for every file adapter", () => {
    expect(Object.keys(EXPORT_GUIDES).sort()).toEqual(
      FILE_ADAPTERS.map((adapter) => adapter.metadata.id).sort(),
    );
    expect(exportGuideFor("netflix")).toBe(EXPORT_GUIDES.netflix);
    expect(exportGuideFor("unknown")).toBeUndefined();
    expect(exportGuideFor("toString")).toBeUndefined();
  });

  it.each(
    guides,
  )("%s says how, how long and which file, and where that was checked", (_id, guide) => {
    for (const text of [
      ...guide.steps,
      guide.wait,
      guide.chooseFile,
      ...(guide.variants ?? []).flatMap((variant) => variant.steps),
    ])
      expect(text, text).toMatch(/^[A-Z].*\.$/);
    expect(guide.steps.length).toBeGreaterThan(0);
    for (const { source } of [guide, ...(guide.variants ?? [])]) {
      expect(new URL(source.url).protocol).toBe("https:");
      expect(source.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it.each(guides)("%s starts at a secure page of the service, as its adapter does", (id, guide) => {
    if (guide.requestUrl) expect(new URL(guide.requestUrl).protocol).toBe("https:");
    const adapterUrl = FILE_ADAPTERS.find((adapter) => adapter.metadata.id === id)?.exportUrl;
    if (adapterUrl) {
      const site = (url: string) => new URL(url).hostname.split(".").slice(-2, -1)[0];
      if (id !== "amazon-orders") expect(guide.requestUrl).toBe(adapterUrl);
      else expect(site(guide.requestUrl ?? "")).toBe("amazon");
    }
  });

  it("says how to bring it up to date, unless the service has closed", () => {
    for (const [id, { later }] of guides)
      if (id === "pocket") expect(later).toBeUndefined();
      else
        expect(later, id).toMatch(/^To bring it up to date later, .+ (is|are) not added twice\.$/);
  });

  it("uses plain words", () => {
    expect(JSON.stringify(EXPORT_GUIDES)).not.toMatch(
      /\bRDF\b|\bWebID\b|\bcontainer\b|\bpod\b|NEXT_/i,
    );
  });
});
