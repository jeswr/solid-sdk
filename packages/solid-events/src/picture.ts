// AUTHORED-BY Claude Opus 5.6
/**
 * A picture kept in the event document itself. The event's schema:image names a schema:ImageObject
 * in the same document, whose schema:contentUrl is the picture as a small `data:` URL. So exactly
 * the people who can open the event can see it, it goes when the event goes, and showing it asks
 * no other server for anything. In `EventData` it is simply the `image`.
 */
import type { DataFactory, DatasetCore } from "@rdfjs/types";
import { type EventData, entities, eventDocumentUrl, isEventPicture, RDF } from "./model.js";

const SCHEMA = "https://schema.org/";
const pictureUrl = (eventUrl: string) => `${eventDocumentUrl(eventUrl)}#picture`;

/** The event's graph, with its picture if it keeps one. */
export function buildEvent(
  url: string,
  data: EventData,
  factory?: DataFactory,
): ReturnType<typeof entities.Event.build> {
  if (!data.image || !isEventPicture(data.image)) return entities.Event.build(url, data);
  if (!factory) throw new Error("A picture needs an RDF data factory");
  const at = pictureUrl(url);
  const graph = entities.Event.build(url, { ...data, image: at });
  const picture = factory.namedNode(at);
  for (const [predicate, object] of [
    [RDF.type, `${SCHEMA}ImageObject`],
    [`${SCHEMA}contentUrl`, data.image],
  ] as const)
    graph.add(factory.quad(picture, factory.namedNode(predicate), factory.namedNode(object)));
  return graph;
}

/** The event in a document, with the picture it keeps. One that isn't a small raster picture
 * counts as none. */
export function parseEvent(url: string, dataset: DatasetCore): EventData | undefined {
  const event = entities.Event.parse(url, dataset);
  const at = pictureUrl(url);
  if (event?.image !== at) return event;
  const { image: _named, ...rest } = event;
  for (const { subject, predicate, object } of dataset)
    if (
      subject.value === at &&
      predicate.value === `${SCHEMA}contentUrl` &&
      object.termType === "NamedNode" &&
      isEventPicture(object.value)
    )
      return { ...rest, image: object.value };
  return rest;
}
