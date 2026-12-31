// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { isContainerUrl } from "@jeswr/guarded-fetch";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { acpAudience } from "./acp-audience.js";
import {
  normalizePodRoot,
  podScopedUrlOrUndefined,
  requirePodScopedUrl,
  requirePodScopedWriteUrl,
  type SolidMcpConfig,
  scopedFetch,
  writesEnabled,
} from "./auth.js";
import { fetchBoundedRdf } from "./bounded-rdf.js";
import { listedContainer } from "./container-listing.js";
import type { PodChild } from "./pod.js";
import { hasPodFetchLimits, podOperationFetch } from "./pod-operation.js";
import { handlesProfileRedirects } from "./profile-redirects.js";
import { auxiliaryLinks } from "./wac-link.js";

/** Conditional mutation headers supported by a pod. */
export interface PodConditions {
  /** Require the current resource's ETag. */
  ifMatch?: string;
  /** Create only when the resource does not already exist. */
  ifNoneMatch?: "*";
}

/** Optional representation preference for a resource read. */
export interface PodReadOptions {
  /** Accepted media types; omitted for the backend's default representation. */
  accept?: string;
  /**
   * `"error"` refuses any redirect without requesting its target. Ports that resolve
   * aliases themselves must still report the resolved `url`, so callers can refuse it.
   * Revalidate cached responses for these exact reads, including errors.
   */
  redirect?: "follow" | "error";
}

/** Server metadata for an exact resource, including a not-yet-created resource. */
export interface PodHeadResult {
  /**
   * Set when discovery cannot determine one governing association. Trust checks
   * must deny. The fetch port marks conflicting WAC and ACP links and throws
   * on malformed links.
   */
  aclError?: boolean;
  /** Raw effective WAC-Allow evidence, including public permissions. */
  wacAllow?: string;
  /** Unique unanchored rel="acl" URL. ACP servers can use it for .acr or ?ext=acr. */
  acl?: string;
  /** Absolute targets of unanchored ACP access-control Links. */
  acr?: string[];
  /** Absolute targets of every unanchored server `rel="describedby"` Link. */
  describedby?: string[];
  /** Complete absolute ACL, ACP access-control, describedby and linkset links; absent means unknown. */
  auxiliaryResources?: readonly string[];
  /** Whether the exact target exists (false on HTTP 404). */
  exists?: boolean;
}

/** Raw resource bytes, media type and optional ETag. */
export interface PodReadResult {
  /** Raw effective WAC-Allow evidence, including public permissions. */
  wacAllow?: string;
  /** Unmodified response bytes. */
  body: Uint8Array;
  /** Bare media type; an empty string means the server omitted it. */
  contentType: string;
  /** Resource version, when supplied by the server. */
  etag?: string;
  /** Final representation URL after validated redirects, when available. */
  url?: string;
  /** Container identified by the backend, including LDP type links on redirect hops. */
  isContainer?: boolean;
}

/** Minimal portable container entry; fetch-backed listings retain legacy metadata. */
export type PodEntry = Pick<PodChild, "url" | "isContainer"> &
  Partial<Omit<PodChild, "url" | "isContainer">>;

/** Protocol-neutral data seam implemented by the fetch and storage-client adapters. */
export interface PodPort {
  /** Absolute container URL delimiting this capability. */
  readonly root: string;
  /** Owner identity used for best-effort Type Index discovery; empty when unknown. */
  readonly webId: string;
  /** Read raw bytes. The configured WebID may be read for discovery, even when off-pod. */
  read(url: string, options?: PodReadOptions): Promise<PodReadResult>;
  /**
   * Who can reach `url`, or an item made there, where access is managed by ACP.
   * A missing member may have no links. Verify its parent's model and inherited
   * rules and any preset rules. Recheck the actual item after creation.
   */
  audience?(url: string, owner: string): Promise<"private" | "shared" | "unverifiable">;
  /** Inspect without redirects; retain auxiliary Links on 404, throw on invalid metadata/errors. */
  head?(url: string): Promise<PodHeadResult>;
  /** List a container's immediate children. */
  list(container: string): Promise<PodEntry[]>;
  /** Write bytes with optional preconditions; reject redirects and disabled writes. */
  write(
    url: string,
    body: Uint8Array,
    contentType: string,
    cond: PodConditions,
  ): Promise<{ etag?: string }>;
  /** Delete with optional preconditions; reject redirects and disabled writes. */
  delete(url: string, cond?: PodConditions): Promise<void>;
}

/** Existing fetch configuration or an injected portable pod. */
export type PodSource = SolidMcpConfig | PodPort;

/** Resolve legacy configuration without requiring storage-client or pod-auth packages. */
export function asPodPort(source: PodSource): PodPort {
  return "root" in source ? source : createFetchPodPort(source);
}

// Retain only configuration limits, never a way around the injected capability.
const searchLimits = new WeakMap<PodPort, SolidMcpConfig["searchLimits"]>();
const nativeReads = new WeakSet<PodPort["read"]>();

/** @internal Retain operator caps without exposing a transport or widening a capability. */
export function configurePodSearchLimits(
  pod: PodPort,
  limits: SolidMcpConfig["searchLimits"],
): void {
  searchLimits.set(pod, limits && { ...limits });
}

/** Internal: only native reads are known not to authorize against complete bodies. */
export function isFetchPodRead(read: PodPort["read"]): boolean {
  return nativeReads.has(read);
}

/** @internal Register a built-in read that does not authorize against body content. */
export function registerNativePodRead(read: PodPort["read"]): void {
  nativeReads.add(read);
}

/** Type relations may share a Link header with quoted commas and other relations. */
function hasContainerTypeLink(header: string): boolean {
  for (const link of header.matchAll(/<([^<>]*)>((?:[^"<,]|"(?:[^"\\]|\\.)*")*)/g)) {
    if (!/^http:\/\/www\.w3\.org\/ns\/ldp#(?:Basic|Direct|Indirect)?Container$/.test(link[1] ?? ""))
      continue;
    // Consume whole parameters so a quoted value cannot impersonate a rel parameter.
    const params = /\s*;\s*([^\s=;,"]+)\s*(?:=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;,"]*)))?/y;
    const source = link[2] ?? "";
    let parsed = 0;
    for (let param = params.exec(source); param; param = params.exec(source)) {
      parsed = params.lastIndex;
      if (param[1]?.toLowerCase() !== "rel") continue;
      const rels = (param[2] ?? param[3] ?? "").replace(/\\(.)/g, "$1").toLowerCase();
      if (rels.split(/\s+/).includes("type")) return true;
    }
    // Unparseable parameters on a container type link fail closed as a container.
    if (source.slice(parsed).trim() !== "") return true;
  }
  return false;
}

/** Internal: configured search defaults for a legacy source or fetch adapter. */
export function podSearchLimits(source: PodSource): SolidMcpConfig["searchLimits"] {
  return "root" in source ? searchLimits.get(source) : source.searchLimits;
}

/** Fetch-backed PodPort, preserving the existing pod scope and configured-identity exception. */
export function createFetchPodPort(input: SolidMcpConfig): PodPort {
  return createFetchPodPortWithHead(input);
}

/** @internal The built-in fetch adapter always supplies HEAD discovery. */
export function createFetchPodPortWithHead(
  input: SolidMcpConfig,
): PodPort & Required<Pick<PodPort, "head" | "audience">> {
  const config = { ...input, podRoot: normalizePodRoot(input.podRoot) };
  async function inspectHead(url: string) {
    const target = requirePodScopedUrl(config, url);
    const response = await podOperationFetch(config.fetch)(target, {
      method: "HEAD",
      redirect: "manual",
      cache: "no-cache",
    });
    void response.body?.cancel().catch(() => {});
    if (response.redirected || (response.url && response.url !== target))
      throw new Error("WAC ACL discovery failed");
    if (response.status !== 200 && response.status !== 404)
      throw Object.assign(new Error("WAC ACL discovery failed"), { status: response.status });
    const header = response.headers.get("link") ?? "";
    const evidence = response.headers.has("wac-allow")
      ? { wacAllow: response.headers.get("wac-allow") as string }
      : {};
    // Preserve strict governing-association discovery as well as the complete link set.
    // Never turn malformed, ambiguous or unsupported metadata into an empty success.
    const metadata = {
      ...evidence,
      ...auxiliaryLinks(header, target),
      exists: response.status !== 404,
    };
    return { target, response, metadata };
  }
  const head = async (url: string) => (await inspectHead(url)).metadata;
  const pod: ReturnType<typeof createFetchPodPortWithHead> = {
    root: config.podRoot,
    webId: config.webId ?? "",
    head,
    audience(url, owner) {
      const inside = podOperationFetch(config.fetch);
      const publicFetch = config.publicFetch && podOperationFetch(config.publicFetch);
      // The nearest existing target's HEAD is also needed by pod-access for
      // model detection and the preset check. Share that exact revalidated
      // response for this observation only, never across a write or a retry.
      let observed: Awaited<ReturnType<typeof inspectHead>> | undefined;
      const observe = async (at: string) => {
        observed = await inspectHead(at);
        return observed.metadata;
      };
      return acpAudience(
        {
          root: pod.root,
          head: pod.head === head ? observe : pod.head,
          fetch(input, init) {
            const request = new Request(input, init);
            if (request.method === "HEAD" && request.url === observed?.target) {
              request.signal.throwIfAborted();
              return Promise.resolve(observed.response);
            }
            return inside(input, init);
          },
          publicFetch,
        },
        requirePodScopedUrl(config, url),
        owner,
      );
    },
    async read(url, options: PodReadOptions = {}) {
      // Only the operator-configured identity retains the legacy off-pod exception.
      // Tool/resource callers scope-check first, so clients cannot use it as an escape.
      const profile = url === config.webId;
      const target = profile ? url : requirePodScopedUrl(config, url);
      let finalUrl = target;
      let isContainer = false;
      const boundedFetch = podOperationFetch(config.fetch);
      const transport: typeof globalThis.fetch = async (input, init) => {
        const requestedUrl = input instanceof Request ? input.url : input.toString();
        const response = await boundedFetch(input, init);
        finalUrl = response.url || requestedUrl;
        // Retain container evidence across the whole guarded redirect chain,
        // even when a transport omits Response.url (e.g. a portable test seam).
        isContainer ||=
          isContainerUrl(requestedUrl) ||
          isContainerUrl(finalUrl) ||
          hasContainerTypeLink(response.headers.get("link") ?? "");
        return response;
      };
      const offPodProfile = profile && podScopedUrlOrUndefined(config, url) === undefined;
      const fetcher = offPodProfile ? transport : scopedFetch({ ...config, fetch: transport });
      const response = await fetcher(target, {
        method: "GET",
        // Follow through the scoped loop, or the CLI's validated anonymous profile loop.
        // A caller that refuses redirects gets the first 3xx back and no second request.
        redirect:
          options.redirect === "error" || (offPodProfile && !handlesProfileRedirects(config.fetch))
            ? "manual"
            : "follow",
        ...(options.redirect === "error" && { cache: "no-cache" }),
        // Generic reads preserve the server's default representation.
        headers: options.accept === undefined ? undefined : { accept: options.accept },
      });
      // A fetch implementation may already have followed a redirect. In
      // particular, never present its 404 as proof that the target is gone.
      if (
        options.redirect === "error" &&
        (response.redirected || finalUrl.split("#", 1)[0] !== target.split("#", 1)[0])
      ) {
        void response.body?.cancel().catch(() => {});
        throw new Error("Resource redirect refused");
      }
      if (response.status !== 200) void response.body?.cancel().catch(() => {});
      if (
        options.redirect === "error" &&
        (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400))
      )
        throw new Error(`redirect refused reading ${target} (HTTP ${response.status})`);
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `unauthenticated/forbidden (${response.status}) reading ${target} (HTTP ${response.status}) — supply an authenticated fetch (the Solid-MCP server holds no credentials of its own).`,
        );
      }
      if (response.status !== 200) {
        throw Object.assign(
          new Error(`failed to read ${target}: HTTP ${response.status} ${response.statusText}`),
          { status: response.status },
        );
      }
      return {
        ...(response.headers.has("wac-allow")
          ? { wacAllow: response.headers.get("wac-allow") as string }
          : {}),
        body: new Uint8Array(await response.arrayBuffer()),
        contentType: ((response.headers.get("content-type") ?? "").split(";").shift() ?? "")
          .trim()
          .toLowerCase(),
        etag: response.headers.get("etag") ?? undefined,
        ...(response.url || finalUrl !== target ? { url: finalUrl } : {}),
        ...(isContainer ? { isContainer: true } : {}),
      };
    },
    async list(url): Promise<PodChild[]> {
      const target = requirePodScopedUrl(config, url);
      const read = hasPodFetchLimits() ? fetchBoundedRdf : fetchRdf;
      const { dataset, url: listed } = await read(target, {
        fetch: scopedFetch({ ...config, fetch: podOperationFetch(config.fetch) }),
      });
      const container = new Container(
        listedContainer(dataset, listed) ?? listed,
        dataset,
        DataFactory,
      );
      const children: PodChild[] = [];
      for (const r of container.contains) {
        // child.id may be relative to the container; resolve against the container URL,
        // then re-validate it is within the pod (the listing is untrusted — drop any
        // entry that escapes the pod scope rather than trusting it).
        let resolvedChild: string;
        try {
          resolvedChild = new URL(r.id, target).toString();
        } catch {
          continue; // unparseable child id — skip.
        }
        const childUrl = podScopedUrlOrUndefined(config, resolvedChild);
        if (childUrl === undefined) {
          continue; // out-of-pod child entry in the listing — drop it (SSRF guard).
        }
        const child: PodChild = {
          url: childUrl,
          name: r.name,
          isContainer: r.isContainer,
          type: [...r.type],
        };
        if (r.mimeType !== undefined) child.mimeType = r.mimeType;
        if (r.size !== undefined) child.size = r.size;
        if (r.modified !== undefined) child.modified = r.modified.toISOString();
        children.push(child);
      }
      return children;
    },
    async write(url, body, contentType, cond) {
      const response = await mutate("PUT", url, cond, body, contentType);
      return { etag: response.headers.get("etag") ?? undefined };
    },
    async delete(url, cond = {}) {
      await mutate("DELETE", url, cond);
    },
  };

  configurePodSearchLimits(pod, config.searchLimits);
  nativeReads.add(pod.read);
  return pod;

  async function mutate(
    method: "PUT" | "DELETE",
    url: string,
    cond: PodConditions,
    body?: Uint8Array,
    contentType?: string,
  ): Promise<Response> {
    if (!writesEnabled(config)) {
      throw new Error("write disabled: server is read-only (set readOnly:false to enable writes).");
    }
    const target = requirePodScopedWriteUrl(config, url);
    const headers = new Headers();
    if (contentType !== undefined) headers.set("content-type", contentType);
    if (cond.ifMatch !== undefined) headers.set("if-match", cond.ifMatch);
    if (cond.ifNoneMatch !== undefined) headers.set("if-none-match", cond.ifNoneMatch);
    const response = await podOperationFetch(config.fetch)(target, {
      method,
      headers,
      ...(body === undefined ? {} : { body: Buffer.from(body) }),
      redirect: "manual",
    });
    void response.body?.cancel().catch(() => {});
    if (response.redirected || (response.url && response.url !== target))
      throw new Error("Refusing a mutation response from a different resource");
    if (response.status >= 300 && response.status < 400) {
      throw Object.assign(
        new Error(
          `refusing to follow a redirect (${response.status}) on a write to ${target} (SSRF guard).`,
        ),
        { status: response.status },
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw Object.assign(
        new Error(
          `unauthenticated/forbidden (${response.status}) writing ${target} — supply an authenticated fetch with write access.`,
        ),
        { status: response.status },
      );
    }
    if (!response.ok) {
      throw Object.assign(
        new Error(`failed to write ${target}: HTTP ${response.status} ${response.statusText}`),
        { status: response.status },
      );
    }
    // Queued, partial and multi-status responses leave the write uncertain.
    // Do not pass them to cleanup as an acknowledgement or a definite refusal.
    if (![200, 201, 204, 205].includes(response.status))
      throw new Error(`Pod did not confirm ${method} (${response.status})`);
    return response;
  }
}
