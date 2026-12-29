// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { type DatasetCore, parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { DatasetWrapper, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { type Deck, normaliseLineEndings, type Slide, type SlideObject } from "./deck.js";
import { entities } from "./generated/model.js";
import { DeckProperties, properties } from "./properties.js";

export { entities } from "./generated/model.js";
export const PRESENTATION_CLASS = "http://schema.org/PresentationDigitalDocument";

/** Repeated children cannot be composite projections. Each is still a generated entity. */
export function buildDeck(resource: string, input: Deck): Store {
  return prepareDeck(resource, input, properties(input), true).store;
}
/** Keep the projection validated by the builder for repository receipts. */
export function prepareDeck(
  resource: string,
  input: Deck,
  retained?: DeckProperties,
  keepLabels = false,
) {
  const deck = normaliseLineEndings(input);
  const urls = deck.slides.map((slide) => `${resource}#slide-${encodeURIComponent(slide.id)}`);
  if (new Set(urls).size !== urls.length) throw new TypeError("Slide identifiers must be unique");
  const store = entities.Presentation.build(resource, { ...deck, slideUrls: urls });
  deck.slides.forEach((slide, index) => {
    const url = urls[index] as string;
    const objects = slide.objects ?? [];
    const objectUrls = objects.map((object) => objectUrl(url, object.id));
    if (new Set(objectUrls).size !== objectUrls.length)
      throw new TypeError("Object identifiers must be unique on a slide");
    const child = entities.Slide.build(url, {
      ...slide,
      ...(objects.length ? { objectUrls } : {}),
    });
    if (!entities.Slide.parse(url, child)) throw new TypeError("Invalid slide");
    store.addQuads([...child]);
    objects.forEach((object, position) => {
      store.addQuads([
        ...entities.SlideObject.build(objectUrls[position] as string, { ...object, position }),
      ]);
    });
  });
  retained?.write(resource, store, keepLabels);
  const projected = parseDeck(resource, store);
  if (!projected) throw new TypeError("Invalid presentation");
  // Generated accessors can omit invalid optional values. Refuse an edit that would silently
  // change what is grouped, or what the audience sees on a click. Positions may reorder slides.
  const byId = new Map(deck.slides.map((slide) => [slide.id, slide]));
  for (const slide of projected.slides) {
    const input = byId.get(slide.id) as Slide;
    if (slide.pointByPoint !== input.pointByPoint) throw new TypeError("Invalid slide animation");
    input.objects?.forEach((object, at) => {
      const saved = slide.objects?.[at];
      if (
        saved?.group !== object.group ||
        saved?.entrance !== object.entrance ||
        saved?.entranceClick !== object.entranceClick
      )
        throw new TypeError("Invalid group or entrance");
    });
  }
  return { store, deck: projected };
}
/** The slash can't come from an identifier, which is encoded, so no two objects share an address. */
const objectUrl = (slide: string, id: string) => `${slide}/object-${encodeURIComponent(id)}`;
/** A slide's objects in order, or undefined when one can't be read. */
function parseObjects(
  slide: string,
  urls: readonly string[],
  dataset: DatasetCore,
  retained: DeckProperties,
  target: string,
): SlideObject[] | undefined {
  const start = objectUrl(slide, "");
  const objects: (SlideObject & { position: number })[] = [];
  for (const url of urls) {
    const object = url.startsWith(start) && entities.SlideObject.parse(url, dataset);
    if (!object) return undefined;
    try {
      const id = decodeURIComponent(url.slice(start.length));
      retained.read(dataset, entities.SlideObject, url, objectUrl(target, id));
      objects.push({ ...object, id });
    } catch {
      return undefined;
    }
  }
  if (new Set(objects.map(({ id }) => id)).size !== objects.length) return undefined;
  return objects
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map(({ position: _, ...object }) => object);
}
function parseDeckAt(resource: string, dataset: DatasetCore, target = resource): Deck | undefined {
  const presentation = entities.Presentation.parse(resource, dataset);
  if (!presentation) return undefined;
  const { slideUrls = [], ...fields } = presentation;
  const retained = new DeckProperties(target);
  retained.read(
    dataset,
    entities.Presentation,
    entities.Presentation.subject(resource),
    entities.Presentation.subject(target),
  );
  const slides: Slide[] = [];
  for (const url of slideUrls) {
    if (!url.startsWith(`${resource}#slide-`)) return undefined;
    const parsed = entities.Slide.parse(url, dataset);
    if (!parsed) return undefined;
    const { objectUrls = [], ...slide } = parsed;
    try {
      const id = decodeURIComponent(url.slice(`${resource}#slide-`.length));
      const address = `${target}#slide-${encodeURIComponent(id)}`;
      retained.read(dataset, entities.Slide, url, address);
      const objects = parseObjects(url, objectUrls, dataset, retained, address);
      if (!objects) return undefined;
      slides.push({
        ...slide,
        id,
        ...(objects.length ? { objects } : {}),
      });
    } catch {
      return undefined;
    }
  }
  slides.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  if (new Set(slides.map((slide) => slide.id)).size !== slides.length) return undefined;
  return retained.attach({ ...fields, slides });
}
class DeckDataset extends DatasetWrapper {
  presentations(): string[] {
    return [...this.instancesOf(PRESENTATION_CLASS, TermWrapper)]
      .filter((term) => term.termType === "NamedNode")
      .map((term) => term.value);
  }
}
/** The document a presentation subject was written in, when it follows the hash-it convention. */
function documentOf(subject: string): string | undefined {
  try {
    const url = new URL(subject);
    url.hash = "";
    return entities.Presentation.subject(url.href) === subject ? url.href : undefined;
  } catch {
    return undefined;
  }
}
/**
 * Reads the presentation at `resource`. A deck moved or copied to another URL keeps the
 * absolute IRIs it was written with, so when `resource` holds no presentation of its own and
 * the document has exactly one presentation, it is read at its original location. The deck
 * carries no URLs, so the next save rewrites it under `resource`.
 */
export function parseDeck(resource: string, dataset: DatasetCore): Deck | undefined {
  const own = entities.Presentation.subject(resource);
  const subjects = new Set(new DeckDataset(dataset, DataFactory).presentations());
  if (subjects.has(own) || subjects.size !== 1) return parseDeckAt(resource, dataset);
  const original = documentOf([...subjects][0] as string);
  return original ? parseDeckAt(original, dataset, resource) : undefined;
}
export async function serializeDeck(resource: string, deck: Deck): Promise<string> {
  return serialize([...prepareDeck(resource, deck, properties(deck)).store]);
}
export async function parseDeckDocument(
  resource: string,
  body: string,
  contentType = "text/turtle",
) {
  return parseDeck(resource, await parseRdf(body, contentType, { baseIRI: resource }));
}
