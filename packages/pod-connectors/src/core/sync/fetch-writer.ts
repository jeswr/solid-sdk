// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2
// AUTHORED-BY Codex GPT-6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
import { LinkHeaderOverflowError, parseLinkHeaders } from "@jeswr/storage-capabilities";
import { NS } from "@jeswr/suite-vocab";
import { LiteralAs, NamedNodeAs, NamedNodeFrom, OptionalFrom, SetFrom } from "@rdfjs/wrapper";
import { Authorization, Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { freshRdf } from "../../pod/rdf-read.js";
import { ResourceWriteError, writeResource } from "../../pod/resource.js";
import { abortableFetch } from "../abort.js";
import { createFetchPodWriter, type FetchPodWriterOptions } from "../pod-writer.js";
import { createSteadyFetch, WaitBudget } from "../steady-fetch.js";
import { datasetBytes } from "./hash.js";
import type { SyncPodWriter } from "./types.js";

class OwnerAuthorization extends Authorization {
  get agents(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${NS.ACL}agent`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
class ListedResource extends Resource {
  get etag(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SOLID}etag`, LiteralAs.string);
  }
}

/** Fetch implementation of the sync host ports. Refuses absent/ambiguous WAC discovery. */
export function createFetchSyncPodWriter(options: FetchPodWriterOptions): SyncPodWriter {
  const budget = new WaitBudget();
  const base = createFetchPodWriter(options, budget);
  const root = new URL(".", base.resolve("_provenance.ttl")).href;
  const transport = createSteadyFetch(
    options.signal ? abortableFetch(options.fetch, options.signal) : options.fetch,
    options.signal,
    budget,
  );
  const scoped = createPodScopedFetch(root, { fetch: transport, allowRoot: false });
  return {
    ...base,
    async ensureOwnerOnly(slug) {
      const url = base.resolve(slug);
      const aclUrl = assertWithinPodScope(root, `${url}.acl`, { allowRoot: false });
      async function discover() {
        const head = await scoped(url, { method: "HEAD", redirect: "error", cache: "no-cache" });
        if (!head.ok && head.status !== 404) throw new Error("Cannot discover sync ACL.");
        const message = "Sync requires an advertised owner-controlled WAC ACL.";
        let links: ReturnType<typeof parseLinkHeaders>;
        try {
          links = parseLinkHeaders(head.headers.get("link"), url, {
            onOverflow: "throw",
            onMalformed: "throw",
          });
        } catch (error) {
          throw new Error(
            error instanceof LinkHeaderOverflowError ? "Sync ACL discovery cap exceeded." : message,
          );
        }
        const acl = links.filter(({ rel }) => rel.includes("acl"));
        if (
          acl.length !== 1 ||
          acl[0]?.context !== url ||
          acl[0].target !== aclUrl ||
          links.some(({ rel }) => rel.includes("http://www.w3.org/ns/solid/acp#accesscontrol"))
        )
          throw new Error(message);
      }
      const parsed = new URL(aclUrl);
      if (parsed.search || parsed.hash) throw new Error("Invalid sync ACL target.");
      await discover();
      const dataset = new Store();
      const rule = new OwnerAuthorization(
        DataFactory.namedNode(`${aclUrl}#owner`),
        dataset,
        DataFactory,
      );
      rule.type.add(`${NS.ACL}Authorization`);
      rule.accessTo = url;
      rule.agents.add(options.webId);
      rule.canRead = true;
      rule.canWrite = true;
      rule.canReadWriteAcl = true;
      try {
        const send = createPodScopedFetch(root, {
          fetch: transport.rechecking(discover),
          allowRoot: false,
        });
        await writeResource(aclUrl, dataset, { fetchImpl: send, createOnly: true });
      } catch (error) {
        // A create-only PUT returns 412 when the resource already has its own ACL.
        if (!(error instanceof ResourceWriteError && error.status === 412)) throw error;
      }
    },
    async *list(container) {
      const url = base.resolve(container);
      if (!url.endsWith("/")) throw new Error("Sync listing requires a container.");
      let dataset: Store;
      try {
        const fetched = await freshRdf(url, scoped);
        dataset = fetched.dataset;
        datasetBytes(dataset);
        const link = fetched.headers.get("link") ?? "";
        // This port promises a complete direct-child scan. Pagination requires a
        // separate bounded implementation; never silently accept just one page.
        if (
          fetched.response.status !== 200 ||
          fetched.headers.has("content-range") ||
          link.length > 8192 ||
          [...link.matchAll(/;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s,]*))/gi)].some((match) =>
            (match[1] ?? match[2] ?? "")
              .toLowerCase()
              .split(/\s+/)
              .some((rel) => ["first", "last", "prev", "next"].includes(rel)),
          ) ||
          new Resource(url, dataset, DataFactory).type.has(`${NS.LDP}Page`)
        )
          throw new Error("Sync requires a complete container listing.");
      } catch (error) {
        if (error instanceof RdfFetchError && error.status === 404) return;
        throw error;
      }
      for (const member of new Container(url, dataset, DataFactory).contains) {
        const resource = new ListedResource(member.id, dataset, DataFactory);
        // Sub-containers end in "/" and are skipped by the scanner; typed non-RDF members are
        // flagged so they are skipped without a body read.
        yield {
          url: resource.id,
          etag: resource.etag,
          ...(resource.type.has(`${NS.LDP}NonRDFSource`) ? { nonRdf: true } : {}),
        };
      }
    },
  };
}
