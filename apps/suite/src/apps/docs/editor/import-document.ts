// AUTHORED-BY Codex
// AUTHORED-BY GPT-6.3 Astra
import { SolidPersistence } from "@jeswr/y-solid";
import { generateHTML, getSchema, type JSONContent } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { clearDocument, IndexeddbPersistence, storeState } from "y-indexeddb";
import { appFolderFetch } from "@/lib/app-folder";
import type { PodSession } from "@/lib/session/pod-session";
import type { ImportProgress } from "../lib/convert/docx-import";
import { validateImportFile } from "../lib/convert/import-file";
import { importTransaction } from "../lib/convert/import-transaction";
import { importMarkdown } from "../lib/convert/markdown";
import { importHtml, importPlainText } from "../lib/convert/schema";
import type { SkippedItem } from "../lib/convert/skipped";
import { embedFootnotes, footnotesOf, writeFootnotes } from "../lib/editor/footnotes";
import { wordCount } from "../lib/editor/logic";
import {
  embeddedPageSetup,
  embedPageSetup,
  type PageSetup,
  writePageSetup,
} from "../lib/editor/page-setup";
import { newPaper } from "../lib/editor/paper";
import { createDocsStore, docContainerUrls, type StoredDocument } from "../lib/model";
import {
  DocumentReplacedError,
  incarnationMirror,
  sameIncarnation,
} from "../lib/model/incarnation";
import { baseExtensions } from "./extensions";
import { DocumentUpdateStore } from "./update-store";

export { validateImportFile };
export async function uploadImportImage(
  session: PodSession,
  resource: string,
  data: ArrayBuffer,
  contentType: string,
) {
  const extension = (
    {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/gif": "gif",
      "image/webp": "webp",
      "image/svg+xml": "svg",
      "image/bmp": "bmp",
    } as Record<string, string>
  )[contentType];
  if (!extension) throw new Error("This image format isn't supported");
  const url = `${docContainerUrls(resource).assets}${crypto.randomUUID()}.${extension}`;
  const response = await session.fetch(url, {
    method: "PUT",
    redirect: "error",
    headers: { "content-type": contentType, "if-none-match": "*" },
    body: data,
  });
  if (!response.ok) throw new Error("We couldn't upload an image. Try importing again.");
  return url;
}
export async function convertImport(
  file: File,
  session: PodSession,
  uploadImage: (data: ArrayBuffer, type: string) => Promise<string>,
  progress: (value: ImportProgress) => void,
): Promise<{
  json: JSONContent;
  html: string;
  skipped: SkippedItem[];
  title: string;
  /** How the file prints its pages, when it says. */
  page?: PageSetup | undefined;
}> {
  validateImportFile(file);
  const extensions = baseExtensions(session.fetch);
  if (/\.docx$/i.test(file.name)) {
    const { importDocx } = await import("../lib/convert/docx-import");
    const result = await importDocx(await file.arrayBuffer(), { uploadImage, progress });
    const mapped = result.json
      ? { json: result.json, skipped: result.skipped }
      : importHtml(result.html, result.skipped);
    return {
      ...mapped,
      html: embedFootnotes(generateHTML(mapped.json, extensions), footnotesOf(mapped.json)),
      title: file.name.replace(/\.docx$/i, "").slice(0, 200),
      page: "page" in result ? result.page : undefined,
    };
  }
  const source = await file.text();
  const result = /\.html?$/i.test(file.name)
    ? {
        ...importHtml(source),
        page: embeddedPageSetup(source.split("</body>")[0] as string),
        title: file.name.replace(/\.[^.]+$/, "").slice(0, 200),
      }
    : /\.txt$/i.test(file.name)
      ? { ...importPlainText(source), title: file.name.replace(/\.[^.]+$/, "").slice(0, 200) }
      : importMarkdown(source, file.name, "editable");
  return {
    ...result,
    html: embedFootnotes(generateHTML(result.json, extensions), footnotesOf(result.json)),
  };
}

/** Shared entry for Upload and Drive's Open with Docs. Returns the created pod resource. */
export async function importDocument(
  file: File,
  session: PodSession,
  progress: (value: ImportProgress) => void,
  options: {
    prepare?: (
      json: JSONContent,
      upload: (data: ArrayBuffer, type: string) => Promise<string>,
    ) => Promise<JSONContent>;
  } = {},
) {
  validateImportFile(file);
  const transaction = importTransaction(session);
  const docsFetch = appFolderFetch(session, "docs", transaction.fetch);
  session = { ...session, fetch: transaction.fetch };
  let mirror: string | undefined;
  const store = createDocsStore({
    podRoot: session.storageUrl,
    webId: session.webId,
    fetchImpl: docsFetch,
  });
  let stored: StoredDocument | undefined;
  const ensureTarget = async () => {
    stored ??= await store.create({
      title: file.name.replace(/\.[^.]+$/, ""),
      body: "<p></p>",
      format: "text/html",
    });
    return stored;
  };
  try {
    const result = await convertImport(
      file,
      session,
      async (data, type) => uploadImportImage(session, (await ensureTarget()).url, data, type),
      progress,
    );
    if (options.prepare) {
      result.json = await options.prepare(result.json, async (data, type) =>
        uploadImportImage(session, (await ensureTarget()).url, data, type),
      );
      result.html = embedFootnotes(
        generateHTML(result.json, baseExtensions(session.fetch)),
        footnotesOf(result.json),
      );
    }
    const page = result.page?.paper ? result.page : { ...newPaper(), ...result.page };
    const snapshot = {
      body: embedPageSetup(result.html, page),
      format: "text/html",
      wordCount: wordCount(result.json).words,
    };
    const target = await ensureTarget();
    stored = await store.save(
      target,
      { ...snapshot, title: result.title },
      { regenerate: () => snapshot },
    );
    const doc = prosemirrorJSONToYDoc(
      getSchema(baseExtensions(session.fetch)),
      result.json,
      "prosemirror",
    );
    writeFootnotes(doc, footnotesOf(result.json));
    doc.getMap("document").set("instanceId", stored.data.instanceId);
    writePageSetup(doc, page);
    mirror = incarnationMirror(stored, stored.data.updateLog as string, session.webId);
    const local = new IndexeddbPersistence(mirror, doc);
    const expected = stored;
    const provider = new SolidPersistence({
      doc,
      store: new DocumentUpdateStore(
        stored.data.updateLog as string,
        session.fetch,
        async () => {
          const remote = await store.read(expected.url);
          if (
            !remote ||
            !sameIncarnation(expected, remote) ||
            remote.data.updateLog !== expected.data.updateLog
          )
            throw new DocumentReplacedError();
        },
        true,
        stored.data.instanceId,
      ),
    });
    try {
      await local.whenSynced;
      await local.set("title", result.title);
      await local.set("stored", JSON.stringify({ webId: session.webId, document: stored }));
      await provider.whenSynced;
      await provider.persistFullState();
      await storeState(local, true);
    } finally {
      provider.destroy();
      await local.destroy();
      doc.destroy();
    }
    return { url: stored.url, skipped: result.skipped };
  } catch (error) {
    try {
      await Promise.all([mirror ? clearDocument(mirror) : undefined, transaction.rollback()]);
    } catch (cleanupError) {
      throw new Error(
        "Import failed and the incomplete document couldn't be fully removed. Check your connection and remove it from Docs before trying again. Your original file wasn't changed.",
        { cause: cleanupError },
      );
    }
    throw error;
  }
}
