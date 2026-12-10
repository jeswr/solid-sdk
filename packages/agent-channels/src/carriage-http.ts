// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
// AUTHORED-BY Claude Opus 5.5 (sst-1ihp)
/**
 * Shared send half for carriages that POST one signed message to an operator-pinned HTTP
 * endpoint: A2A data parts and MCP tool calls. The wire binds the pinned endpoint and the
 * exact request body. A response is carriage only (TR-8): the host's inbound gate decides
 * whether anything in it is a reply.
 */
import {
  assertJsonBounds,
  canonicalJson,
  DEFAULT_LIMITS,
  digestBytes,
  parseBoundedJson,
  validateMessage,
} from "@jeswr/agent-model";
import type { CarriageProfile, ChannelBinding } from "./binding.js";
import { accountId, assertGrant } from "./direct/shared.js";
import { ChannelParseError, ProviderRejectedError } from "./errors.js";
import { createOriginScopedFetch, type OriginFetchOptions } from "./origins.js";
import { previewBytes, signedMessage, signedPayloadJson, withDestination } from "./preview.js";
import { sendAttempt } from "./provider/attempt.js";
import type {
  AccountRef,
  CarriageResponse,
  EnvelopeVerifier,
  PinnedPeer,
  ProposalContext,
  RenderableProposal,
  ReplyIntake,
  SendGrant,
  SentMessage,
  Wire,
} from "./types.js";

/** The reference legacy serialization of a compact JWS carrier. */
export const SIGNED_MEDIA_TYPE = "application/vnd.answerable.signed+json";
/** The reference envelope bound on one carried base64 copy (its maximum string length). */
export const MAX_COPY_BASE64 = DEFAULT_LIMITS.maxStringLength;
/** The reference envelope bound, used as the default response bound. */
export const DEFAULT_MAX_RESPONSE_BYTES = DEFAULT_LIMITS.maxEnvelopeBytes;
// The origin-scoped transport's own ceiling.
const MAX_RESPONSE_BYTES = 1024 * 1024;
const COMPACT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export interface CarriageSendOptions {
  /** The executor account whose send grant authorizes each dispatch. */
  readonly account: AccountRef;
  /** Pure local verifier of the gate release (the daemon's `gate.verifyOwn`). */
  readonly verify: EnvelopeVerifier;
  /** Trusted host hook that hands each complete response to the inbound gate. */
  readonly receiveReply: ReplyIntake;
  readonly now?: () => number;
  /** Response body bound in bytes; defaults to 64 KiB, at most 1 MiB. */
  readonly maxResponseBytes?: number;
  readonly transport?: OriginFetchOptions;
}
/** One fenced request to the pinned endpoint (the fence runs immediately before dispatch). */
export type Exchange = (body: string, headers: Record<string, string>) => Promise<CarriageResponse>;
export interface CarriageSpec {
  readonly name: string;
  readonly profile: CarriageProfile;
  /** Media type of the wire: canonical JSON of the pinned endpoint and request body. */
  readonly mediaType: string;
  /** Provider reference prefix. */
  readonly ref: string;
  /** The exact JSON-RPC request body for a compact JWS and its signed message ID. */
  request(compactJws: string, id: string): string;
  /** Recover the compact JWS and request ID; refuse anything `request` would not write. */
  compact(request: string): { compactJws: string; id: string };
  headers(grant: SendGrant): Record<string, string>;
  /**
   * Check the released grant against the pinned endpoint before any request, returning the
   * resource an audience-bound credential was issued for. Throwing refuses the send unsent.
   */
  authorize?(grant: SendGrant, endpoint: string): string;
  /** Read-only checks before the effectful request; never the dispatch itself. */
  preflight?(exchange: Exchange, grant: SendGrant): Promise<void>;
  /** Whether a JSON-RPC `result` for the sent ID shows the carrier took the message. */
  delivered(result: Record<string, unknown>): boolean;
}

/** The reference copy `{ bytes, mediaType }` of the legacy carrier, byte for byte. */
export function signedCopy(compactJws: string): { bytes: string; mediaType: string } {
  if (!COMPACT.test(compactJws)) throw new ChannelParseError("invalid compact JWS");
  const bytes = Buffer.from(JSON.stringify({ format: "awp-jws-compact/0.1", jws: compactJws }));
  const copy = { bytes: bytes.toString("base64"), mediaType: SIGNED_MEDIA_TYPE };
  if (copy.bytes.length > MAX_COPY_BASE64)
    throw new ChannelParseError("signed message exceeds the carried copy bound");
  return copy;
}

/** A plain JSON object, or a refusal. Callers turn the throw into their own refusal. */
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError();
  return value as Record<string, unknown>;
}

/** Read a JSON-RPC body for its ID and carried compact JWS. Callers re-render to compare. */
export function readRequest(request: string, copyOf: (body: Record<string, unknown>) => unknown) {
  try {
    const body = record(
      parseBoundedJson(request, { ...DEFAULT_LIMITS, maxEnvelopeBytes: 2 * MAX_COPY_BASE64 }),
    );
    const copy = record(copyOf(body));
    const carrier = record(
      parseBoundedJson(Buffer.from(String(copy.bytes), "base64").toString("utf8")),
    );
    const { id } = body;
    const compactJws = carrier.jws;
    if (typeof id !== "string" || typeof compactJws !== "string") throw new TypeError();
    return { compactJws, id };
  } catch {
    throw new ChannelParseError("invalid carried request");
  }
}

function endpointOf(raw: unknown, allowLoopback: boolean): string {
  const url = typeof raw === "string" && raw.length <= 2048 ? URL.parse(raw) : null;
  if (
    !url ||
    url.href !== raw ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === "https:" || (url.protocol === "http:" && allowLoopback))
  )
    throw new TypeError("invalid pinned peer endpoint");
  return url.href;
}

function pin(peers: readonly PinnedPeer[], allowLoopback: boolean): Map<string, string> {
  const pinned = new Map<string, string>();
  for (const peer of peers) {
    const actor = peer?.actor;
    if (typeof actor !== "string" || !actor || actor.length > 2048 || pinned.has(actor))
      throw new TypeError("invalid pinned peer actor");
    pinned.set(actor, endpointOf(peer.endpoint, allowLoopback));
  }
  if (!pinned.size) throw new TypeError("no pinned peers");
  return pinned;
}

/**
 * Whether a 2xx response is the JSON-RPC result for the sent request ID. A JSON-RPC error,
 * another ID or anything that is not JSON-RPC leaves delivery uncertain. This is a delivery
 * record only, never a verdict on the peer's answer (TR-8).
 */
function answered(response: CarriageResponse, id: string, spec: CarriageSpec): boolean {
  try {
    if (response.status < 200 || response.status > 299) return false;
    const size = response.body.byteLength;
    const body = record(
      parseBoundedJson(new TextDecoder("utf-8", { fatal: true }).decode(response.body), {
        ...DEFAULT_LIMITS,
        maxEnvelopeBytes: size,
        maxStringLength: size,
      }),
    );
    return (
      body.jsonrpc === "2.0" &&
      body.id === id &&
      !("error" in body) &&
      spec.delivered(record(body.result))
    );
  } catch {
    return false;
  }
}

/**
 * Snapshot a response. The origin-scoped guard has already read the network body under the
 * configured bound, cancelling a larger stream, so this copy is bounded too.
 */
async function readResponse(response: Response): Promise<CarriageResponse> {
  const body = new Uint8Array(await response.arrayBuffer());
  return Object.freeze({
    status: response.status,
    headers: Object.freeze(Object.fromEntries(response.headers)),
    body,
  });
}

/** Executor-only send half. The endpoint comes from operator pins, never from content. */
export function createCarriageSend(
  spec: CarriageSpec,
  options: CarriageSendOptions,
  peers: readonly PinnedPeer[],
): NonNullable<ChannelBinding["send"]> {
  const { name, profile, mediaType } = spec;
  const account = Object.freeze({ id: accountId(options.account) });
  const pinned = pin(peers, options.transport?.allowLoopback === true);
  const { verify, receiveReply } = options;
  if (typeof verify !== "function" || typeof receiveReply !== "function")
    throw new TypeError(`${name} send requires verify and receiveReply`);
  const now = options.now ?? Date.now;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  if (
    !Number.isSafeInteger(maxResponseBytes) ||
    maxResponseBytes <= 0 ||
    maxResponseBytes > MAX_RESPONSE_BYTES
  )
    throw new RangeError("invalid response bound");
  // The transport applies the bound while it reads the network body, cancelling a larger one.
  const request = createOriginScopedFetch(
    new Set([...pinned.values()].map((endpoint) => new URL(endpoint).origin)),
    { ...options.transport, maxResponseBytes },
  );

  function current(message: RenderableProposal["message"]) {
    const at = now();
    if (
      !Number.isFinite(at) ||
      Date.parse(message.createdAt) > at ||
      Date.parse(message.expiresAt) <= at
    )
      throw new ChannelParseError(`${name} message is expired or not yet valid`);
  }

  async function prepare(compactJws: string, expected?: ProposalContext, proposed?: string) {
    const payload = signedPayloadJson(compactJws, profile.maxBytes);
    const verified = await verify(compactJws, expected);
    assertJsonBounds(verified);
    const result = validateMessage(verified);
    if (!result.ok) throw new ChannelParseError(`unverifiable ${name} message`);
    const { message } = result;
    const json = canonicalJson(message);
    if (json !== payload || (proposed !== undefined && json !== proposed))
      throw new ChannelParseError(`${name} signed payload differs from proposal`);
    const endpoint = message.to && pinned.get(message.to.actor);
    if (!endpoint) throw new ChannelParseError(`no pinned ${name} peer for the recipient`);
    // The copy and endpoint bounds keep this well inside the 64 KiB carriage bound.
    const bytes = canonicalJson({ endpoint, request: spec.request(compactJws, message.id) });
    return { wire: { bytes, mediaType, digest: digestBytes(bytes) }, message, endpoint };
  }

  function readWire(wire: Wire) {
    const bytes = previewBytes(wire, mediaType, profile.maxBytes);
    try {
      const value = parseBoundedJson(bytes, {
        ...DEFAULT_LIMITS,
        maxEnvelopeBytes: profile.maxBytes,
        maxStringLength: profile.maxBytes,
      }) as Record<string, unknown>;
      const { endpoint, request: body } = value;
      if (
        typeof endpoint !== "string" ||
        typeof body !== "string" ||
        canonicalJson({ endpoint, request: body }) !== bytes
      )
        throw new Error();
      return { bytes, digest: digestBytes(bytes), endpoint, body };
    } catch {
      throw new ChannelParseError(`invalid ${name} wire`);
    }
  }

  async function renderable(proposal: RenderableProposal, expected?: ProposalContext) {
    // Snapshot the signed bytes and proposed content before the verifier can yield.
    const { compactJws, message } = proposal;
    assertJsonBounds(message);
    return prepare(compactJws, expected, canonicalJson(message));
  }

  async function exchange(
    endpoint: string,
    body: string,
    headers: Record<string, string>,
    // Every request presents or follows the grant, so every request is fenced.
    beforeDispatch: () => void,
  ) {
    const response = await request(endpoint, {
      method: "POST",
      redirect: "manual",
      headers,
      body,
      beforeDispatch,
    });
    return readResponse(response);
  }

  return {
    async preview(wire) {
      const { endpoint, body } = readWire(wire);
      const { compactJws, id } = spec.compact(body);
      const message = JSON.parse(signedPayloadJson(compactJws, profile.maxBytes)) as {
        id?: unknown;
      };
      if (message.id !== id) throw new ChannelParseError(`${name} request ID differs`);
      // The pinned endpoint first, so the owner approves where the message is carried, then
      // the complete signed message the peer receives (the carriage has no human text).
      return withDestination(
        [[`${name} endpoint the operator pinned`, endpoint]],
        signedMessage(compactJws, profile.maxBytes),
      );
    },
    async render(proposal, carriage, expected) {
      if (canonicalJson(carriage) !== canonicalJson(profile))
        throw new ChannelParseError(`unsupported ${name} carriage`);
      return (await renderable(proposal, expected)).wire;
    },
    async validate(wire, proposal, expected) {
      try {
        const copy = readWire(wire);
        const prepared = await renderable(proposal, expected);
        current(prepared.message);
        return copy.bytes === prepared.wire.bytes
          ? { ok: true }
          : { ok: false, reason: "terms-digest-mismatch" };
      } catch {
        return { ok: false, reason: "malformed" };
      }
    },
    transmit(wire, io) {
      return sendAttempt(async (dispatched) => {
        if (io.dryRun !== false) return { outcome: "rejected", detail: "dry-run" };
        if (accountId(io.account) !== account.id)
          throw new ProviderRejectedError(`${name} account differs from the configured account`);
        const copy = readWire(wire);
        const prepared = await prepare(spec.compact(copy.body).compactJws, io.expected);
        if (prepared.wire.bytes !== copy.bytes)
          throw new ChannelParseError(`${name} wire differs from the signed message`);
        const { message, endpoint } = prepared;
        current(message);
        // Snapshot the grant once: every request in this attempt uses only these values, so a
        // provider that later mutates or replaces the object cannot redirect the credential.
        const issued = await io.tokens.send(account);
        // A missing grant throws here, before any request, and the send stays unsent.
        const { access, accessToken, resource: issuedFor } = issued;
        const grant: SendGrant = Object.freeze({
          access,
          accessToken,
          ...(issuedFor === undefined ? {} : { resource: issuedFor }),
        });
        assertGrant(grant, "send");
        // An audience-bound credential is checked before it is presented anywhere (TR-7).
        const resource = spec.authorize?.(grant, endpoint);
        // Every request that presents the grant is fenced immediately before its dispatch.
        const fence = () => {
          current(message);
          io.assertAuthority();
        };
        current(message);
        await spec.preflight?.((body, headers) => exchange(endpoint, body, headers, fence), grant);
        let response: CarriageResponse;
        try {
          response = await exchange(endpoint, copy.body, spec.headers(grant), () => {
            fence();
            dispatched();
          });
        } catch (error) {
          if (error instanceof ProviderRejectedError) throw error;
          // Transport errors can echo hostile response content.
          throw new Error(`${name} delivery is uncertain: no complete response`);
        }
        const sent: SentMessage = Object.freeze({
          id: message.id,
          conversation: message.conversation,
          recipient: (message.to as { actor: string }).actor,
          endpoint,
          ...(resource === undefined ? {} : { resource }),
        });
        let admitted: unknown;
        try {
          admitted = (await receiveReply(response, sent))?.admitted;
        } catch {
          throw new Error(`${name} reply could not be checked; delivery is uncertain`);
        }
        // The gate's admission of a signed, correlated reply proves receipt whatever the status.
        // Otherwise only the carrier's JSON-RPC result for this request records delivery.
        if (admitted === true || answered(response, message.id, spec))
          return { outcome: "accepted", providerRef: `${spec.ref}:${copy.digest.slice(8)}` };
        throw new Error(`${name} delivery is uncertain: no result for the sent request`);
      });
    },
    // No lookup, final absence or idempotent resend: the reference A2A and MCP bindings
    // promise no idempotency, so an unresolved attempt stays uncertain.
  };
}
