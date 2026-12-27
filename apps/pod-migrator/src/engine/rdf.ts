// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import type { Store } from "n3";
import { ResourceReadError, readBody } from "./resource-body.js";
import type { PodHttp } from "./types.js";

export {
  ACL,
  ACP,
  FOAF,
  modeIri,
  modes,
  parent,
  RDF,
  readModes,
  safeIri,
  serialize,
} from "@jeswr/pod-access";
export async function parse(
  response: Response,
  url: string,
  http?: Pick<PodHttp, "get">,
  signal?: AbortSignal,
  securityRelevant = false,
): Promise<Store> {
  return (await readBody(response, url, { http, signal, semantic: true, securityRelevant }))
    .dataset as Store;
}
export class PodResponseError extends Error {
  constructor(
    readonly status: number,
    message = "Pod request failed",
  ) {
    super(`${message} (${status})`);
  }
}
export function requireRepresentation(response: Response): Response {
  if (response.status !== 200)
    throw new PodResponseError(response.status, "Expected a complete representation");
  return response;
}
export function links(response: Response, url: string, rel: string): string[] {
  return parseLinkHeaders(response.headers.get("link"), url)
    .filter((link) => link.context === url && link.rel.includes(rel))
    .map((link) => link.target);
}
export function aclLink(response: Response, url: string, root: string): string | undefined {
  const found = links(response, url, "acl");
  if (found.length > 1) throw new TypeError("Ambiguous ACL links");
  return found[0] === undefined ? undefined : assertWithinPodScope(root, found[0]);
}
/** The new pod has no room left: Community Solid Server says so with 413, others with 507. */
export class PodFullError extends Error {
  constructor(readonly status = 413) {
    super("The new pod is full");
  }
}
export function requireStored(response: Response): Response {
  if (response.status === 413 || response.status === 507) throw new PodFullError(response.status);
  return requireOk(response);
}
export function requireOk(response: Response, url?: string): Response {
  if (!response.ok) {
    const error = new PodResponseError(response.status);
    if (url) throw new ResourceReadError(url, error.message, error);
    throw error;
  }
  return response;
}
