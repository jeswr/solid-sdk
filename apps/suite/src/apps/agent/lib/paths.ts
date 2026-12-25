// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { type DatasetCore, parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch, normalizePodBase } from "@jeswr/guarded-fetch";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { NS } from "@jeswr/suite-vocab";
import {
  DatasetWrapper,
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";

import type { PodSession } from "../../../lib/session/pod-session";
import { readRdfDocument } from "./rdf";

export const AGENT = "https://jeswr.org/ns/agent#";
export const SOLID = "http://www.w3.org/ns/solid/terms#";
export const PROV = "http://www.w3.org/ns/prov#";
export const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

/** Typed accessors for the daemon's small metadata documents. */
export class AgentNode extends TermWrapper {
  iris(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, NamedNodeAs.string, NamedNodeFrom.string);
  }
  iri(predicate: string) {
    return OptionalFrom.subjectPredicate(this, predicate, NamedNodeAs.string);
  }
  text(predicate: string) {
    return OptionalFrom.subjectPredicate(this, predicate, LiteralAs.string);
  }
  setIri(predicate: string, value: string) {
    OptionalAs.object(this, predicate, value, NamedNodeFrom.string);
  }
  setText(predicate: string, value: string | undefined) {
    OptionalAs.object(this, predicate, value, LiteralFrom.string);
  }
}
class TypeIndex extends DatasetWrapper {
  get registrations() {
    return this.instancesOf(`${SOLID}TypeRegistration`, AgentNode);
  }
}
export const metadataNode = (dataset: DatasetCore, id: string) =>
  new AgentNode(id, dataset, DataFactory);

export function guardSlug(slug: string): string {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(slug) || slug.includes("..") || slug === ".")
    throw new Error("Invalid resource identifier");
  return slug;
}
export function resourceSlug(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    const path = parsed.pathname.replace(/\/$/, "");
    return guardSlug(path.slice(path.lastIndexOf("/") + 1).replace(/\.(ttl|trig)$/, ""));
  } catch {
    return undefined;
  }
}
export function agentPaths(workspace: string) {
  const base = normalizePodBase(workspace);
  const at = (path: string) => assertWithinPodScope(base, new URL(path, base).href);
  const paths = {
    accounts: at("accounts/"),
    descriptors: at("descriptors/"),
    // The agent introduces itself at one fixed address, so finding its WebID costs one read.
    agentIntroduction: at("descriptors/agent.ttl"),
    inbox: at("inbox/"),
    conversations: at("conversations/"),
    /** What the owner calls each conversation. */
    conversationNames: at("conversations/names.ttl"),
    proposals: at("proposals/"),
    approvals: at("approvals/"),
    mandates: at("mandates/"),
    mandatesCurrent: at("mandates/current.ttl"),
    mandatesStatus: at("mandates/status.ttl"),
    control: at("control/"),
    // Archive controls live apart from control/, so authority reads never page through them.
    archive: at("archive/"),
    heartbeat: at("control/heartbeat.ttl"),
    /** What the agent is doing for the message it is answering. */
    progress: at("progress.ttl"),
    outbox: at("outbox/"),
    audit: at("audit/"),
    auditChain: at("audit/chain.ttl"),
    memory: at("memory/"),
    // Beside the memories, what the owner has not decided on yet.
    memoryPending: at("memory/pending/"),
  };
  return {
    ...paths,
    resolveSlug(kind: "conversations" | "proposals" | "approvals" | "accounts", slug: string) {
      return assertWithinPodScope(
        base,
        `${paths[kind]}${guardSlug(slug)}${kind === "conversations" ? "/" : ".ttl"}`,
      );
    },
  };
}

/**
 * Discovery reads private resources only inside the selected pod; a poisoned registration never
 * releases fetch. With `publicIo` (credential-free, e.g. the extension's page fetch) the public
 * WebID profile may live outside that storage; without it, the profile must be inside the scope,
 * so the authenticated fetch is never pointed at another origin.
 */
export async function discoverWorkspace(
  io: PodSession["fetch"],
  webId: string,
  selectedStorage?: string,
  publicIo?: PodSession["fetch"],
): Promise<string> {
  const profileUrl = new URL(webId);
  profileUrl.hash = "";
  const getFrom = (scope: string, reader: PodSession["fetch"]) => {
    const scoped = createPodScopedFetch(scope, { fetch: reader, maxRedirects: 0 });
    return async (url: string) => {
      const response = await scoped(assertWithinPodScope(scope, url), {
        headers: { accept: "text/turtle" },
      });
      if (!response.ok) throw new Error(`Workspace discovery failed (${response.status})`);
      const doc = await readRdfDocument(response);
      return parseRdf(doc.text, doc.contentType, { baseIRI: url });
    };
  };
  // A public read needs a storage chosen elsewhere (the extension grant), never one the profile names.
  if (publicIo && !selectedStorage) throw new Error("Choose a storage for your agent");
  const inScope = (scope: string) => {
    try {
      assertWithinPodScope(scope, profileUrl.href);
      return true;
    } catch {
      return false;
    }
  };
  // An in-storage profile keeps the credentialed read (owner-only triples, no CORS needs).
  const offStorage = Boolean(publicIo && selectedStorage && !inScope(selectedStorage));
  const profile = offStorage
    ? await getFrom(new URL("/", profileUrl).href, publicIo as PodSession["fetch"])(profileUrl.href)
    : await getFrom(selectedStorage ?? new URL("/", profileUrl).href, io)(profileUrl.href);
  const storages = [...new Agent(webId, profile, DataFactory).storageUrls];
  const storage = selectedStorage ?? (storages.length === 1 ? storages[0] : undefined);
  if (!storage) throw new Error("Choose a storage for your agent");
  const owner = metadataNode(profile, webId);
  if (!storages.includes(storage)) {
    // A sign-in may have learned the selected root from the server (CSS 8).
    // Only confirm that exact selection, never infer a root or override a claim.
    const stated = SetFrom.subjectPredicate(
      owner,
      `${NS.PIM}storage`,
      TermAs.term,
      TermFrom.itself,
    );
    if (webId !== `${storage}profile/card#me` || stated.size)
      throw new Error("Choose a storage for your agent");
    const head = await createPodScopedFetch(storage, { fetch: io, maxRedirects: 0 })(storage, {
      method: "HEAD",
      cache: "no-store",
    });
    if (
      !head.ok ||
      !parseLinkHeaders(head.headers.get("link"), storage, { onOverflow: "throw" }).some(
        ({ context, rel, target }) =>
          context === storage && rel.includes("type") && target === `${NS.PIM}Storage`,
      )
    )
      throw new Error("Choose a storage for your agent");
  }
  if (!offStorage) assertWithinPodScope(storage, profileUrl.href);
  const get = getFrom(storage, io);
  let index = owner.iri(`${SOLID}privateTypeIndex`);
  if (!index) {
    const preferences = owner.iri("http://www.w3.org/ns/pim/space#preferencesFile");
    if (preferences)
      index = metadataNode(await get(assertWithinPodScope(storage, preferences)), webId).iri(
        `${SOLID}privateTypeIndex`,
      );
  }
  if (index) {
    const indexUrl = assertWithinPodScope(storage, index);
    const entries = new TypeIndex(await get(indexUrl), DataFactory);
    for (const registration of entries.registrations) {
      if (!registration.iris(`${SOLID}forClass`).has(`${AGENT}AgentWorkspace`)) continue;
      const instance = registration.iri(`${SOLID}instance`);
      if (instance) return normalizePodBase(assertWithinPodScope(storage, instance));
    }
  }
  return assertWithinPodScope(storage, new URL("agent/", normalizePodBase(storage)).href);
}
