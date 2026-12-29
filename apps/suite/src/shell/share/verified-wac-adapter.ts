// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, refuseRedirects } from "@jeswr/guarded-fetch";
import type { AgentRef } from "@jeswr/pod-access/roles";
import { serializeTurtle } from "../../apps/docs/lib/model/rdf-io";
import { verifyPrivateIndexAccess } from "../../apps/docs/lib/model/type-index-access";
import { privateAcl } from "../../apps/drive/lib/client/access";
import type { SharingSession } from "../../apps/drive/lib/sharing/adapter";
import { ensurePrivateTasksAccess } from "../../apps/tasks/state/access";
import { wacView } from "../../lib/wac-view";
import { clearInside, type InsideOptions } from "./inside-access";
import { ShareError } from "./types";
import { WacSharingAdapter } from "./wac-adapter";

const ACP = "http://www.w3.org/ns/solid/acp#";
class VerifiedSharingError extends ShareError {
  constructor() {
    super("unsupported");
    this.message =
      "Sharing can't be changed safely for these access rules. Manage access in your pod.";
  }
}

/** Only a missing resource, never a missing or unreadable access document. */
export class MissingSharedResource extends VerifiedSharingError {}

/** Check every discovery and read, including readback after a conditional write. */
export function wacOnlyFetch(transport: typeof fetch): typeof fetch {
  const http = refuseRedirects(transport);
  const endpoints = new Map<string, string>();
  return async (input, init) => {
    const response = await http(input, init);
    if ((response.headers.get("link") ?? "").includes(ACP)) throw new VerifiedSharingError();
    if (response.ok && init?.method === "HEAD") {
      const links = [...(response.headers.get("link") ?? "").matchAll(/<([^>]+)>\s*([^,]*)/g)];
      const targets = links.filter((match) => {
        const rel = (match[2] as string).match(/;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s,]+))/i);
        return (rel?.[1] ?? rel?.[2] ?? "").split(/\s+/).includes("acl");
      });
      const resource = String(input);
      const target = targets[0]?.[1];
      if (targets.length !== 1 || !target) throw new VerifiedSharingError();
      const endpoint = new URL(target, resource).href;
      const previous = endpoints.get(resource);
      if (previous !== undefined && previous !== endpoint) throw new VerifiedSharingError();
      endpoints.set(resource, endpoint);
    }
    // This transport reads access-policy RDF, including inherited and freshly
    // discovered documents. ACL Link targets need not have an .acl suffix.
    if (response.ok && (init?.method ?? "GET") === "GET") {
      const dataset = await parseRdf(
        await response.clone().text(),
        response.headers.get("content-type"),
        { baseIRI: String(input) },
      );
      // Vocabulary evidence is checked before interpreting any WAC authorizations.
      for (const quad of dataset) {
        if (
          quad.predicate.value.startsWith(ACP) ||
          (quad.object.termType === "NamedNode" && quad.object.value.startsWith(ACP))
        )
          throw new VerifiedSharingError();
      }
    }
    return response;
  };
}

/** Verified own ACLs; container grants also cover inheriting members. */
export class VerifiedWacSharingAdapter extends WacSharingAdapter {
  private readonly http: typeof fetch;
  private readonly loaded = new Set<string>();
  constructor(
    private readonly session: SharingSession & {
      mode: string;
      /** The folder a commenter may add to, which has its own access document already. */
      commentsUrl?: string;
    },
  ) {
    const http = wacOnlyFetch(wacView(session.fetch, session.storageUrl));
    super({ ...session, fetch: http });
    this.http = http;
  }

  override async load(container: string, signal: AbortSignal) {
    // A failed safety check also revokes any previous snapshot's write permission.
    this.loaded.delete(container);
    assertWithinPodScope(this.session.storageUrl, container);
    const state = await super.load(container, signal);
    this.loaded.add(container);
    return state;
  }

  protected override async openAccess(container: string, signal: AbortSignal) {
    const existing = await this.prepareAccess(container, signal);
    if (!existing) return this.readAccess(container, signal);
    // For a standalone resource verify that discovery still points to the document we read.
    await this.discover(container, signal);
    return existing;
  }

  private async discover(container: string, signal: AbortSignal) {
    const head = await this.http(container, { method: "HEAD", signal });
    if (head.status === 404) throw new MissingSharedResource();
    // Bootstrap only the conventional own ACL, never an arbitrary auxiliary URL.
    const links = [...(head.headers.get("link") ?? "").matchAll(/<([^>]+)>\s*;\s*rel="acl"/g)];
    if (!head.ok || links.length !== 1 || links[0]?.[1] !== `${container}.acl`)
      throw new VerifiedSharingError();
    return head;
  }

  /** Returns an existing access document. After creation the caller must discover and read it. */
  protected async prepareAccess(container: string, signal: AbortSignal) {
    const head = await this.discover(container, signal);
    // Interpret the same response we checked, including its validator. Nothing carries
    // over to the next check, even between planning a change and saving it.
    const existing = await this.readAccess(container, signal, head);
    if (existing.response.status !== 404) return existing;
    // Creating an ACL must not silently revoke inherited collaborators. Only a
    // verified owner-only policy (or the isolated demo backend) can be narrowed here.
    if (!(await this.ownerOnly(container))) throw new VerifiedSharingError();
    signal.throwIfAborted();
    const response = await this.http(existing.source, {
      method: "PUT",
      signal,
      headers: { "content-type": "text/turtle", "if-none-match": "*" },
      body: await serializeTurtle(privateAcl(container, this.session.webId)),
    });
    if (!response.ok && response.status !== 412)
      throw new ShareError(response.status === 403 ? "forbidden" : "network");
    return undefined;
  }

  /**
   * Whether either check finds that only the owner is let in. Reading the rules up to the nearest
   * that apply settles nearly every case in a third of the requests, so that goes first.
   */
  private async ownerOnly(url: string): Promise<boolean> {
    const { mode, storageUrl, webId } = this.session;
    const nearest = () =>
      verifyPrivateIndexAccess(url, webId, storageUrl, this.http).then(
        () => true,
        () => false,
      );
    const whole = () => ensurePrivateTasksAccess({ ...this.session, fetch: this.http }, url, webId);
    for (const check of mode === "demo" ? [whole, nearest] : [nearest, whole])
      if (await check()) return true;
    return false;
  }

  clearInside(container: string, agent: AgentRef, opts?: InsideOptions) {
    return clearInside([container], agent, this.session, opts);
  }

  private assertLoaded(container: string) {
    if (!this.loaded.has(container)) throw new VerifiedSharingError();
  }

  override async setPerson(...args: Parameters<WacSharingAdapter["setPerson"]>) {
    this.assertLoaded(args[0]);
    await this.load(args[0], new AbortController().signal);
    return super.setPerson(...args);
  }

  override async setGeneral(...args: Parameters<WacSharingAdapter["setGeneral"]>) {
    this.assertLoaded(args[0]);
    await this.load(args[0], new AbortController().signal);
    return super.setGeneral(...args);
  }
}
