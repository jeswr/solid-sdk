// AUTHORED-BY GPT-6.3 Astra
import { extractMediaType, parseRdf } from "@jeswr/fetch-rdf";
import { requireStrongEtag } from "@jeswr/pod-access/requests-solid";
import type { DataFactory, DatasetCore } from "@rdfjs/types";
import model, { entities } from "./generated/model.js";
import { actionGraph, ensure, HostingConflict, HostingError } from "./hosting-protocol.js";
import type { HostingActionData } from "./model.js";

const limits = {
  request: [16 * 1024, 24],
  invitee: [16 * 1024, 8],
  event: [512 * 1024, 2048],
  briefing: [512 * 1024, 8192],
  log: [2 * 1024 * 1024, 20000],
} as const;
type Kind = keyof typeof limits;
export type HostingGraph = ReturnType<typeof entities.Event.build>;

export function validator(value: string | null): string {
  requireStrongEtag(value);
  ensure(value && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value));
  return value;
}
export function responseAt(url: string, response: Response) {
  const locations = ["location", "content-location"].map((name) => response.headers.get(name));
  ensure(
    !response.redirected &&
      (!response.url || response.url === url) &&
      !response.headers.has("content-range") &&
      locations.every(
        (location) => location === null || location === url || location === new URL(url).pathname,
      ),
    "The server changed the address.",
  );
}

/** A valid Turtle prefix could omit the rest of the graph. Compare declared
 * lengths while streaming. Browser fetch already decodes compressed bytes. */
export function completeBody(response: Response) {
  const { body, headers } = response;
  ensure(body && !headers.has("content-range"));
  const length = headers.get("content-length");
  if (length === null || headers.has("content-encoding")) return body;
  let bytes = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      flush() {
        ensure(String(bytes) === length, "Incomplete hosting record.");
      },
    }),
  );
}
export async function getHostingFile(fetch: typeof globalThis.fetch, url: string, kind: Kind) {
  const [maxBytes, maxQuads] = limits[kind];
  const response = await fetch(url, {
    headers: { accept: "text/turtle" },
    cache: "no-store",
    redirect: "error",
  });
  responseAt(url, response);
  if (response.status !== 200)
    throw Object.assign(new HostingError("Can’t check access."), { status: response.status });
  const etag = validator(response.headers.get("etag"));
  const media = extractMediaType(response.headers.get("content-type"));
  ensure(media === "text/turtle");
  const dataset = await parseRdf(completeBody(response), media, {
    baseIRI: url,
    maxBytes,
    maxQuads,
    maxTermLength: maxBytes,
    maxTotalTermLength: maxBytes * 8,
  });
  return { dataset, etag };
}

/** Check the stored graph even when the response went missing. Never reissue the PUT. */
export async function putHostingFile(
  fetch: typeof globalThis.fetch,
  url: string,
  kind: Kind,
  graph: HostingGraph,
  expected: string | null,
  before?: () => Promise<void>,
) {
  const body = await entities.HostingAction.storeToTurtle(graph);
  const [maxBytes, maxQuads] = limits[kind];
  ensure(
    new TextEncoder().encode(body).byteLength <= maxBytes && graph.size <= maxQuads,
    kind === "request"
      ? "This request is too long. Shorten it and try again."
      : "This file is too large.",
  );
  const condition: Record<string, string> =
    expected === null ? { "if-none-match": "*" } : { "if-match": validator(expected) };
  await before?.();
  const response = await fetch(url, {
    method: "PUT",
    cache: "no-store",
    redirect: "error",
    headers: { "content-type": "text/turtle", ...condition },
    body,
  }).catch(() => undefined);
  if (response) responseAt(url, response);
  if (kind === "log" && response?.status === 412) throw new HostingConflict();
  const actual = await getHostingFile(fetch, url, kind);
  if (!graph.equals(actual.dataset)) {
    if (response?.status === 412 || actual.etag !== expected) throw new HostingConflict();
    throw new HostingError("Couldn’t confirm the change. Check again before retrying.");
  }
  return actual.etag;
}

/** Multiple local subjects share one file. The generated wrappers do all
 * reads and writes. No statement can be left over after checking the file. */
type Entity =
  | typeof entities.HostingAction
  | typeof entities.Event
  | typeof entities.Invitee
  | typeof entities.SharedAnswer;
type RecordOf<E extends Entity> = Parameters<E["build"]>[1];
function fields(entity: Entity) {
  const item = model.manifest.entities.find((e) => e.name === entity.name);
  ensure(item && item.kind !== "composite");
  return item.fields;
}

export function hostingDocument(url: string, factory: DataFactory, header: HostingActionData) {
  const graph = actionGraph(url, header);
  const names = new Set(["it"]);
  function add<E extends Entity>(fragment: string, entity: E, data: RecordOf<E>) {
    ensure(!names.has(fragment));
    names.add(fragment);
    const subject = `${url}#${fragment}`;
    const row = new entity.Wrapper(subject, graph, factory).mark();
    for (const { name, collection } of fields(entity)) {
      const value = Reflect.get(data, name);
      if (value === undefined) continue;
      if (collection === "set") {
        ensure(Array.isArray(value));
        for (const element of value) Reflect.get(row, name).add(element);
      } else Reflect.set(row, name, value);
    }
  }
  return { graph, add };
}

export function hostingReader(url: string, factory: DataFactory, dataset: DatasetCore) {
  const names = new Set<string>();
  for (const { graph, subject } of dataset) {
    ensure(
      graph.termType === "DefaultGraph" &&
        subject.termType === "NamedNode" &&
        subject.value.startsWith(`${url}#`),
    );
    names.add(subject.value.slice(url.length + 1));
  }
  function take<E extends Entity>(fragment: string, entity: E): RecordOf<E> {
    ensure(names.delete(fragment));
    const subject = factory.namedNode(`${url}#${fragment}`);
    const row = new entity.Wrapper(subject, dataset, factory);
    const data: Record<string, unknown> = {};
    for (const { name, collection } of fields(entity)) {
      const value = Reflect.get(row, name);
      if (collection === "set") {
        const items = [...value];
        if (items.length) data[name] = items;
      } else if (value !== undefined) data[name] = value;
    }
    // Compare the entire subject, including type, with a freshly generated
    // record. This catches malformed optionals, competing types and aliases.
    const canonical = entity.build(url, data as never);
    ensure(entity.parse(url, canonical) && canonical.size === dataset.match(subject).size);
    for (const { predicate, object } of canonical)
      ensure(dataset.match(subject, predicate, object).size === 1);
    return data as RecordOf<E>;
  }
  function ids(prefix: string) {
    return [...names].filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length));
  }
  return { take, ids, has: (key: string) => names.has(key), done: () => ensure(!names.size) };
}
