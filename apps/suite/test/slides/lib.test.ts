// AUTHORED-BY Claude Opus 5.6

import { newDeck, newSlide, type Slide } from "@jeswr/solid-slides";
import { afterEach, expect, it, vi } from "vitest";
import { choosePicture } from "../../src/apps/slides/lib/data/pictures";
import {
  fitScale,
  isOpening,
  regions,
  SMALLEST_FIT,
  shownMedia,
  slideHeight,
} from "../../src/apps/slides/lib/design";
import { downloadMarkdown, downloadPptx, fileName } from "../../src/apps/slides/lib/export";
import {
  offersPictures,
  PICTURE_LIMIT,
  pictureFiles,
  pictureProblem,
} from "../../src/apps/slides/lib/picture-files";
import {
  blankDeck,
  type DeckTemplate,
  deckFromTemplate,
  TEMPLATES,
  templateCover,
  UNTITLED,
} from "../../src/apps/slides/lib/templates";
import { whenChanged } from "../../src/apps/slides/lib/when";
import { formatDay } from "../../src/lib/dates";
import "../drive-ui-dom";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const inside = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }, height: number) =>
  x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 960 && y + h <= height;
it("keeps every part of every layout on the slide", () => {
  const layouts = ["title", "title-and-body", "two-column", "section", "image", "blank"] as const;
  for (const layout of layouts)
    for (const ratio of ["16:9", "4:3"] as const)
      for (const text of [true, false])
        for (const media of [0, 1, 2]) {
          const {
            title,
            body,
            second,
            rule,
            media: boxes,
          } = regions(layout, ratio, {
            text,
            media,
          });
          expect(boxes).toHaveLength(media);
          for (const box of [title, body, second, rule, ...boxes])
            if (box) expect(inside(box, slideHeight(ratio)), `${layout} ${ratio}`).toBe(true);
          expect(Boolean(rule)).toBe(isOpening(layout));
        }
  // A picture alone gets the whole slide under the title; with text they share it.
  const alone = regions("image", "16:9", { text: false, media: 1 });
  const shared = regions("image", "16:9", { text: true, media: 1 });
  expect(alone.body).toBeUndefined();
  expect(alone.media[0]?.w).toBeGreaterThan(shared.media[0]?.w as number);
});
it("finds the largest scale that fits and leaves it applied", () => {
  const tried: number[] = [];
  const limit = (most: number) => (scale: number) => {
    tried.push(scale);
    return scale <= most;
  };
  expect(fitScale(limit(1))).toBe(1);
  const scale = fitScale(limit(0.7));
  expect(scale).toBeLessThanOrEqual(0.7);
  expect(scale).toBeGreaterThan(0.68);
  expect(tried.at(-1)).toBe(scale);
  expect(fitScale(limit(0.1))).toBe(SMALLEST_FIT);
});
it("shows a picture on picture slides only, and a drawing on any", () => {
  const slide = {
    ...newSlide("a"),
    image: "https://p.example/a.png",
    drawing: "https://p.example/d",
  };
  expect(shownMedia(slide)).toEqual([{ url: slide.drawing, kind: "drawing" }]);
  expect(shownMedia({ ...slide, layout: "image" }).map(({ kind }) => kind)).toEqual([
    "image",
    "drawing",
  ]);
  expect(shownMedia({ ...newSlide("a"), layout: "image" })).toEqual([]);
});

it("starts blank presentations and templates as ordinary decks", () => {
  const now = new Date("2026-03-01T10:00:00Z");
  expect(blankDeck(now)).toMatchObject({ name: UNTITLED, created: now, slides: [{ title: "" }] });
  expect(blankDeck().slides).toHaveLength(1);
  for (const template of TEMPLATES) {
    const deck = deckFromTemplate(template, now);
    expect(deck).toMatchObject({ name: template.name, theme: template.theme, modified: now });
    expect(deck).toMatchObject(template.look ?? {});
    expect(deck.slides.map((slide) => slide.position)).toEqual(template.slides.map((_, at) => at));
    expect(new Set(deck.slides.map((slide) => slide.id)).size).toBe(deck.slides.length);
    expect(templateCover(template).title).toBe(deck.slides[0]?.title);
  }
  expect(deckFromTemplate(TEMPLATES[0] as DeckTemplate).created.getTime()).toBeGreaterThan(
    now.getTime(),
  );
});

it("says when something changed the way people do", () => {
  const now = new Date(2026, 2, 11, 9, 30).getTime();
  const at = (...parts: [number, number, number, number, number]) =>
    whenChanged(new Date(...parts), now);
  expect(at(2026, 2, 11, 9, 30)).toBe("just now");
  // Another device's clock may run ahead.
  expect(at(2026, 2, 12, 9, 30)).toBe("just now");
  expect(at(2026, 2, 11, 9, 29)).toBe("1 minute ago");
  expect(at(2026, 2, 11, 8, 45)).toBe("45 minutes ago");
  expect(at(2026, 2, 11, 8, 30)).toBe("1 hour ago");
  expect(at(2026, 2, 11, 1, 0)).toBe("8 hours ago");
  expect(at(2026, 2, 10, 23, 0)).toBe("yesterday");
  expect(at(2026, 2, 8, 9, 0)).toBe("3 days ago");
  expect(at(2026, 2, 4, 9, 0)).toBe(formatDay("2026-03-04"));
  expect(at(2025, 2, 4, 9, 0)).toBe(formatDay("2025-03-04"));
});

it("accepts pictures dropped or pasted, and says why another file can't be added", () => {
  const items = (...types: string[]) => types.map((type) => ({ type })) as never;
  expect(offersPictures(null)).toBe(false);
  expect(offersPictures({ types: ["text/plain"], items: items() })).toBe(false);
  expect(offersPictures({ types: ["Files"], items: items() })).toBe(true);
  expect(offersPictures({ types: ["Files"], items: items("image/png") })).toBe(true);
  expect(offersPictures({ types: ["Files"], items: items("application/pdf") })).toBe(false);
  const png = new File(["x"], "a.png", { type: "image/png" });
  const files = [png, new File(["x"], "a.pdf", { type: "application/pdf" })];
  expect(pictureFiles({ files: files as never })).toEqual([png]);
  expect(pictureFiles(null)).toEqual([]);
  expect(pictureProblem(png)).toBeUndefined();
  expect(pictureProblem({ name: "a.svg", type: "image/svg+xml", size: 1 })).toContain(
    "Choose a PNG",
  );
  expect(pictureProblem({ name: "a.png", type: "image/png", size: PICTURE_LIMIT + 1 })).toContain(
    "smaller than 10 MB",
  );
});

it("names downloads after the presentation, without characters file systems refuse", () => {
  expect(fileName({ name: "Plan" }, "md")).toBe("Plan.md");
  expect(fileName({ name: ' ../a:b*c?"<>|\\d\u0007 ' }, "pptx")).toBe(" a b c d.pptx");
  expect(fileName({ name: "  " }, "md")).toBe(`${UNTITLED}.md`);
  expect(fileName({ name: "x".repeat(300) }, "md")).toHaveLength(123);
});
it("downloads Markdown and PowerPoint, asking no other site for a picture unless agreed", async () => {
  vi.useFakeTimers();
  const blobs: Blob[] = [];
  URL.createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return "blob:x";
  }) as never;
  URL.revokeObjectURL = vi.fn();
  const saved: string[] = [];
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47]);
  png[19] = 4;
  png[23] = 4;
  const read = () =>
    vi.fn(async () => new Response(png, { headers: { "content-type": "image/png" } }));
  const session = {
    mode: "solid",
    storageUrl: "https://pod.example/",
    fetch: read(),
    publicFetch: read(),
  };
  const picture = (id: string, image: string): Slide => ({
    ...newSlide(id),
    layout: "image",
    image,
  });
  const outside = "https://other.example/b.png";
  const deck = {
    ...newDeck("Plan", new Date(0)),
    slides: [picture("a", "https://pod.example/slides/a.png"), picture("b", outside)],
  };
  expect(downloadMarkdown(deck)).toMatch(
    /^Markdown holds the text of your slides\. Their pictures only/,
  );
  expect(await blobs[0]?.text()).toContain("---");
  const url = "https://pod.example/slides/plan.ttl";
  expect(await downloadPptx(deck, session as never, url)).toContain("1 image couldn't be included");
  expect(session.publicFetch).not.toHaveBeenCalled();
  choosePicture(session as never, outside);
  expect(await downloadPptx(deck, session as never, url)).toBeUndefined();
  expect(session.publicFetch).toHaveBeenCalledTimes(1);
  expect(saved).toEqual(["Plan.md", "Plan.pptx", "Plan.pptx"]);
  vi.runAllTimers();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
});

it("says what a Markdown file doesn't show, and nothing when it shows it all", () => {
  vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
  vi.useFakeTimers();
  const box = { id: "a", x: 0, y: 0, width: 10, height: 10 };
  const told = (slide: Partial<Slide>) =>
    downloadMarkdown({ ...newDeck("Plan"), slides: [{ ...newSlide("s"), ...slide }] });
  expect(told({ body: "Words" })).toBeUndefined();
  expect(told({ objects: [{ ...box, image: "https://pod.example/a.png" }] })).toContain(
    "Their pictures only show",
  );
  expect(
    told({ drawing: "https://pod.example/a.ttl", objects: [{ ...box, text: "Aside" }] }),
  ).toContain("Their drawings and text boxes and shapes placed on slides only show");
  vi.runAllTimers();
  vi.unstubAllGlobals();
});
