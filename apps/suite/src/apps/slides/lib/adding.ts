// AUTHORED-BY Claude Opus 5.6
/** Where things go when they are added to a slide. */
import type { Deck, Slide, SlideObject } from "@jeswr/solid-slides";
import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import { BODY_SIZE, type Box, regions, SLIDE_WIDTH, slideHeight } from "./design";
import type { Crop } from "./import/crop";
import {
  fitted,
  freePlace,
  isLine,
  middleOf,
  PADDING,
  type Point,
  type Shape,
  tiled,
  withObjects,
} from "./objects";
import { writeSlideBlock } from "./text/markdown";

export interface AddedPicture {
  url: string;
  width: number;
  height: number;
  alt?: string;
}
/** What a picture is taken to measure when its file doesn't say. */
export const UNKNOWN_SIZE = { width: 480, height: 360 } as const;
export async function pictureSize(picture: Blob): Promise<{ width: number; height: number }> {
  const address = await imageBlobUrl(picture).catch(() => undefined);
  if (!address) return UNKNOWN_SIZE;
  // An image element shows some slightly damaged files that other ways of reading them refuse.
  const image = new Image();
  return new Promise((resolve) => {
    const done = () => {
      URL.revokeObjectURL(address);
      const { naturalWidth: width, naturalHeight: height } = image;
      resolve(width && height ? { width, height } : UNKNOWN_SIZE);
    };
    image.onload = done;
    image.onerror = done;
    image.src = address;
  });
}

const isEmpty = ({ title, body, secondBody, image, drawing, objects }: Slide) =>
  !title?.trim() && !body?.trim() && !secondBody?.trim() && !image && !drawing && !objects?.length;
/** One picture on a slide with room for it becomes the slide's own, beside its text. */
const takesPicture = ({ layout, image, objects }: Slide) =>
  !image && (layout === "image" || (layout === "title-and-body" && !objects?.length));

/** The least that the longer side of a placed picture measures, so that it can be got hold of. */
const HANDY = 64;
function handy(picture: AddedPicture): AddedPicture {
  const scale = Math.max(1, HANDY / Math.max(picture.width, picture.height));
  return { ...picture, width: picture.width * scale, height: picture.height * scale };
}
/**
 * A slide with pictures added: the first beside its text where the layout has room, and otherwise
 * placed freely, at `at` or in the middle. Several are laid out side by side.
 */
export function withPictures(
  slide: Slide,
  added: readonly AddedPicture[],
  aspectRatio: Deck["aspectRatio"],
  at?: Point,
): Slide {
  const pictures = added.map(handy);
  const [first] = pictures as [AddedPicture];
  const height = slideHeight(aspectRatio);
  const objects = slide.objects ?? [];
  const placed = (
    picture: AddedPicture,
    place: Pick<SlideObject, "x" | "y" | "width" | "height">,
  ) => ({
    id: crypto.randomUUID(),
    ...place,
    image: picture.url,
    ...(picture.alt ? { alt: picture.alt } : {}),
  });
  if (pictures.length === 1) {
    if (takesPicture(slide))
      return { ...slide, layout: "image", image: first.url, imageAlt: first.alt ?? "" };
    const blank = slide.layout === "blank" && isEmpty(slide);
    const size = fitted(
      first,
      blank
        ? { width: SLIDE_WIDTH - 96, height: height - 96 }
        : { width: SLIDE_WIDTH / 2, height: height * 0.6 },
    );
    // Readers that know only the slide picture can still show a single picture on a blank slide.
    const target =
      blank && !slide.imageAlt ? { ...slide, image: first.url, imageAlt: first.alt ?? "" } : slide;
    return withObjects(target, [
      ...objects,
      placed(first, freePlace(size, at ?? middleOf({ aspectRatio }), objects)),
    ]);
  }
  // Text keeps the left half, as beside one picture.
  const beside =
    slide.body?.trim() && !slide.secondBody?.trim() && takesPicture(slide) ? "two-column" : null;
  const layout =
    beside ?? (slide.layout === "image" && !slide.image ? "title-and-body" : slide.layout);
  const boxes = regions(layout, aspectRatio, { text: true, media: 0 });
  const area: Box =
    slide.layout === "blank" && isEmpty(slide)
      ? { x: 48, y: 48, w: SLIDE_WIDTH - 96, h: height - 96 }
      : ((beside ? boxes.second : undefined) ??
        (boxes.body && layout === "title-and-body"
          ? boxes.body
          : { x: 64, y: height * 0.25, w: SLIDE_WIDTH - 128, h: height * 0.65 }));
  const places = tiled(pictures, area);
  return withObjects({ ...slide, layout }, [
    ...objects,
    ...pictures.map((picture, index) => placed(picture, places[index] as (typeof places)[number])),
  ]);
}
/** A placed picture by its id. The slide's own has none, but someone may have placed it meanwhile. */
const pictureIn = (slide: Slide, id: string | undefined) =>
  slide.objects?.find((object) =>
    id ? object.id === id : !!slide.image && object.image === slide.image,
  );
/** A slide's picture, or one placed on it, shown as another picture in the same room. */
export function withReplaced(slide: Slide, id: string | undefined, picture: AddedPicture): Slide {
  const old = pictureIn(slide, id);
  if (!old) return { ...slide, layout: "image", image: picture.url, imageAlt: "" };
  const { width, height } = fitted(
    // Large enough to fill the old one's room, whichever way round it is.
    { width: picture.width * 1000, height: picture.height * 1000 },
    old,
  );
  const { alt: _, ...rest } = old;
  const next: SlideObject = {
    ...rest,
    image: picture.url,
    x: Math.round(old.x + (old.width - width) / 2),
    y: Math.round(old.y + (old.height - height) / 2),
    width: Math.max(1, width),
    height: Math.max(1, height),
  };
  const own = slide.image && slide.image === old.image ? { image: picture.url, imageAlt: "" } : {};
  return {
    ...slide,
    ...own,
    objects: (slide.objects as SlideObject[]).map((object) => (object === old ? next : object)),
  };
}
/**
 * A slide once part of a picture was cut away: what is left stays exactly where it was. Undefined
 * if the picture has gone or changed meanwhile.
 */
export function withCropped(
  slide: Slide,
  id: string | undefined,
  image: string,
  cropped: string,
  crop: Crop,
): Slide | undefined {
  const old = pictureIn(slide, id);
  if (!old) return !id && slide.image === image ? { ...slide, image: cropped } : undefined;
  if (old.image !== image) return undefined;
  const width = Math.max(1, Math.round(old.width * (1 - crop.left - crop.right)));
  const height = Math.max(1, Math.round(old.height * (1 - crop.top - crop.bottom)));
  // A turned picture is turned about its middle, so the new middle moves along with the turn.
  const across = (old.width * (crop.left - crop.right)) / 2;
  const down = (old.height * (crop.top - crop.bottom)) / 2;
  const turn = ((old.rotation ?? 0) * Math.PI) / 180;
  const x = old.x + old.width / 2 + across * Math.cos(turn) - down * Math.sin(turn);
  const y = old.y + old.height / 2 + across * Math.sin(turn) + down * Math.cos(turn);
  const next: SlideObject = {
    ...old,
    image: cropped,
    x: Math.round(x - width / 2),
    y: Math.round(y - height / 2),
    width,
    height,
  };
  return {
    ...slide,
    ...(slide.image === image ? { image: cropped } : {}),
    objects: (slide.objects as SlideObject[]).map((object) => (object === old ? next : object)),
  };
}

const LINE = Math.ceil(BODY_SIZE.content * 1.42) + 2 * PADDING.y;
export function newTextBox(slide: Slide, aspectRatio: Deck["aspectRatio"], text = ""): SlideObject {
  const width = text ? 480 : 320;
  return {
    id: crypto.randomUUID(),
    ...freePlace({ width, height: LINE }, middleOf({ aspectRatio }), slide.objects ?? []),
    ...(text ? { text } : {}),
  };
}
/** Words from elsewhere, as Markdown that shows them as they are. */
export function pastedText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map(
      (paragraph) =>
        writeSlideBlock({
          type: "paragraph",
          content: paragraph
            .split("\n")
            .flatMap((line, at) => [
              ...(at ? [{ type: "hardBreak" }] : []),
              ...(line.trim() ? [{ type: "text", text: line.trim() }] : []),
            ]),
        }) ?? "",
    )
    .filter(Boolean)
    .join("\n\n");
}
const SHAPE_SIZES: Partial<Record<Shape, { width: number; height: number }>> = {
  ellipse: { width: 160, height: 160 },
  star: { width: 160, height: 160 },
  diamond: { width: 160, height: 160 },
  "block-arrow": { width: 200, height: 100 },
  line: { width: 240, height: 0 },
  arrow: { width: 240, height: 0 },
};
export function newShape(
  slide: Slide,
  aspectRatio: Deck["aspectRatio"],
  shape: Shape,
): SlideObject {
  const size = SHAPE_SIZES[shape] ?? { width: 200, height: 130 };
  const object: SlideObject = {
    id: crypto.randomUUID(),
    ...freePlace(size, middleOf({ aspectRatio }), slide.objects ?? []),
    shape,
  };
  return isLine(object)
    ? { ...object, stroke: "ink" }
    : { ...object, fill: "accent", textColour: "paper", textAlign: "center" };
}
