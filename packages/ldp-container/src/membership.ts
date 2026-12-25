// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { Container, ContainerDataset, type Resource } from "@solid/object";
import { DataFactory } from "n3";

class Listing extends ContainerDataset {
  /** The subject of every `ldp:contains` statement, repeated per statement. */
  get containers(): Iterable<Container> {
    return this.subjectsOf("http://www.w3.org/ns/ldp#contains", Container);
  }
}

/**
 * The resources a dataset says `containerUrl` contains, unchecked and with their typed metadata.
 * Statements about any other subject are ignored. When the dataset does not name the container
 * exactly as requested, an equivalent spelling counts: servers differ on the trailing slash and
 * on which characters they percent-encode.
 */
export function containedResources(dataset: DatasetCore, containerUrl: string): Resource[] {
  const members = [...new Container(containerUrl, dataset, DataFactory).contains];
  if (members.length > 0) return members;
  const requested = path(new URL(containerUrl));
  const spellings = new Map<string, Container>();
  for (const container of new Listing(dataset, DataFactory).containers) {
    if (container.termType === "NamedNode" && !spellings.has(container.id))
      spellings.set(container.id, container);
  }
  return [...spellings.values()]
    .filter((container) => {
      const stated = URL.parse(container.id, containerUrl);
      // A query or fragment names something other than the container.
      return stated !== null && !stated.search && !stated.hash && path(stated) === requested;
    })
    .flatMap((container) => [...container.contains]);
}

/** Origin and path with uniform percent-encoding and no trailing slash. */
function path(url: URL): string {
  const segments = url.pathname.replace(/\/$/, "").split("/");
  return url.origin + segments.map(uniform).join("/");
}

function uniform(segment: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(segment));
  } catch {
    return segment;
  }
}
