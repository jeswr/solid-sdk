// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { createNodeGuardedFetch, refuseRedirects } from "@jeswr/guarded-fetch/node";
import {
  buildConnectionRecord,
  classifyConnection,
  connectionRecordUrl,
  connectionsContainer,
  MAX_CONNECTION_BYTES,
  MCP,
  parseConnectionRecord,
  revokeConnectionRecord,
  touchLastUsed,
} from "@jeswr/mcp-connections";
import type {
  AccessPrincipal,
  AuthorizationServerOptions,
  PodSessionProvider,
} from "@jeswr/mcp-oauth";
import {
  discoverPrivateAccess,
  ensureOwnerOnlyContainer,
  removePrivateCopy,
  writeWithWac,
} from "@jeswr/pkg-memory";
import { createStoragePodPort } from "@jeswr/solid-mcp";
import { podRootFor, withCssCompatibility } from "./pod.js";

type GrantEvent = Parameters<NonNullable<AuthorizationServerOptions["grantCreated"]>>[0];
export function provenanceId(clientId: string, origin: string): string {
  try {
    return new URL(clientId).href;
  } catch {
    return `${origin}/clients/${encodeURIComponent(clientId)}`;
  }
}
const strong = (etag: string | null): etag is string =>
  etag !== null && /^"[^"\r\n]+"(?![\s\S])/.test(etag);

function discard(response: Response) {
  void response.body?.cancel().catch(() => {});
}

/** Abort the transport and stop waiting even if a broker ignores its signal. */
async function deadline<T>(ms: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Connection operation timed out"));
        }, ms);
      }),
      operation(controller.signal),
    ]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
function transport(fetcher: typeof fetch, signal: AbortSignal): typeof fetch {
  const noRedirects = refuseRedirects(fetcher);
  return async (input, init) => {
    signal.throwIfAborted();
    const request = new Request(input, init);
    const response = await noRedirects(
      new Request(request, {
        cache: "no-store",
        signal: AbortSignal.any([signal, request.signal]),
      }),
    );
    if (response.redirected || (response.url && response.url !== request.url)) {
      discard(response);
      throw new Error("Unexpected connection location");
    }
    return response;
  };
}
class InvalidRecordBytes extends Error {}
async function text(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader?.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (reader)
      while (true) {
        const chunk = await reader.read();
        signal.throwIfAborted();
        if (chunk.done) break;
        size += chunk.value.length;
        if (size > MAX_CONNECTION_BYTES) throw new InvalidRecordBytes("Invalid connection record");
        chunks.push(chunk.value);
      }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new InvalidRecordBytes("Invalid connection record");
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

/** Pod records can only deny a verified vault grant. Never accepts a caller-selected URL. */
export function createConnectionGate(options: {
  resource: string;
  origin: string;
  sessions: PodSessionProvider;
  upstreamFetch?: typeof fetch;
  now: () => number;
}) {
  const upstream =
    options.upstreamFetch ??
    createNodeGuardedFetch({ maxBytes: MAX_CONNECTION_BYTES, timeoutMs: 3000, maxRedirects: 0 });
  const date = () => new Date(options.now() * 1000);
  const owned = async (sessionId: string, signal: AbortSignal) =>
    transport(
      withCssCompatibility(transport(await options.sessions.fetchFor(sessionId), signal)),
      signal,
    );
  const expected = (principal: AccessPrincipal) => ({
    resource: options.resource,
    client: provenanceId(principal.clientId, options.origin),
  });
  // Consent and the two best-effort record updates run with the owner's
  // authenticated port. Only the anonymous transport may look above the pod.
  function recordPort(root: string, webId: string, fetcher: typeof fetch, signal: AbortSignal) {
    const pod = createStoragePodPort(
      { fetch: fetcher, podRoot: root, webId, readOnly: false },
      transport(upstream, signal),
    );
    const protection = {
      allowAclUrl: (url: string) =>
        url.startsWith(new URL("private/pkg/", root).href) ||
        url === new URL("private/.acl", root).href,
      acpAudience: pod.audience,
    };
    return { pod, protection };
  }
  async function updateRecord(
    root: string,
    principal: AccessPrincipal,
    fetcher: typeof fetch,
    signal: AbortSignal,
    url: string,
    prior: { etag: string; wacAllow?: string },
    body: string,
  ) {
    const { pod, protection } = recordPort(root, principal.webId, fetcher, signal);
    const access = await discoverPrivateAccess(pod, url, protection, {
      existing: true,
      wacAllow: prior.wacAllow,
    });
    const response = await fetcher(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": prior.etag },
      body,
    });
    discard(response);
    if (response.ok && access.model === "acp") await access.confirm();
    return response.status;
  }
  return {
    async record(event: GrantEvent, access: "ReadOnly" | "ReadWrite") {
      await deadline(3000, async (signal) => {
        const root = await podRootFor(event.grant.session.webId, transport(upstream, signal));
        const fetcher = await owned(event.grant.session.id, signal);
        // System writes are separate from the tools' read-only capability.
        const { pod, protection } = recordPort(root, event.grant.session.webId, fetcher, signal);
        const container = connectionsContainer(root);
        await ensureOwnerOnlyContainer(pod, container, protection);
        const url = await connectionRecordUrl(root, options.resource, event.grant.id);
        const body = buildConnectionRecord(url, {
          resource: options.resource,
          client: provenanceId(event.grant.clientId, options.origin),
          ...(event.client.client_name === undefined ? {} : { title: event.client.client_name }),
          redirectOrigin: `${new URL(event.redirectUri).origin}/`,
          scope: event.grant.scope,
          access: `${MCP}${access}`,
          personalDataMode: `${MCP}OwnerPolicy`,
          purposes: [
            "https://w3id.org/dpv#ServiceProvision",
            "https://w3id.org/dpv#Personalisation",
          ],
          created: new Date(event.issuedAt * 1000),
          expiresAt: new Date(event.grant.expiresAt * 1000),
        });
        const privacy = await discoverPrivateAccess(pod, url, protection);
        const create = () =>
          pod.write(url, new TextEncoder().encode(body), "text/turtle", {
            ifNoneMatch: "*",
          });
        const verify = async () => {
          const read = await fetcher(url, {
            cache: "no-store",
            headers: { accept: "text/turtle" },
          });
          if (read.status !== 200) {
            discard(read);
            throw new Error("Connection verification failed");
          }
          const actual = await parseConnectionRecord(
            await text(read, signal),
            read.headers.get("content-type") ?? "",
            url,
          );
          const expected = await parseConnectionRecord(body, "text/turtle", url);
          if (JSON.stringify(actual) !== JSON.stringify(expected))
            throw new Error("Connection verification failed");
          if (privacy.model === "acp")
            await privacy.confirm({ wacAllow: read.headers.get("wac-allow") ?? undefined });
        };
        // WAC inherits the protected container's default. ACP can add a grant
        // on this file, so prove its actual audience before issuing the code.
        if (privacy.model === "acp")
          await writeWithWac(create, verify, (ifMatch) => removePrivateCopy(pod, url, ifMatch));
        else {
          await create();
          await verify();
        }
        signal.throwIfAborted();
      });
    },
    async check(principal: AccessPrincipal, podRoot: string) {
      try {
        const result = await deadline(3000, async (signal) => {
          const url = await connectionRecordUrl(podRoot, options.resource, principal.grantId);
          const fetcher = await owned(principal.sessionId, signal);
          const response = await fetcher(url, {
            cache: "no-store",
            headers: { accept: "text/turtle" },
          });
          if (response.status !== 200) {
            discard(response);
            return {
              state: classifyConnection(response.status, undefined, expected(principal)),
            };
          }
          // Transport failure is unavailable; malformed bytes/RDF are authoritative denial.
          let body: string;
          try {
            body = await text(response, signal);
          } catch (error) {
            if (!(error instanceof InvalidRecordBytes) || signal.aborted) throw error;
            return { state: "revoked" as const };
          }
          const contentType = response.headers.get("content-type") ?? "";
          const record = await parseConnectionRecord(body, contentType, url).catch(() => undefined);
          const state = classifyConnection(200, record, expected(principal));
          const etag = response.headers.get("etag");
          const prior = strong(etag)
            ? { etag, wacAllow: response.headers.get("wac-allow") ?? undefined }
            : undefined;
          return { state, record, body, contentType, prior, url };
        });
        if (
          result.state === "live" &&
          result.record &&
          result.record.lastUsed?.toISOString().slice(0, 10) !==
            date().toISOString().slice(0, 10) &&
          result.prior
        ) {
          const prior = result.prior;
          try {
            await deadline(2000, async (signal) => {
              const fetcher = await owned(principal.sessionId, signal);
              const body = await touchLastUsed(result.body, result.contentType, result.url, date());
              await updateRecord(podRoot, principal, fetcher, signal, result.url, prior, body);
            });
          } catch {
            /* Last-used metadata is best effort, including concurrent 412s. */
          }
        }
        return result.state;
      } catch {
        return "unavailable" as const;
      }
    },
    /**
     * Mark the record of a connection that this server is about to end as ended, for the person's
     * own list. Best effort: the grant is retired whether or not the pod can be written.
     */
    async revoke(principal: AccessPrincipal, podRoot: string): Promise<void> {
      try {
        await deadline(3000, async (signal) => {
          const url = await connectionRecordUrl(podRoot, options.resource, principal.grantId);
          const fetcher = await owned(principal.sessionId, signal);
          // Another request may be noting the last use; then the newer version is marked instead.
          for (let attempt = 0; attempt < 2; attempt++) {
            const current = await fetcher(url, {
              cache: "no-store",
              headers: { accept: "text/turtle" },
            });
            const etag = current.headers.get("etag");
            if (current.status !== 200 || !strong(etag)) {
              discard(current);
              return;
            }
            const body = await text(current, signal);
            const contentType = current.headers.get("content-type") ?? "";
            const record = await parseConnectionRecord(body, contentType, url);
            if (classifyConnection(200, record, expected(principal)) !== "live") return;
            const status = await updateRecord(
              podRoot,
              principal,
              fetcher,
              signal,
              url,
              { etag, wacAllow: current.headers.get("wac-allow") ?? undefined },
              await revokeConnectionRecord(body, contentType, url, date()),
            );
            if (status !== 412) return;
          }
        });
      } catch {
        /* The caller retires the grant either way. */
      }
    },
  };
}
