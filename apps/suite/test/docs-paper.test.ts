// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { type Editor, getSchema } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { Packer } from "docx";
import { openArrayBuffer } from "mammoth/lib/zipfile";
import { createElement as h } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { PageCanvas } from "../src/apps/docs/components/page-canvas";
import { PageCount } from "../src/apps/docs/components/page-count";
import { PageSetupDialog } from "../src/apps/docs/components/page-setup";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { usePageView } from "../src/apps/docs/hooks/use-page-view";
import { toDocx } from "../src/apps/docs/lib/convert/docx-export";
import { importDocx } from "../src/apps/docs/lib/convert/docx-import";
import {
  embeddedPageSetup,
  embedPageSetup,
  type PageSetup,
  pageMap,
  pageSetup,
  pageSetupCss,
  readPageSetup,
  withFileSetup,
  writePageSetup,
} from "../src/apps/docs/lib/editor/page-setup";
import {
  formatLength,
  leavesRoom,
  marginPreset,
  marginsOf,
  newPaper,
  paperOf,
  paperSettings,
  paperSize,
  parseLength,
  region,
  sheetOf,
  sheetPixels,
  unitFor,
} from "../src/apps/docs/lib/editor/paper";
import { canShowPages, pageAt, pagesShown } from "../src/apps/docs/lib/editor/sheets";

const inch = marginsOf(25.4);
beforeEach(() => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("knows papers by name and by size, and refuses what no printer has", () => {
  expect(paperSize("a4")).toEqual({ width: 210, height: 297 });
  expect(paperSize("120.5x200")).toEqual({ width: 120.5, height: 200 });
  for (const wrong of [undefined, 4, "toString", "a4 ", "200x120", "10x200", "300x2000", "0x0"])
    expect(paperSize(wrong)).toBeUndefined();
  expect(paperOf(210.02, 296.97)).toEqual({ paper: "a4" });
  expect(paperOf(279.4, 215.9)).toEqual({ paper: "letter", landscape: true });
  expect(paperOf(200, 120)).toEqual({ paper: "120x200", landscape: true });
  expect(paperOf(5, 5)).toEqual({});
});

it("takes only paper settings it understands, and margins only with paper", () => {
  expect(pageSetup({ paper: "b9", landscape: true, marginTop: 4 })).toEqual({});
  expect(
    pageSetup({
      paper: "a5",
      landscape: "yes",
      marginTop: 12.701,
      marginLeft: -4,
      marginRight: "9",
    }),
  ).toEqual({ paper: "a5", ...inch, marginTop: 12.7 });
  expect(paperSettings({ paper: "a5", landscape: true })).toEqual({
    paper: "a5",
    landscape: true,
    ...inch,
  });
});

it("leaves a document without paper settings as it always was", () => {
  expect(pageSetupCss({})).toBe("");
  expect(pageSetupCss({ footer: "Draft" })).not.toContain("mm");
  // What docs.css prints with when nobody has chosen.
  expect(sheetOf({})).toEqual({ width: 210, height: 297, ...marginsOf(20) });
  expect(embedPageSetup("<p></p>", readPageSetup(new Doc()))).toBe("<p></p>");
});

it("prints on the chosen paper, whichever way round, with a header or without", () => {
  expect(pageSetupCss({ paper: "a5", landscape: true, ...marginsOf(10, 15, 20, 25) })).toBe(
    "@page suite-docs { size: 210mm 148mm; margin: 10mm 15mm 20mm 25mm; }",
  );
  expect(pageSetupCss({ paper: "letter", ...inch, header: "Plan" })).toMatch(
    /size: 215\.9mm 279\.4mm;.*@top-left/,
  );
});

it("always leaves room for the words, whatever two people chose at once", () => {
  const crowded = { paper: "a5", ...marginsOf(100, 200, 100, 56) };
  expect(leavesRoom(paperSettings(crowded))).toBe(false);
  expect(leavesRoom(paperSettings({ paper: "a5", landscape: true, ...marginsOf(20, 90) }))).toBe(
    true,
  );
  expect(leavesRoom({ paper: "unknown", ...marginsOf(20) })).toBe(true);
  const sheet = sheetOf(crowded);
  expect(sheet.width - sheet.marginLeft - sheet.marginRight).toBeCloseTo(20);
  expect(sheet.height - sheet.marginTop - sheet.marginBottom).toBeCloseTo(20);
  expect(sheetOf({ paper: "a5", ...marginsOf(0) })).toMatchObject(marginsOf(0));
  expect(sheetOf({ paper: "unknown", ...inch })).toMatchObject({ width: 210 });
});

it("measures sheets in whole 64ths of a pixel, so that the hundredth is still in place", () => {
  const { pitch, ...lengths } = sheetPixels({ paper: "a4", ...inch });
  for (const length of Object.values(lengths)) expect(Number.isInteger(length * 64)).toBe(true);
  expect(lengths).toMatchObject({ top: 96, left: 96 });
  expect(pitch).toBe(lengths.height + 24);
});

it("starts new documents on the everyday paper of the person's region", () => {
  expect(region(["en-GB", "en-US"])).toBe("GB");
  expect(region(["en", "fr-CA"])).toBe("CA");
  expect(region(["not a language", "de"])).toBe("DE");
  expect(region([])).toBeUndefined();
  vi.stubGlobal("navigator", { languages: ["es-MX"] });
  expect(newPaper()).toEqual({ paper: "letter", ...inch });
  expect(unitFor().label).toBe("cm");
  expect(newPaper("GB")).toEqual({ paper: "a4", ...inch });
  expect(newPaper("")).toMatchObject({ paper: "a4" });
  expect(unitFor("US").label).toBe("in");
  expect(unitFor("").label).toBe("cm");
});

it("shows and takes lengths in the person's own way", () => {
  const cm = unitFor("GB");
  expect(formatLength(12.7, cm, "de")).toBe("1,27");
  expect(formatLength(20, unitFor("US"), "en")).toBe("0.79");
  expect(parseLength(" 1,27 cm", cm)).toBe(12.7);
  expect(parseLength(".5", unitFor("US"))).toBe(12.7);
  for (const wrong of ["", "-1", "1e3", "a", ".", "1.2.3"])
    expect(parseLength(wrong, cm)).toBeUndefined();
  expect(marginPreset(marginsOf(12.7))).toBe("narrow");
  expect(marginPreset(marginsOf(12.7, 13))).toBeUndefined();
});

it("accepts the Egyptian Arabic margin example and decimal lengths in all the supported units", () => {
  const cm = unitFor("EG");
  const example = formatLength(20, cm, "ar-EG");
  expect(example).toBe("٢");
  expect(parseLength(example, cm)).toBe(20);
  expect(parseLength(" ١٫٢٧ cm ", cm)).toBe(12.7);
  expect(parseLength("١٢٫٧ mm", cm)).toBe(12.7);
  expect(parseLength("٫٥ in", cm)).toBe(12.7);
  expect(parseLength('٠٫٥"', cm)).toBe(12.7);
  expect(parseLength("٢", unitFor("US"))).toBe(50.8);
});

it.each([
  "fa-IR",
  "bn-BD",
  "hi-IN-u-nu-deva",
  "zh-u-nu-hanidec",
  "en-u-nu-mathbold",
])("reads custom margins as displayed in %s", (locale) => {
  const cm = unitFor("GB");
  for (const length of [0, 2.4, 12.7, 25.4, 38.6, 95.1])
    expect(parseLength(formatLength(length, cm, locale), cm)).toBe(length);
});

it("keeps grouping, repeated separators and non-decimal characters out of margins", () => {
  for (const wrong of ["٢٬٠٠٠", "١٫٥٫٣", "١.٢٫٣", "٢e٣", "-١", "٫", "²", "½", "٢ ٣", "٢ px"])
    expect(parseLength(wrong, unitFor("EG"))).toBeUndefined();
});

/** How a tab from before there were paper settings reads, changes and saves page setup. */
const OLD_KEYS = ["header", "footer", "numbers", "total"] as const;
const oldRead = (doc: Doc) =>
  Object.fromEntries(
    Object.entries(pageMap(doc).toJSON()).filter(([key]) => OLD_KEYS.some((old) => old === key)),
  ) as PageSetup;

it("keeps the paper through a tab that doesn't know it, which can change the rest", () => {
  const mine = new Doc();
  const older = prosemirrorJSONToYDoc(
    getSchema(baseExtensions(fetch)),
    { type: "doc", content: [{ type: "paragraph" }] },
    "prosemirror",
  );
  const chosen = { paper: "a5", landscape: true as const, ...marginsOf(12.7) };
  writePageSetup(mine, { ...chosen, header: "Plan" });
  applyUpdate(older, encodeStateAsUpdate(mine));
  // It takes the header away, writes a footer, and saves the page for readers without the paper.
  expect(oldRead(older)).toEqual({ header: "Plan" });
  pageMap(older).delete("header");
  pageMap(older).set("footer", "Draft");
  const saved = embedPageSetup("<p></p>", oldRead(older));
  expect(embeddedPageSetup(saved)).toEqual({ footer: "Draft" });
  applyUpdate(mine, encodeStateAsUpdate(older));
  expect(readPageSetup(mine)).toEqual({ ...chosen, footer: "Draft" });
  // The next save from a tab that knows them has them again for readers too.
  expect(embeddedPageSetup(embedPageSetup(saved, readPageSetup(mine)))).toEqual({
    ...chosen,
    footer: "Draft",
  });
});

it("takes a file's paper with its margins, and the document's own when the file says nothing", () => {
  const before = { header: "Plan", paper: "a5", landscape: true as const, ...marginsOf(12.7) };
  expect(withFileSetup(before, { paper: "a4", ...inch })).toEqual({
    header: "Plan",
    paper: "a4",
    ...inch,
  });
  expect(withFileSetup(before, { header: "Other" })).toEqual({ ...before, header: "Other" });
});

const json = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }],
};
async function fromWord(change: (document: string) => string, setup: PageSetup = {}) {
  const zip = await openArrayBuffer(await Packer.toArrayBuffer(await toDocx(json, vi.fn(), setup)));
  zip.write("word/document.xml", change(await zip.read("word/document.xml", "utf-8")));
  const { page, skipped } = await importDocx(await zip.toArrayBuffer(), {
    uploadImage: vi.fn(),
    progress: vi.fn(),
  });
  return { page, skipped: skipped.map(({ label }) => label) };
}
const SECTION = /<w:pgSz[^>]*>\s*<w:pgMar[^>]*>/;
it("reads the paper of Word files as other word processors write it", async () => {
  const read = async (section: string) =>
    (await fromWord((document) => document.replace(SECTION, section))).page;
  expect(
    await read(
      '<w:pgSz w:w="8.5in" w:h="11in"/><w:pgMar w:top="1cm" w:bottom="-20mm" w:left="36pt" w:right="0"/>',
    ),
  ).toEqual({ paper: "letter", ...marginsOf(10, 0, 20, 12.7) });
  expect(await read('<w:pgSz w:w="11906" w:h="16838"/>')).toEqual({ paper: "a4", ...inch });
  expect(await read("")).toEqual({});
  expect(await read("<w:pgSz/>")).toEqual({});
});
it("takes the units a person types even when the device uses another unit", () => {
  expect(parseLength("1 in", unitFor("GB"))).toBe(25.4);
  expect(parseLength('0,5"', unitFor("GB"))).toBe(12.7);
  expect(parseLength("1.25 cm", unitFor("US"))).toBe(12.5);
  expect(parseLength("10 mm", unitFor("US"))).toBe(10);
  expect(parseLength("2inches", unitFor("US"))).toBeUndefined();
});

it("reads paper and separate margins from the current section regardless of XML prefix", async () => {
  const namespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const { page } = await fromWord((xml) =>
    xml.replace(
      SECTION,
      `<page:pgSz xmlns:page='${namespace}' page:w='210mm' page:h='148mm'/><!-- layout --><w:pgMar w:top='72pt' w:right='1.2cm' w:bottom='1in' w:left='12.7mm'/>`,
    ),
  );
  expect(page).toEqual({ paper: "a5", landscape: true, ...marginsOf(25.4, 12, 25.4, 12.7) });
});

it("says when a Word file has pages of several sizes, and ignores what they were before a change", async () => {
  const old =
    '<w:sectPrChange><w:sectPr><w:pgSz w:w="1000" w:h="1000"/></w:sectPr></w:sectPrChange>';
  const label = "Pages of another size or with other margins";
  const once = await fromWord((document) => document.replace(SECTION, (all) => `${all}${old}`));
  expect(once.skipped).not.toContain(label);
  const twice = await fromWord(
    (document) =>
      document.replace(
        "<w:p>",
        '<w:p><w:pPr><w:sectPr><w:pgSz w:w="16838" w:h="11906"/><w:pgMar w:top="1440"/></w:sectPr></w:pPr>',
      ),
    { paper: "a5", ...inch },
  );
  expect(twice.page).toEqual({ paper: "a5", ...inch });
  expect(twice.skipped).toContain(label);
});
it("fits pictures and tables on the paper in a Word file", async () => {
  const cell = (colwidth: number[]) => ({
    type: "tableCell",
    attrs: { colwidth },
    content: [{ type: "paragraph" }],
  });
  const document = await toDocx(
    {
      type: "doc",
      content: [
        { type: "image", attrs: { src: "tall", width: "100%" } },
        { type: "table", content: [{ type: "tableRow", content: [cell([600]), cell([300])] }] },
      ],
    },
    async () => ({ data: new Uint8Array([1]), width: 100, height: 400, type: "png" }),
    { paper: "a5", ...marginsOf(25.4) },
  );
  const zip = await openArrayBuffer(await Packer.toArrayBuffer(document));
  const xml = await zip.read("word/document.xml", "utf-8");
  const room = { width: 148 - 50.8, height: 210 - 50.8 };
  const [, , tall] = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(xml) ?? [];
  expect(Number(tall) / 36000).toBeCloseTo(room.height, 0);
  const columns = [...xml.matchAll(/<w:gridCol w:w="(\d+)"/g)].map(([, width]) => Number(width));
  expect((((columns[0] as number) + (columns[1] as number)) / 1440) * 25.4).toBeCloseTo(
    room.width,
    0,
  );
});

it("finds the page of a place, and the one on the screen, only while sheets are shown", () => {
  const page = document.createElement("div");
  const text = page.appendChild(document.createElement("div"));
  const place = text.appendChild(document.createElement("h2"));
  const box = (element: Element, top: number, height = 0) =>
    vi
      .spyOn(element, "getBoundingClientRect")
      .mockReturnValue({ top, height, width: 300 } as DOMRect);
  Object.defineProperty(text, "offsetWidth", { value: 600 });
  // Drawn at half size: a sheet and its gap are 500 on the screen.
  box(text, -700, 1400);
  box(place, -199);
  expect(pageAt(text, place)).toBeUndefined();
  expect(pagesShown(text)).toBeUndefined();
  page.dataset.pages = "1000";
  expect(pageAt(text, place)).toBe(2);
  expect(pageAt(text, undefined)).toBeUndefined();
  vi.stubGlobal("innerHeight", 800);
  expect(pagesShown(text)).toEqual({ page: 3, total: 3 });
  box(text, 900, 1400);
  expect(pagesShown(text)).toEqual({ page: 1, total: 3 });
});
it("counts the sheets used by footnotes as part of the document", () => {
  const page = document.createElement("div");
  page.dataset.pages = "1000";
  const flow = page.appendChild(document.createElement("div"));
  flow.className = "docs-page-flow";
  const text = flow.appendChild(document.createElement("div"));
  for (const element of [flow, text]) {
    Object.defineProperty(element, "offsetWidth", { value: 600 });
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
      top: -600,
      width: 300,
      height: element === flow ? 1300 : 30,
    } as DOMRect);
  }
  vi.stubGlobal("innerHeight", 600);
  expect(pagesShown(text)).toEqual({ page: 2, total: 3 });
});

it("starts with reflow on a phone and remembers a separate choice for the narrow screen", () => {
  const query = Object.assign(new EventTarget(), { matches: true });
  const storage = new Map<string, string>();
  vi.stubGlobal("CSS", { supports: () => true });
  vi.stubGlobal("matchMedia", () => query);
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => storage.get(name),
    setItem: (name: string, value: string) => storage.set(name, value),
  });
  const { result, unmount } = renderHook(() => usePageView(true));
  expect(result.current).toMatchObject({ phone: true, view: "pageless", pages: false });
  act(() => result.current.choose("pages"));
  expect(result.current.pages).toBe(true);
  query.matches = false;
  act(() => {
    query.dispatchEvent(new Event("change"));
  });
  expect(result.current).toMatchObject({ phone: false, view: "pages", pages: true });
  act(() => result.current.choose("pageless"));
  expect(result.current.pages).toBe(false);
  query.matches = true;
  act(() => {
    query.dispatchEvent(new Event("change"));
  });
  expect(result.current.pages).toBe(true);
  unmount();
  const reopened = renderHook(() => usePageView(true));
  expect(reopened.result.current.pages).toBe(true);
  storage.clear();
  act(() => {
    window.dispatchEvent(new Event("storage"));
  });
  expect(reopened.result.current.pages).toBe(false);
});

it("offers separate pages only to browsers that can lay them out", () => {
  vi.stubGlobal("CSS", undefined);
  expect(canShowPages()).toBe(false);
  vi.stubGlobal("CSS", {});
  expect(canShowPages()).toBe(false);
  vi.stubGlobal("CSS", { supports: () => true });
  expect(canShowPages()).toBe(true);
});

it("draws a sheet for each page with what is printed in its margins", () => {
  let resized: ResizeObserverCallback = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const setup: PageSetup = {
    paper: "a4",
    ...inch,
    header: "Plan",
    footer: "Draft",
    numbers: "bottom-right",
    total: true,
  };
  const props = { zoom: 100, title: "Plan" };
  const view = render(h(PageCanvas, { ...props, setup, pages: true }));
  const sheets = () =>
    [...view.container.querySelectorAll(".docs-sheet")].map((sheet) => sheet.textContent);
  expect(sheets()).toEqual(["PlanDraft1 of 1"]);
  const scale = view.container.querySelector(".docs-page-scale") as HTMLElement;
  const { height, pitch } = sheetPixels(setup);
  expect(scale.dataset).toMatchObject({ paper: "chosen", pages: String(pitch) });
  const grow = () =>
    resized(
      [{ borderBoxSize: [{ blockSize: height + pitch * 2 }] }] as unknown as ResizeObserverEntry[],
      {} as ResizeObserver,
    );
  fireEvent(window, new Event("resize"));
  view.rerender(h(PageCanvas, { ...props, setup, pages: true }));
  grow();
  view.rerender(h(PageCanvas, { ...props, setup: { ...setup }, pages: true }));
  expect(sheets()).toEqual(["PlanDraft1 of 3", "PlanDraft2 of 3", "PlanDraft3 of 3"]);
  view.rerender(h(PageCanvas, { ...props, setup: { numbers: "top-right" }, pages: true }));
  expect(scale.dataset.paper).toBe("printed");
  expect(sheets()[1]).toBe("2");
  view.rerender(h(PageCanvas, { ...props, setup }));
  expect(sheets()).toEqual([]);
  expect(scale.dataset).toMatchObject({ paper: "chosen" });
  expect(scale.style.getPropertyValue("--docs-sheet-width")).toMatch(/px$/);
  // A document from before there was a choice, on the page it always had.
  view.rerender(h(PageCanvas, props));
  expect(scale.dataset.paper).toBeUndefined();
  expect(scale.style.getPropertyValue("--docs-sheet-width")).toBe("");
});

const dialog = (setup: PageSetup, languages = ["en-GB"]) => {
  vi.stubGlobal("navigator", Object.create(navigator, { languages: { value: languages } }));
  const doc = new Doc();
  writePageSetup(doc, setup);
  const save = vi.fn((next: PageSetup, before: PageSetup) => writePageSetup(doc, next, before));
  const close = vi.fn();
  render(h(PageSetupDialog, { doc, save, close, done: vi.fn() }));
  return { doc, save, close };
};
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
it("keeps page setup actions in the phone keyboard area handled by the shell", () => {
  dialog({});
  const actions = screen.getByRole("button", { name: "Save" }).closest("[data-form-actions]");
  expect(actions).not.toBeNull();
  expect(actions?.contains(screen.getByRole("button", { name: "Cancel" }))).toBe(true);
  expect(actions?.contains(screen.getByLabelText("Footer"))).toBe(false);
});
it("keeps the current field in view as the page setup panel changes height", () => {
  const callbacks = new Map<Element, () => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly notify: () => void) {}
      observe(element: Element) {
        callbacks.set(element, this.notify);
      }
      disconnect() {
        for (const [key, fn] of callbacks) if (fn === this.notify) callbacks.delete(key);
      }
    },
  );
  dialog({});
  const footer = screen.getByLabelText("Footer");
  const panel = footer.closest(".docs-page-setup-body") as HTMLElement;
  const reveal = vi.spyOn(footer, "scrollIntoView");
  footer.focus();
  reveal.mockClear();
  const resize = callbacks.get(panel);
  expect(resize).toBeTypeOf("function");
  resize?.();
  expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  screen.getByRole("button", { name: "Cancel" }).focus();
  resize?.();
  expect(reveal).toHaveBeenCalledTimes(1);
  cleanup();
  expect(callbacks.has(panel)).toBe(false);
});
it("fits page setup above the touch browser keyboard until the dialog closes", () => {
  const viewport = Object.assign(new EventTarget(), { height: 640, offsetTop: 0 });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
  vi.stubGlobal("innerHeight", 640);
  vi.stubGlobal("visualViewport", viewport);
  dialog({});
  screen.getByLabelText("Footer").focus();
  viewport.height = 360;
  viewport.dispatchEvent(new Event("resize"));
  const root = document.documentElement;
  expect(root.hasAttribute("data-phone-keyboard")).toBe(true);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("280px");
  cleanup();
  expect(root.hasAttribute("data-phone-keyboard")).toBe(false);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("");
});
it("saves nothing about paper for an older document until somebody changes it", () => {
  const { doc } = dialog({});
  expect(screen.getByRole("combobox", { name: "Paper size" }).textContent).toBe(
    "A4 (21 × 29.7 cm)",
  );
  expect(screen.getByRole("combobox", { name: "Margins" }).textContent).toBe("Medium (2 cm)");
  fireEvent.change(screen.getByLabelText("Header"), { target: { value: "Plan" } });
  press("Save");
  expect(readPageSetup(doc)).toEqual({ header: "Plan" });
});
it("turns an older document's page without moving its margins", () => {
  const { doc } = dialog({});
  fireEvent.click(screen.getByRole("radio", { name: "Landscape" }));
  press("Save");
  expect(readPageSetup(doc)).toEqual({ paper: "a4", landscape: true, ...marginsOf(20) });
});
it("takes margins of one's own, says what is wrong with them, and doesn't save until it is right", () => {
  const { doc, save, close } = dialog(
    { paper: "120x200", landscape: true, ...marginsOf(25.4, 20) },
    ["en-US"],
  );
  expect(screen.getByRole("combobox", { name: "Paper size" }).textContent).toContain("Own size");
  const top = screen.getByLabelText<HTMLInputElement>("Top (in)");
  expect(top.value).toBe("1");
  expect(screen.getByLabelText<HTMLInputElement>("Left (in)").value).toBe("0.79");
  fireEvent.change(top, { target: { value: "x" } });
  expect(screen.getByRole("alert").textContent).toContain("as a number");
  press("Save");
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(top, { target: { value: "9" } });
  expect(screen.getByRole("alert").textContent).toContain("no room");
  fireEvent.change(top, { target: { value: "0,5" } });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Portrait" }));
  press("Save");
  expect(close).toHaveBeenCalled();
  // A field nobody typed in keeps its exact length, however it is rounded on the screen.
  expect(readPageSetup(doc)).toEqual({ paper: "120x200", ...marginsOf(12.7, 20, 25.4) });
});

it("guides the keyboard to the custom margin to correct and preserves the remaining settings", () => {
  const { doc, save, close } = dialog({ paper: "a4", ...marginsOf(20), marginLeft: 23 });
  const header = screen.getByLabelText<HTMLInputElement>("Header");
  fireEvent.change(header, { target: { value: "Routes" } });
  const left = screen.getByLabelText<HTMLInputElement>("Left (cm)");
  for (const text of ["abc", "99"]) {
    fireEvent.change(left, { target: { value: text } });
    const error = screen.getByRole("alert");
    expect(left.getAttribute("aria-describedby")).toBe(error.id);
    expect(left.getAttribute("aria-invalid")).toBe("true");
    for (const side of ["Top", "Right", "Bottom"]) {
      const field = screen.getByLabelText(side + " (cm)");
      expect(field.hasAttribute("aria-describedby")).toBe(false);
      expect(field.getAttribute("aria-invalid")).not.toBe("true");
    }
    header.focus();
    press("Save");
    expect(document.activeElement).toBe(left);
    expect(save).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  }
  fireEvent.change(left, { target: { value: "2.2" } });
  press("Save");
  expect(readPageSetup(doc)).toEqual({
    paper: "a4",
    ...marginsOf(20),
    marginLeft: 22,
    header: "Routes",
  });
});

it("keeps all custom fields while a partial entry matches a preset", () => {
  const { doc } = dialog({ paper: "a4", ...marginsOf(20), marginLeft: 23 });
  const left = screen.getByLabelText<HTMLInputElement>("Left (cm)");
  left.focus();
  fireEvent.change(left, { target: { value: "2" } });
  expect(document.activeElement).toBe(left);
  fireEvent.change(left, { target: { value: "2,7" } });
  press("Save");
  expect(readPageSetup(doc)).toEqual({ paper: "a4", ...marginsOf(20), marginLeft: 27 });
});

it("asks for a margin that will be kept when the document is reopened on oversized paper", () => {
  const { doc, save } = dialog({ paper: "200x1000", ...marginsOf(23) });
  const top = screen.getByLabelText<HTMLInputElement>("Top (cm)");
  fireEvent.change(top, { target: { value: "60" } });
  press("Save");
  expect(save).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(top);
  expect(screen.getByRole("alert").textContent).toContain("50 cm");
  fireEvent.change(top, { target: { value: "50" } });
  press("Save");
  expect(readPageSetup(doc).marginTop).toBe(500);
});

it("counts long documents at fractional zoom using the width before rounding", () => {
  const layout = document.createElement("div");
  const text = layout.appendChild(document.createElement("div"));
  const place = text.appendChild(document.createElement("p"));
  document.body.appendChild(layout);
  layout.dataset.pages = "1000";
  const rect = vi.spyOn(text, "getBoundingClientRect");
  const offset = vi.spyOn(text, "offsetWidth", "get");
  vi.spyOn(place, "getBoundingClientRect").mockReturnValue({ top: 2 } as DOMRect);
  vi.stubGlobal("innerHeight", 800);
  for (const width of [100.45, 100.55]) {
    text.style.width = `${width}px`;
    offset.mockReturnValue(Math.round(width));
    rect.mockReturnValue({ top: -25000, height: 49900, width: width / 2 } as DOMRect);
    expect(pageAt(text, place)).toBe(51);
    expect(pagesShown(text)).toEqual({ page: 51, total: 100 });
  }
  text.style.width = "";
  offset.mockReturnValue(0);
  expect(pagesShown(text)).toBeUndefined();
  rect.mockReturnValue({ width: 0 } as DOMRect);
  expect(pageAt(text, place)).toBeUndefined();
  expect(pagesShown(text)).toBeUndefined();
  layout.remove();
});

it("updates the page number when the viewport or zoom changes without scrolling", () => {
  const scale = document.createElement("div");
  scale.className = "docs-page-scale";
  scale.dataset.pages = "1000";
  const flow = scale.appendChild(document.createElement("div"));
  flow.className = "docs-page-flow";
  const text = flow.appendChild(document.createElement("div"));
  flow.style.width = "600px";
  vi.spyOn(flow, "getBoundingClientRect").mockReturnValue({
    top: -200,
    width: 300,
    height: 1900,
  } as DOMRect);
  vi.stubGlobal("innerHeight", 400);
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => {
    fn();
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const observed = new Set<Element>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(element: Element) {
        observed.add(element);
      }
      disconnect() {
        observed.clear();
      }
    },
  );
  const panel = render(h(PageCount, { editor: { view: { dom: text } } as unknown as Editor }));
  expect(panel.container.textContent).toBe("Page 1 of 4");
  vi.stubGlobal("innerHeight", 800);
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
  expect(panel.container.textContent).toBe("Page 2 of 4");
  expect(observed.has(scale)).toBe(true);
  expect(observed.has(flow)).toBe(true);
  // A phone's toolbar covers the bottom of the scroller, also when a note
  // has focus. The page count should clear it and follow the keyboard.
  const main = document.body.appendChild(document.createElement("main"));
  main.id = "main-content";
  const bar = main.appendChild(document.createElement("div"));
  bar.className = "docs-toolbar";
  bar.style.position = "fixed";
  vi.spyOn(main, "getBoundingClientRect").mockReturnValue({ bottom: 744 } as DOMRect);
  const barBox = vi.spyOn(bar, "getBoundingClientRect");
  const counter = panel.container.querySelector(".docs-page-count") as HTMLElement;
  try {
    for (const top of [696, 350]) {
      barBox.mockReturnValue({ top } as DOMRect);
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(counter.style.bottom).toBe(`${744 - top + 12}px`);
    }
  } finally {
    main.remove();
  }
  panel.unmount();
  expect(observed.size).toBe(0);
});
