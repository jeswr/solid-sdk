// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { Group } from "@solid/object";
import { DataFactory, Store } from "n3";
import { assertNotWider, ownerPolicy, policiesEqual, scopePolicy } from "./policy.js";
import {
  ACL,
  ACP,
  aclLink,
  links,
  parse,
  RDF,
  requireOk,
  requireStored,
  serialize,
} from "./rdf.js";
import { lockPrefix } from "./record.js";
import { download, ResourceReadError } from "./resource-body.js";
import { isTemporary, PauseError, pauseFor } from "./retry.js";
import { type AcpDialect, readAcp, writeAcp } from "./systems/acp.js";
import { readWac, writeWac } from "./systems/wac.js";
import { assertSpecificAccess } from "./target-access.js";
import type { AccessDocument, AccessSystem, EffectivePolicy, PodSide } from "./types.js";

/** Read all requested subjects in one public document. An absent entry means
 * we have no evidence about membership, including when the list is private. */
export async function readPublicGroups(
  http: NonNullable<PodSide["publicHttp"]>,
  url: string,
  groups: string[],
  signal?: AbortSignal,
): Promise<{ members: Map<string, string[]>; problem?: string }> {
  try {
    const graph = await download(async () => {
      const response = await http.get(url, { accept: "text/turtle", signal });
      if (response.status !== 500 && isTemporary(response.status))
        throw new PauseError("busy", "The group list is unavailable.");
      return parse(requireOk(response), url, http, signal, true);
    }, signal);
    return {
      members: new Map(
        groups.map((group) => [group, [...new Group(group, graph, DataFactory).hasMember]]),
      ),
    };
  } catch (error) {
    signal?.throwIfAborted();
    const pause = pauseFor(error);
    // This request is anonymous. A 401 cannot tell us anything about either session.
    if (pause && pause.reason !== "signin") throw pause;
    return { members: new Map(), problem: String(error) };
  }
}

async function accessRequest<T>(
  resource: string,
  document: string,
  request: () => Promise<T>,
): Promise<T> {
  try {
    return await request();
  } catch (cause) {
    throw new ResourceReadError(
      resource,
      `Cannot read access document ${document}: ${cause instanceof Error ? cause.message : String(cause)}`,
      cause,
    );
  }
}
export async function detectAccessSystem(
  side: PodSide,
  signal?: AbortSignal,
): Promise<AccessSystem> {
  const head = requireOk(
    await accessRequest(side.root, side.root, () => side.http.head(side.root, { signal })),
    side.root,
  );
  const url = aclLink(head, side.root, side.root);
  if (!url) return "unknown";
  const response = await accessRequest(side.root, url, () =>
    side.http.get(url, { accept: "text/turtle", signal }),
  );
  const advertised =
    links(head, side.root, "type").includes(`${ACP}AccessControlResource`) ||
    links(response, url, "type").includes(`${ACP}AccessControlResource`);
  if (response.status === 401) requireOk(response);
  if (!response.ok) return advertised ? "acp" : "unknown";
  const dataset = await accessRequest(side.root, url, () =>
    parse(response, url, side.http, signal, true),
  );
  const acp = [...dataset].some(
    (q) =>
      q.predicate.value.startsWith(ACP) ||
      (q.object.termType === "NamedNode" && q.object.value.startsWith(ACP)),
  );
  const wac =
    dataset.match(
      null,
      DataFactory.namedNode(`${RDF}type`),
      DataFactory.namedNode(`${ACL}Authorization`),
    ).size > 0;
  return (acp || advertised) && wac
    ? "unknown"
    : acp || advertised
      ? "acp"
      : wac
        ? "wac"
        : "unknown";
}
export async function readAccess(
  side: PodSide,
  resource: string,
  system: AccessSystem,
  signal?: AbortSignal,
  advertised?: string,
  requireSpecific = false,
  discovered?: Map<string, string>,
): Promise<AccessDocument | undefined> {
  let url = advertised;
  if (!url) {
    const head = await accessRequest(resource, resource, () =>
      side.http.head(resource, { signal }),
    );
    // A failed source probe is never evidence of inherited access. Only the
    // target probe may see an address that is still waiting to be created.
    url = aclLink(head, resource, side.root);
    // A root has no ancestor. A forbidden root may advertise its recovery
    // document, which can itself be missing.
    if (
      !(head.status === 403 && resource === side.root && url) &&
      (!requireSpecific || head.status !== 404)
    )
      requireOk(head, resource);
  }
  if (!url) return undefined;
  discovered?.set(resource, url);
  const response = await accessRequest(resource, url, () =>
    side.http.get(url, { accept: "text/turtle", signal }),
  );
  if (response.status === 404) return undefined;
  requireOk(response);
  const dataset = await accessRequest(resource, url, () =>
    parse(response, url, side.http, signal, true),
  );
  if (system === "unknown") throw new TypeError("Cannot read unknown access system");
  const inactiveGrants: NonNullable<AccessDocument["inactiveGrants"]> = [];
  const document: AccessDocument = {
    policy:
      system === "wac"
        ? readWac(dataset, resource, url, side.implementation, requireSpecific)
        : readAcp(
            dataset,
            resource,
            url,
            side.implementation === "ess" || side.implementation === "css"
              ? side.implementation
              : undefined,
            requireSpecific,
            (node, reason, accessGrant) =>
              inactiveGrants.push({ node, reason, ...(accessGrant ? { accessGrant } : {}) }),
          ),
    url,
    // All later scope checks and merges consume Turtle, even if the server
    // returned JSON-LD despite our Accept preference.
    turtle: await serialize(dataset),
    etag: response.headers.get("etag"),
    inactiveGrants,
  };
  if (requireSpecific) await assertSpecificAccess(resource, url, undefined, document);
  return document;
}
/** Checks the shape of the lock, not who wrote this version. */
export async function isOwnerLock(
  side: PodSide,
  resource: string,
  document: AccessDocument,
  system: AccessSystem,
  dialect: AcpDialect,
  marker?: string,
): Promise<boolean> {
  const policy = ownerPolicy(side.ownerWebId, resource.endsWith("/"));
  const name = document.policy.grants[0]?.source.node.split("#")[0];
  const prefix = marker
    ? lockPrefix(document.url, marker)
    : name?.startsWith(lockPrefix(document.url, ""))
      ? name
      : document.url;
  const written =
    system === "wac"
      ? await writeWac(policy, resource, document.url, prefix)
      : await writeAcp(policy, resource, document.url, dialect, prefix);
  // Servers may add or leave out types, which change nothing here.
  const statements = async (turtle: string) =>
    new Store(
      [...(await parseRdf(turtle, "text/turtle", { baseIRI: document.url }))].filter(
        (quad) => quad.predicate.value !== `${RDF}type`,
      ),
    );
  return (await statements(written)).equals(await statements(document.turtle));
}
export async function writeAccess(
  side: PodSide,
  resource: string,
  url: string,
  policy: EffectivePolicy,
  system: AccessSystem,
  dialect: AcpDialect,
  conditional: {
    ifMatch?: string;
    ifNoneMatch?: "*";
    beforeWrite?: (() => Promise<boolean>) | undefined;
    beforeRetry?: () => Promise<void>;
  } = {},
  mergeDocument?: AccessDocument,
  marker?: string,
): Promise<Response | undefined> {
  assertNotWider(scopePolicy(policy, "resource"), ownerPolicy(side.ownerWebId));
  if (resource.endsWith("/"))
    assertNotWider(scopePolicy(policy, "members"), ownerPolicy(side.ownerWebId));
  if (system === "unknown") throw new TypeError("Cannot lock an unknown access system");
  const prefix = lockPrefix(url, marker ?? crypto.randomUUID());
  let turtle =
    system === "wac"
      ? await writeWac(policy, resource, url, prefix)
      : await writeAcp(policy, resource, url, dialect, prefix);
  // These complete strings are locally emitted or serialized from a validated network graph.
  const dataset = await parseRdf(turtle, "text/turtle", { baseIRI: url });
  if (mergeDocument) {
    const original = await parseRdf(mergeDocument.turtle, "text/turtle", { baseIRI: url });
    for (const quad of original) dataset.add(quad);
    turtle = await serialize(dataset);
  }
  const emitted =
    system === "wac"
      ? readWac(dataset, resource, url, side.implementation, true)
      : readAcp(dataset, resource, url, dialect, true);
  for (const scope of ["resource", "members"] as const)
    if (!policiesEqual(scopePolicy(policy, scope), scopePolicy(emitted, scope)))
      throw new TypeError("Serialized access policy differs from the plan");
  // Serialization and validation may take time. Do the final grant check
  // after both, immediately before handing the write to the transport.
  const { beforeWrite, ...conditions } = conditional;
  if (beforeWrite && !(await beforeWrite())) return;
  return requireStored(
    await side.http.put(url, turtle, { contentType: "text/turtle", ...conditions }),
  );
}
