// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Blob as NodeBlob } from "node:buffer";
import { createRequire } from "node:module";
import { getSchema } from "@tiptap/react";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import { Packer } from "docx";
import { openArrayBuffer } from "mammoth/lib/zipfile";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { copyDocument } from "../src/apps/docs/editor/copy";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { convertImport, importDocument } from "../src/apps/docs/editor/import-document";
import { DocumentPersistence, loadDocument } from "../src/apps/docs/editor/persistence";
import { toDocx } from "../src/apps/docs/lib/convert/docx-export";
import { importDocx } from "../src/apps/docs/lib/convert/docx-import";
import { DOCX_FORMATTING_WARNING } from "../src/apps/docs/lib/convert/skipped";
import {
  embeddedPageSetup,
  embedPageSetup,
  type PageSetup,
  pageSetup,
  pageSetupCss,
  readPageSetup,
  writePageSetup,
} from "../src/apps/docs/lib/editor/page-setup";
import { marginsOf } from "../src/apps/docs/lib/editor/paper";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

const full: PageSetup = {
  header: 'Costs & "fares" <2026>',
  footer: "Walking club",
  numbers: "bottom-right",
  total: true,
};
/** What a Word file says about the paper of a document that has none of its own. */
const wordPaper: PageSetup = { paper: "a4", ...marginsOf(25.4) };
const json = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Words" }] }],
};

it("takes only settings it understands", () => {
  expect(pageSetup(undefined)).toEqual({});
  expect(pageSetup("header")).toEqual({});
  expect(pageSetup({ header: 4, footer: "  ", numbers: "sideways", total: true })).toEqual({});
  expect(pageSetup({ header: " One\n two ", numbers: "top-right", total: "yes" })).toEqual({
    header: "One two",
    numbers: "top-right",
  });
  expect(pageSetup({ footer: "a".repeat(500) }).footer).toHaveLength(200);
});

it("keeps what two people change at once, through a tab that doesn't know about page setup", () => {
  const mine = new Doc();
  const theirs = new Doc();
  // An open tab on an older version reads the words and nothing else.
  const older = prosemirrorJSONToYDoc(getSchema(baseExtensions(fetch)), json, "prosemirror");
  const sync = () => {
    for (const [from, to] of [
      [mine, older],
      [theirs, older],
      [older, mine],
      [older, theirs],
    ] as const)
      applyUpdate(to, encodeStateAsUpdate(from));
  };
  expect(writePageSetup(mine, { header: "Plan", numbers: "top-right" })).toBe(true);
  sync();
  const before = readPageSetup(theirs);
  writePageSetup(mine, { ...before, header: "The plan" }, before);
  writePageSetup(theirs, { ...before, footer: "Draft" }, before);
  older.getXmlFragment("prosemirror").delete(0, 1);
  sync();
  for (const doc of [mine, theirs])
    expect(readPageSetup(doc)).toEqual({
      header: "The plan",
      footer: "Draft",
      numbers: "top-right",
    });
  writePageSetup(mine, {});
  sync();
  expect(readPageSetup(theirs)).toEqual({});
  expect(writePageSetup(theirs, {})).toBe(false);
});

it("travels with the saved page, once, and leaves the words alone", () => {
  const body = embedPageSetup("<p>Words</p>", full);
  expect(embeddedPageSetup(body)).toEqual(full);
  expect(embeddedPageSetup(`${body}\n`)).toEqual(full);
  expect(embedPageSetup(body, full)).toBe(body);
  expect(embedPageSetup(body, {})).toBe("<p>Words</p>");
  expect(embeddedPageSetup("<p>Words</p>")).toEqual({});
  expect(embeddedPageSetup('<meta name="page-setup" content="{">')).toEqual({});
});

it("prints whatever was typed as text, never as a rule", () => {
  expect(pageSetupCss({})).toBe("");
  expect(pageSetupCss({ numbers: "top-right" })).toContain(
    "@top-right { content: counter(page); }",
  );
  const css = pageSetupCss(full);
  expect(css).toContain('@bottom-right { content: counter(page) " of " counter(pages); }');
  expect(css).toContain('@bottom-left { content: "Walking club"; }');
  expect(css).toContain('@top-left { content: "Costs \\26  \\22 fares\\22  \\3c 2026\\3e "; }');
});

const packed = async (page?: PageSetup) => Packer.toArrayBuffer(await toDocx(json, vi.fn(), page));
const back = async (data: ArrayBuffer) => {
  const result = await importDocx(data, { uploadImage: vi.fn(), progress: vi.fn() });
  return {
    page: result.page,
    lost: result.skipped.filter(({ label }) => label !== DOCX_FORMATTING_WARNING),
  };
};
it.each<PageSetup>([
  {},
  full,
  { header: "Only this" },
  { numbers: "bottom-center" },
  { footer: "Draft", numbers: "bottom-center", total: true },
  { header: "Report", numbers: "top-right" },
  { footer: "Draft", numbers: "top-right", total: true },
  { ...full, paper: "a5", landscape: true, ...marginsOf(12.7, 19.05, 0, 31.75) },
  { paper: "120.5x200", ...marginsOf(20) },
])("goes to Word and back: %o", async (page) => {
  expect(await back(await packed(page))).toEqual({ page: { ...wordPaper, ...page }, lost: [] });
});

/** A Word file with these header and footer parts in place of ours. */
async function edited(parts: Record<string, string>, references?: string) {
  const zip = await openArrayBuffer(await packed(full));
  for (const [name, content] of Object.entries(parts))
    zip.write(
      `word/${name}`,
      `<w:${name.startsWith("h") ? "hdr" : "ftr"} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">${content}</w:${name.startsWith("h") ? "hdr" : "ftr"}>`,
    );
  if (references) {
    const document = await zip.read("word/document.xml", "utf-8");
    zip.write(
      "word/document.xml",
      document
        .replace(/<w:(?:header|footer)Reference[^>]*>/g, "")
        .replace("<w:pgSz", `${references}<w:pgSz`),
    );
  }
  return zip.toArrayBuffer();
}
const t = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
const mark = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const field = (instruction: string, result: string) =>
  `${mark("begin")}<w:r><w:instrText> ${instruction} </w:instrText></w:r>${mark("separate")}${t(result)}${mark("end")}`;

it("reads headers and footers as other word processors write them", async () => {
  const words = async (footer: string) => {
    const { page } = await back(await edited({ "header1.xml": "<w:p/>", "footer1.xml": footer }));
    expect(page).toMatchObject(wordPaper);
    const { footer: text, numbers, total } = page as PageSetup;
    return JSON.parse(JSON.stringify({ footer: text, numbers, total }));
  };
  expect(
    await words(
      `<w:p><w:pPr><w:jc w:val="right"/><w:tabs><w:tab/></w:tabs></w:pPr>${t("Page ")}${field("PAGE \\* MERGEFORMAT", "7")}${t(" of ")}${field("NUMPAGES", "9")}</w:p>`,
    ),
  ).toEqual({ numbers: "bottom-right", total: true });
  expect(
    await words(
      `<w:p>${t("Draft - ")}<w:fldSimple w:instr=" PAGE ">${t("7")}</w:fldSimple></w:p><w:p>${t("Filed ")}${field("DATE", "24 December")}<w:fldSimple w:instr="FILENAME">${t(" plan")}</w:fldSimple></w:p>`,
    ),
  ).toEqual({ footer: "Draft - Filed 24 December plan", numbers: "bottom-center" });
  expect(
    await words(
      `<w:p>${mark("separate")}<w:r><w:instrText>PAGE</w:instrText></w:r><w:del>${t("Old")}</w:del>${t("New")}<mc:AlternateContent><mc:Fallback>${t("Twice")}</mc:Fallback></mc:AlternateContent>${mark("end")}</w:p>`,
    ),
  ).toEqual({ footer: "New" });
});

it("takes the header of ordinary pages, and says when others or pictures are left out", async () => {
  const result = await back(
    await edited(
      {
        "header1.xml": `<w:p>${t("Cover")}</w:p>`,
        "footer1.xml": `<w:p>${t("Logo")}<w:r><w:drawing/></w:r></w:p>`,
      },
      '<w:headerReference w:type="first" r:id="rId6"/><w:headerReference w:type="default"/><w:footerReference w:type="default" r:id="rIdNone"/>',
    ),
  );
  // A part nothing points to by name is still the only one there is. The first page's own header
  // used to be printed on every page.
  expect(result).toEqual({
    page: { ...wordPaper, footer: "Logo" },
    lost: [{ label: "Headers and footers", count: 2 }],
  });
});

it("keeps page setup in a web page saved from Docs", async () => {
  const file = new File(
    [`<!doctype html><html><body>\n${embedPageSetup("<p>Words</p>", full)}\n</body></html>`],
    "plan.html",
  );
  Object.defineProperty(file, "text", {
    value: async () => `<html><body>${embedPageSetup("<p>Words</p>", full)}\n</body></html>`,
  });
  const result = await convertImport(file, {} as PodSession, vi.fn(), vi.fn());
  expect(result.page).toEqual(full);
  expect(result.json.content).toEqual(json.content?.map((node) => expect.objectContaining(node)));
});

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
const runtimes: DocumentPersistence[] = [];
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("Blob", NodeBlob);
});
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) {
    runtime.online = false;
    await runtime.destroy();
  }
  vi.unstubAllGlobals();
});

it("is saved for everyone who opens the document, readers and copies included, and reading it is no edit", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const session = {
    mode: "demo" as const,
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const open = async (url?: string, as = session) => {
    const runtime = new DocumentPersistence(as);
    runtimes.push(runtime);
    await runtime.open(url);
    return runtime;
  };
  const file = new File([], "plan.docx");
  const data = await packed({ footer: "From Word" });
  Object.defineProperties(file, {
    arrayBuffer: { value: async () => data },
    size: { value: data.byteLength },
  });
  const { url } = await importDocument(file, session, vi.fn());
  const writer = await open(url);
  const earlier = writer.stored as Parameters<typeof copyDocument>[1];
  expect(readPageSetup(writer.doc)).toEqual({ ...wordPaper, footer: "From Word" });
  writer.setPage(full, readPageSetup(writer.doc));
  expect(writer.hasUnsavedChanges).toBe(true);
  await writer.flush();
  expect(writer.stored?.data.body).toContain("Words");
  const other = await open(url);
  expect(readPageSetup(other.doc)).toEqual(full);
  const modified = other.stored?.data.modified;
  other.change("<p>Words</p>", yDocToProsemirrorJSON(other.doc) as typeof json);
  expect(other.hasUnsavedChanges).toBe(false);
  await other.flush();
  expect((await other.store.read(url))?.data.modified).toBe(modified);
  const reading: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    const headers = new Headers(response.headers);
    headers.set("wac-allow", 'user="read",public=""');
    return new Response(response.status === 304 ? null : response.body, {
      status: response.status,
      headers,
    });
  };
  const reader = await open(url, {
    ...session,
    webId: "https://reader.example/profile#me",
    storageUrl: "https://reader.example/",
    fetch: reading,
  });
  expect(reader.readOnly).toBe(true);
  expect(readPageSetup(reader.doc)).toEqual(full);
  reader.setPage({}, full);
  expect(readPageSetup(reader.doc)).toEqual(full);
  const copy = await copyDocument(
    writer.store,
    (await writer.store.read(url)) as Parameters<typeof copyDocument>[1],
    session,
  );
  expect((await loadDocument(copy.url, session)).page).toEqual(full);
  // The list may still hold the previous snapshot when a writer has already saved a newer page.
  expect(embeddedPageSetup(earlier.data.body)).toEqual({ ...wordPaper, footer: "From Word" });
  const fromList = await copyDocument(writer.store, earlier, session);
  expect((await loadDocument(fromList.url, session)).page).toEqual(full);
});
