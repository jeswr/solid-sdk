// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
import { assertJsonBounds, canonicalJson, digestBytes, validateMessage } from "@jeswr/agent-model";
import type { CarriageProfile, ChannelBinding } from "../binding.js";
import { accountId } from "../direct/shared.js";
import { bodyText, proseBodyText } from "../email/bodies.js";
import { decodeEmailProposal } from "../email-mime.js";
import { ChannelParseError, ProviderRejectedError } from "../errors.js";
import {
  assertNoHeading,
  exactKeys,
  previewBytes,
  previewJson,
  previewText,
  withDestination,
  withSignedMessage,
} from "../preview.js";
import { AGENT_FOOTER } from "../profiles.js";
import type {
  AccountRef,
  EnvelopeVerifier,
  ProposalContext,
  ProviderLookupResult,
  RenderableProposal,
  Wire,
} from "../types.js";
import { sendAttempt } from "./attempt.js";
import {
  type chatHttp,
  check,
  ITEM_BYTES,
  object,
  type Row,
  responseJson,
  stringField,
  token,
} from "./chat.js";

export interface ChatSendOptions {
  readonly account: AccountRef;
  readonly verify: EnvelopeVerifier;
  readonly verifyApproval: (wire: Wire, account: AccountRef) => Promise<boolean>;
  readonly now?: () => number;
}

interface Plan {
  readonly account: string;
  readonly compactJws: string;
  readonly route: Row;
  readonly request: Row;
}
interface ChatProtocol {
  readonly id: string;
  readonly profile: CarriageProfile;
  readonly carriesProse?: (text: string) => boolean;
  readonly build: (
    actor: string,
    text: string,
    proposal: RenderableProposal,
  ) => Pick<Plan, "route" | "request">;
  /** Inspect only wire values. Check every field, including hidden destinations. */
  readonly inspect: (plan: Plan) => {
    text: unknown;
    destinations: readonly (readonly [string, unknown])[];
  };
  readonly delivery:
    | {
        readonly http: ReturnType<typeof chatHttp>;
        readonly target: (grant: string) => { path: string; headers: Record<string, string> };
        readonly receipt: (reply: Row, request: Row) => string;
      }
    | {
        /** Trusted local effect. Start synchronously on entry. */
        readonly dispatch: (request: Row) => Promise<string>;
      };
  readonly lookup?: (plan: Plan) => Promise<ProviderLookupResult>;
}

export const CARD = stringField(AGENT_FOOTER.match(/https:\/\/\S+/)?.[0], /^https:/);
/** Start of the *footer* link, even when the summary itself quotes the URL. */
export function cardOffset(text: string) {
  return text.length - AGENT_FOOTER.length + AGENT_FOOTER.indexOf(CARD);
}

/** Internal to the four executor subpaths. The local approval binds the signed
 * evidence, account, route and exact request. Only request crosses the boundary. */
export function createChatSend(
  options: ChatSendOptions,
  protocol: ChatProtocol,
): NonNullable<ChannelBinding["send"]> {
  const account = Object.freeze({ id: accountId(options.account) });
  const { verify, verifyApproval, now = Date.now } = options;
  const { id, profile, delivery, lookup } = protocol;
  const mediaType = `application/vnd.jeswr.${id}+json`;
  function current({ message }: RenderableProposal) {
    const at = now();
    if (!(Date.parse(message.createdAt) <= at && at < Date.parse(message.expiresAt)))
      throw new ChannelParseError("expired or future chat proposal");
  }
  function snapshot(input: Wire) {
    const bytes = previewBytes(input, mediaType, ITEM_BYTES);
    return Object.freeze({ bytes, mediaType, digest: digestBytes(bytes) });
  }
  function inspect(wire: Wire) {
    const value = previewJson(wire, mediaType, ITEM_BYTES);
    exactKeys(value, ["account", "route", "request", "compactJws"], "chat plan");
    const { account, compactJws } = value;
    check(
      typeof account === "string" &&
        typeof compactJws === "string" &&
        /^[\w-]+\.[\w-]+\.[\w-]+$/.test(compactJws),
    );
    const plan = {
      account,
      compactJws,
      route: object(value.route),
      request: object(value.request),
    };
    const projection = protocol.inspect(plan);
    const text = previewText(projection.text);
    check(text.endsWith(`\n${AGENT_FOOTER}`) && Buffer.byteLength(text) <= profile.maxBytes);
    assertNoHeading(text);
    const preview = withDestination(
      [["Account", account], ...projection.destinations],
      profile.structured === "metadata-field"
        ? withSignedMessage(text, compactJws, ITEM_BYTES)
        : text,
    );
    return { plan, preview };
  }
  async function prepare(input: RenderableProposal, context?: ProposalContext) {
    const proposal = decodeEmailProposal(input.compactJws);
    assertJsonBounds(input.message);
    const proposed = canonicalJson(input.message);
    const payload = await verify(proposal.compactJws, context);
    assertJsonBounds(payload);
    const verified = validateMessage(payload);
    const { message, compactJws } = proposal;
    check(
      verified.ok &&
        canonicalJson(verified.message) === proposed &&
        canonicalJson(message) === proposed,
    );
    check(message.to);
    const text = `${bodyText(message)}\n${AGENT_FOOTER}`;
    const bytes = canonicalJson({
      account: account.id,
      compactJws,
      ...protocol.build(message.to.actor, text, proposal),
    });
    const wire = Object.freeze({ bytes, mediaType, digest: digestBytes(bytes) });
    const { plan } = inspect(wire);
    return { wire, plan, proposal };
  }
  async function checked(input: Wire, context?: ProposalContext) {
    const wire = snapshot(input);
    const { plan } = inspect(wire);
    const prepared = await prepare(decodeEmailProposal(plan.compactJws), context);
    check(prepared.wire.bytes === wire.bytes);
    return prepared;
  }

  return {
    // Leave out the party and summary: their variable lengths cannot justify refusing a draft.
    carriesProse:
      protocol.carriesProse ??
      ((text) =>
        Buffer.byteLength(`${proseBodyText(text, "")}\n${AGENT_FOOTER}`) <= profile.maxBytes),
    async render(proposal, carriage, context) {
      check(canonicalJson(profile) === canonicalJson(carriage));
      return (await prepare(proposal, context)).wire;
    },
    async preview(wire) {
      return inspect(wire).preview;
    },
    async validate(input, proposal, context) {
      try {
        const wire = snapshot(input);
        const expected = await prepare(proposal, context);
        current(expected.proposal);
        return expected.wire.bytes === wire.bytes
          ? { ok: true }
          : { ok: false, reason: "terms-digest-mismatch" };
      } catch {
        return { ok: false, reason: "malformed" };
      }
    },
    transmit(input, io) {
      return sendAttempt(async (dispatched) => {
        if (io.dryRun !== false) return { outcome: "rejected", detail: "dry-run" };
        if (accountId(io.account) !== account.id)
          throw new ProviderRejectedError("chat account mismatch");
        const { wire, plan, proposal } = await checked(input, io.expected);
        current(proposal);
        const grant = "http" in delivery ? token(await io.tokens.send(account), "send") : "";
        current(proposal);
        if ((await verifyApproval(wire, account)) !== true)
          throw new ProviderRejectedError("owner approval required");
        current(proposal);
        function beforeDispatch() {
          current(proposal);
          io.assertAuthority();
          dispatched();
        }
        const request = plan.request;
        if ("dispatch" in delivery) {
          beforeDispatch();
          return { outcome: "accepted", providerRef: await delivery.dispatch(request) };
        }
        const { path, headers } = delivery.target(grant);
        const response = await delivery.http(path, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: canonicalJson(request),
          beforeDispatch,
        });
        if ([400, 401, 403, 404, 413, 422, 429].includes(response.status))
          throw new ProviderRejectedError(`chat send refused: HTTP ${response.status}`);
        if (!response.ok) throw new Error("chat send uncertain");
        const providerRef = delivery.receipt(await responseJson(response), request);
        return { outcome: "accepted", providerRef };
      });
    },
    ...(lookup
      ? {
          async lookup(wire: Wire, context?: ProposalContext): Promise<ProviderLookupResult> {
            try {
              return await lookup((await checked(wire, context)).plan);
            } catch {
              return { outcome: "unknown", detail: "cannot verify provider copy" };
            }
          },
        }
      : {}),
  };
}
