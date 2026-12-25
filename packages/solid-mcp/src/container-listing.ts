// AUTHORED-BY Claude Opus 5.6
import { isContainerUrl } from "@jeswr/guarded-fetch";
import { DataFactory, type Store } from "n3";

/**
 * The container whose listing a dataset read from `address` holds, if any. What it states of
 * that address, with or without its query and trailing slash, comes first. Other subjects are
 * not evidence about a container address; elsewhere the first one names what an alias stands for.
 */
export function listedContainer(dataset: Store, address: string): string | undefined {
  const containers = dataset
    .getSubjects(DataFactory.namedNode("http://www.w3.org/ns/ldp#contains"), null, null)
    .filter((subject) => subject.termType === "NamedNode")
    .map((subject) => subject.value);
  const own = address.split(/[?#]/, 1)[0] as string;
  return (
    containers.find((container) => container === own || container === `${own}/`) ??
    containers.find((container) => spelling(container) === spelling(own)) ??
    (isContainerUrl(own) ? undefined : containers[0])
  );
}

/** An address with uniform percent-encoding and no trailing slash: servers spell folders differently. */
function spelling(address: string): string {
  return address
    .replace(/\/$/, "")
    .split("/")
    .map((segment) => {
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return segment;
      }
    })
    .join("/");
}
