// AUTHORED-BY Claude Fable 5.2
/** Goodreads library edges: rows without a title or Book Id, and the row cap. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { Book, CLASSES } from "../core/vocab.js";
import { goodreadsFileAdapter } from "./file-adapter.js";

const DOC = `${TEST_POD_ROOT}integrations/goodreads/documents/goodreads-library.ttl`;
const books = async (csv: string, adapter = goodreadsFileAdapter) => {
  const { pod } = await fileImport(adapter, memoryFile("goodreads_library_export.csv", csv));
  return things(pod.dataset(DOC), CLASSES.Book, Book)
    .map((b) => `${b.name}|${b.identifier ?? "-"}|${b.sourceUrl ?? "-"}`)
    .sort();
};

describe("goodreads file import", () => {
  it("skips untitled rows and links a book only when it has a Book Id", async () => {
    expect(
      await books(
        "Book Id,Title,Author\n1,,Nobody\n, ,Nobody\n,Synthetic Novel,A. Writer\n7,Dune,F. H.",
      ),
    ).toEqual(["Dune|7|https://www.goodreads.com/book/show/7", "Synthetic Novel|-|-"]);
  });

  it("stops at the row cap, counting only titled rows", async () => {
    const adapter: FileImportAdapter = {
      ...goodreadsFileAdapter,
      importFile: (file, ctx) => goodreadsFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    expect(await books("Book Id,Title\n1,\n2,First\n3,Second", adapter)).toEqual([
      "First|2|https://www.goodreads.com/book/show/2",
    ]);
  });
});
