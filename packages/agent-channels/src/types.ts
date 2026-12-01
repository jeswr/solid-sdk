// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type { AnyMessage, ChannelCapability } from "@jeswr/agent-model";

/** Opaque daemon account reference; never a credential or raw channel handle. */
export interface AccountRef {
  readonly id: string;
}
/** Credential status is descriptive, never authorization to send. */
export type BindingState = ChannelCapability["credentialState"];
/** Opaque, account-scoped pagination token. */
export type Cursor = string;
/** Aggregate byte and item limits for one list call. */
export interface Bounds {
  readonly maxItems: number;
  readonly maxBytes: number;
}
/** An already signed logical message. Verification is injected by the executor. */
export interface RenderableProposal {
  readonly message: AnyMessage;
  readonly compactJws: string;
}
/** Expected release identity from the proposal being processed by the executor. */
export interface ProposalContext {
  readonly proposalId: string;
  readonly conversation: string;
}
export type EnvelopeVerifier = (
  compactJws: string,
  expected: ProposalContext | undefined,
) => Promise<unknown>;
/** Exact wire bytes represented as UTF-8 text, with their content identity. */
export interface Wire {
  readonly bytes: string;
  readonly mediaType: string;
  readonly digest: string;
}
/** A definitive provider acknowledgement, preserving the pilot result vocabulary. */
export type ProviderSendResult =
  | { readonly outcome: "accepted"; readonly providerRef: string }
  | { readonly outcome: "rejected"; readonly detail: string };
/** Positive evidence is required to reconcile an uncertain send. */
export type ProviderLookupResult =
  | { readonly outcome: "found"; readonly providerRef: string }
  | { readonly outcome: "absent" }
  | { readonly outcome: "unknown"; readonly detail: string };
/** No effect occurs unless the executor explicitly enables the injected transport. */
export interface TransmissionIo {
  readonly account: AccountRef;
  readonly tokens: Pick<TokenProvider, "send">;
  readonly expected?: ProposalContext;
  /** Executor-owned synchronous fence; thread through transport preflight and call
   * after all awaits (including DNS), immediately before each underlying dispatch. */
  readonly assertAuthority: () => void;
  readonly dryRun?: boolean;
}
/** Scope-separated grants, obtained through different provider consent paths. */
export interface ReadGrant {
  readonly access: "read";
  readonly accessToken: string;
}
export interface SendGrant {
  readonly access: "send";
  readonly accessToken: string;
  /**
   * The protected resource the access token was issued for (RFC 8707). A binding whose
   * credential is audience-bound (the MCP send half) refuses a grant without one, or with
   * one that differs from its pinned endpoint, before any request (TR-7).
   */
  readonly resource?: string;
}
/** Read and send must resolve separate grants, even for the same account. */
export interface TokenProvider {
  read(account: AccountRef): Promise<ReadGrant>;
  send(account: AccountRef): Promise<SendGrant>;
}
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
/** An operator-pinned peer. The endpoint never comes from message or response content. */
export interface PinnedPeer {
  /** The recipient actor IRI, matched against the signed message's `to.actor`. */
  readonly actor: string;
  /** The peer's HTTPS endpoint (plain HTTP only for loopback under `allowLoopback`). */
  readonly endpoint: string;
}
/** A complete, bounded HTTP response from a peer. Carriage only: it carries no verdict (TR-8). */
export interface CarriageResponse {
  readonly status: number;
  /** Response header values by lower-case name. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}
/** The message that was sent, from the verified signed message and the pinned peer. */
export interface SentMessage {
  readonly id: string;
  readonly conversation: string;
  readonly recipient: string;
  readonly endpoint: string;
  /** The resource the channel credential was issued for, when the carriage uses one (MCP). */
  readonly resource?: string;
}
/**
 * Trusted host hook that passes a peer's response to the host's inbound gate. It resolves
 * `admitted: true` only when the gate admitted a signed reply whose signed `inReplyTo` is
 * the sent message in the same conversation. Unsigned content is never a reply.
 */
export type ReplyIntake = (
  response: CarriageResponse,
  sent: SentMessage,
) => Promise<{ readonly admitted: boolean }>;
