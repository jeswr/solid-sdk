// AUTHORED-BY Claude Fable 5.2
/** Pocket HTML export edges: stray and unknown headings, unclosed anchors, trailing overflow. */
import { describe, expect, it, vi } from "vitest";
import type { FileImportAdapter } from "../core/file-import.js";
import { MAX_XML_TEXT_BYTES } from "../core/file-stream.js";
import { fileImport, memoryFile } from "../core/testing.js";
import { pocketFileAdapter } from "./file-adapter.js";
import { pocketHtmlItems } from "./ril-export.js";

async function items(html: string, onSkip = vi.fn()) {
  const chunks = (async function* () {
    yield html;
  })();
  return (await Array.fromAsync(pocketHtmlItems(chunks, onSkip))).map((item) => [
    item.title,
    item.archived,
  ]);
}
const link = (title: string) => `<a href="https://example.org/${title}">${title}</a>`;

describe("pocket HTML items", () => {
  it("changes the archived state only on Unread and Archive headings", async () => {
    expect(
      await items(
        `</h1>${link("a")}<h1>Read Archive</h1>${link("b")}<h1>Notes</h1>${link("c")}` +
          `</h1>${link("d")}<h1>Unread</h1>${link("e")}`,
      ),
    ).toEqual([
      ["a", undefined],
      ["b", true],
      ["c", true],
      ["d", true],
      ["e", false],
    ]);
  });

  it("yields an anchor left open at the end of the file", async () => {
    const chunks = (async function* () {
      yield `${link("a")}<a href="https://example.org/open" tags="t">`;
    })();
    const found = await Array.fromAsync(pocketHtmlItems(chunks, vi.fn()));
    expect(found.map((item) => [item.url, item.tags])).toEqual([
      ["https://example.org/a", undefined],
      ["https://example.org/open", "t"],
    ]);
  });

  it("keeps the title of an anchor left open at the end of the file", async () => {
    expect(
      await items(`${link("a")}<a href="https://example.org/open">Open <b>title</b> here`),
    ).toEqual([
      ["a", undefined],
      ["Open title here", undefined],
    ]);
    const chunks = (async function* () {
      yield '<h1>Unread</h1><a href="https://example.org/open">Op';
      yield "en &amp; split";
    })();
    const found = await Array.fromAsync(pocketHtmlItems(chunks, vi.fn()));
    expect(found.map((item) => [item.url, item.title, item.archived])).toEqual([
      ["https://example.org/open", "Open & split", false],
    ]);
  });

  it("skips an open anchor whose text overflows its bound at the end of the file", async () => {
    const onSkip = vi.fn();
    const big = "x".repeat(MAX_XML_TEXT_BYTES + 1);
    expect(await items(`${link("a")}<a href="https://example.org/open">${big}`, onSkip)).toEqual([
      ["a", undefined],
    ]);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("counts overflowing text outside an anchor only at the end of the file", async () => {
    const onSkip = vi.fn();
    const big = "x".repeat(MAX_XML_TEXT_BYTES + 1);
    expect(await items(`${big}${link("a")}`, onSkip)).toEqual([["a", undefined]]);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it("counts text overflowing its bound at the end of the file", async () => {
    const onSkip = vi.fn();
    expect(await items(`${link("a")}${"x".repeat(MAX_XML_TEXT_BYTES + 1)}`, onSkip)).toEqual([
      ["a", undefined],
    ]);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});

describe("pocket row cap", () => {
  it("does not count unreadable input past the cap as an invalid row", async () => {
    const adapter: FileImportAdapter = {
      ...pocketFileAdapter,
      importFile: (file, ctx) => pocketFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    const html = `<html>${link("a")}<a href="https://example.org/big">${"x".repeat(MAX_XML_TEXT_BYTES + 1)}</a></html>`;
    const { report } = await fileImport(adapter, memoryFile("ril_export.html", html));
    expect(report).toMatchObject({ written: [], warnings: ["row-cap"] });
    expect(report.skipped).toBeGreaterThanOrEqual(1);
  });
});
