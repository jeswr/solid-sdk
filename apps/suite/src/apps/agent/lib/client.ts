// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6

import { fromRdf, type PodRecord, type RecordType, recordFromTurtle } from "@jeswr/agent-model";
import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
import { parseContainerMembers } from "@jeswr/ldp-container";
import { STATUS_LIST_ACCEPT } from "@jeswr/solid-vc";
import { Store } from "n3";
import { containerExists } from "../../../lib/existing-container";
import type { PodSession } from "../../../lib/session/pod-session";
import { agentPaths } from "./paths";
import { readRdfDocument, readStoredBytes, STATUS_LIST_TYPES } from "./rdf";
import type { Verification } from "./verify";

export interface Loaded<T> {
  url: string;
  record: T;
  etag: string | null;
  verified: Verification;
}
export interface Unreadable {
  url: string;
  error: unknown;
}
export type Row<T> = Loaded<T> | Unreadable;
export const isLoaded = <T>(row: Row<T>): row is Loaded<T> => "record" in row;
export class ConflictError extends Error {
  constructor() {
    super("This record changed. Reload and try again.");
    this.name = "ConflictError";
  }
}
export class AgentReadError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Couldn't read the agent record (${status})`);
    this.status = status;
  }
}
export class AgentWriteError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Couldn't save the record (${status})`);
    this.status = status;
  }
}
export function createAgentClient(options: {
  fetch: PodSession["fetch"];
  storage: string;
  workspace: string;
}) {
  const workspace = assertWithinPodScope(options.storage, options.workspace);
  const scoped = createPodScopedFetch(options.storage, { fetch: options.fetch, maxRedirects: 0 });
  const check = (url: string) =>
    assertWithinPodScope(workspace, assertWithinPodScope(options.storage, url));
  const document = async (
    url: string,
    accept = "text/turtle, application/trig",
    allowed?: readonly string[],
  ) => {
    const response = await scoped(check(url), { headers: { accept }, cache: "no-store" });
    if (!response.ok) throw new AgentReadError(response.status);
    return readRdfDocument(response, allowed);
  };
  const graph = async (url: string) => {
    const doc = await document(url);
    return { ...doc, dataset: await parseRdf(doc.text, doc.contentType, { baseIRI: url }) };
  };
  const write = async (
    url: string,
    body: string | Blob,
    contentType: string,
    condition: Record<string, string>,
    signal?: AbortSignal,
  ) => {
    const response = await scoped(check(url), {
      method: "PUT",
      headers: { "content-type": contentType, ...condition },
      body,
      ...(signal && { signal }),
    });
    if (response.status === 412 || (url.endsWith("/") && containerExists(response)))
      throw new ConflictError();
    if (!response.ok) throw new AgentWriteError(response.status);
    return response.headers.get("etag");
  };
  return {
    workspace,
    paths: agentPaths(workspace),
    graph,
    /** The stored bytes, untouched, for a signature that covers them. */
    async stored(url: string, contentType: string) {
      const response = await scoped(check(url), {
        headers: { accept: contentType },
        cache: "no-store",
      });
      if (!response.ok) throw new AgentReadError(response.status);
      return readStoredBytes(response, contentType);
    },
    /** A status list as stored (TriG, Turtle or JSON-LD), negotiated as the status resolver does. */
    statusDocument: (url: string) => document(url, STATUS_LIST_ACCEPT, STATUS_LIST_TYPES),
    async list(container: string) {
      try {
        const doc = await graph(container);
        return parseContainerMembers(doc.dataset, container, { scope: container });
      } catch (error) {
        if (error instanceof AgentReadError && (error.status === 404 || error.status === 410))
          return [];
        throw error;
      }
    },
    async read<T extends RecordType>(
      url: string,
      type: T,
    ): Promise<Loaded<Extract<PodRecord, { type: T }>>> {
      const doc = await document(url);
      const trig = doc.contentType === "application/trig";
      const record = trig
        ? fromRdf(
            new Store(
              [...(await parseRdf(doc.text, "application/trig", { baseIRI: url }))].filter(
                (q) => q.graph.termType === "DefaultGraph",
              ),
            ),
            url,
          )
        : await recordFromTurtle(doc.text, url);
      if (record.type !== type) throw new Error("Unexpected agent record type");
      return {
        record: record as Extract<PodRecord, { type: T }>,
        etag: doc.etag,
        url,
        verified: "unchecked",
      };
    },
    /** What is stored there, if it is no longer than `limit`. */
    async bytes(url: string, limit: number): Promise<Uint8Array<ArrayBuffer>> {
      const response = await scoped(check(url), { headers: { accept: "*/*" } });
      if (!response.ok) throw new AgentReadError(response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > limit) throw new Error("This file is too large");
      return bytes;
    },
    create: (url: string, body: string | Blob, contentType = "text/turtle", signal?: AbortSignal) =>
      write(url, body, contentType, { "if-none-match": "*" }, signal),
    createContainer: (url: string) =>
      write(url, "", "text/turtle", {
        "if-none-match": "*",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      }),
    replace: (url: string, body: string, etag: string, contentType = "text/turtle") => {
      if (!etag.trim()) throw new Error("A validator is required to replace a record");
      return write(url, body, contentType, { "if-match": etag });
    },
    /** Delete what is only ever written once, or a container that has nothing left in it. */
    async discard(url: string) {
      const response = await scoped(check(url), { method: "DELETE" });
      if (!response.ok && response.status !== 404 && response.status !== 410)
        throw new Error(`Couldn't delete the record (${response.status})`);
    },
    /** Delete exactly the version that was read. One that is already gone counts as deleted. */
    async remove(url: string, etag: string | null) {
      if (!etag?.trim()) throw new Error("A validator is required to delete a record");
      const response = await scoped(check(url), {
        method: "DELETE",
        headers: { "if-match": etag },
      });
      if (response.status === 412) throw new ConflictError();
      if (!response.ok && response.status !== 404 && response.status !== 410)
        throw new Error(`Couldn't delete the record (${response.status})`);
    },
  };
}
export type AgentClient = ReturnType<typeof createAgentClient>;
