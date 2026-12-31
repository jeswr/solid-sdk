// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Claude Opus 5.6
/**
 * Helpers shared by the extension scenarios: provision parties/agents with bounded
 * mandates, perform the reviewed introductions, pin issuers and source rules, start
 * runtimes, and produce owner approvals. Every scenario still runs the same runtime.
 */
import { newUrn } from "../core/canonical.js";
import type { Iri } from "../core/types.js";
import type { Ids } from "../fixtures/credentials.js";
import { generateSigningKey, type SigningKey } from "../mechanisms/jws.js";
import { type OwnerMandate, signApproval } from "../mechanisms/mandate.js";
import { signStatement, TYP } from "../mechanisms/statements.js";
import { type SourceAuthorityRule, TrustStore, type TrustStoreData } from "../mechanisms/trust.js";
import { CONFIG_ED25519 } from "../profile/configurations.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../runtime/agent.js";
import type { EffectAdapter, OperationHandler } from "../runtime/operations.js";
import {
  addSourceRule,
  type Identity,
  introduce,
  type ProvisionedAgent,
  pinIssuer,
  provisionAgent,
  reissue,
} from "../setup.js";
import { MemoryLedger } from "../store/ledger.js";
import { MemoryStateStore } from "../store/state.js";
import { TrustResolver } from "../trust/resolver.js";
import { scenarioPolicyEngine } from "./policy.js";

export { type Ids, mandateOf, permit, signClaim } from "../fixtures/credentials.js";

/** Options for reproducible runs: fixed keys and deterministic identifiers. */
export interface CastOptions {
  /** Fixed owner and actor keys per agent name (reference traces). */
  readonly keys?: (name: string) => Promise<{ owner: SigningKey; actor: SigningKey }>;
  /** Identifier source for approvals and each runtime (default: random URNs). */
  readonly ids?: (scope: string) => () => string;
}

export class Cast {
  readonly agents = new Map<string, ProvisionedAgent>();
  readonly trust = new Map<string, TrustStoreData>();
  private readonly operations = new Set<Iri>();

  constructor(
    private readonly now: () => Date,
    private readonly options: CastOptions = {},
  ) {}

  async add(
    identity: Identity,
    mandate: (ids: Ids) => OwnerMandate,
    representationOps: readonly Iri[],
    opts: { ownerKey?: SigningKey } = {},
  ): Promise<ProvisionedAgent> {
    const fixedKeys = await this.options.keys?.(identity.name);
    const p = await provisionAgent({
      identity,
      now: this.now(),
      mandate,
      representationOperations: representationOps,
      validityDays: 60,
      ...(fixedKeys ? { fixedKeys } : {}),
    });
    let agent = p;
    if (opts.ownerKey) {
      // Several agents of one organisation share the organisation's (party) key.
      agent = await reissue(
        { ...p, ownerKey: opts.ownerKey },
        { now: this.now(), mandate, representationOperations: representationOps, validityDays: 60 },
      );
      agent = {
        ...agent,
        trust: {
          ...p.trust,
          keys: [
            {
              role: "party",
              subject: identity.party,
              kid: opts.ownerKey.kid,
              alg: opts.ownerKey.alg,
              publicJwk: opts.ownerKey.publicJwk,
              note: "organisation key",
            },
          ],
        },
        card: {
          ...agent.card,
          partyKey: {
            kid: opts.ownerKey.kid,
            alg: opts.ownerKey.alg,
            publicJwk: opts.ownerKey.publicJwk,
          },
        },
      };
    }
    this.agents.set(identity.name, agent);
    this.trust.set(identity.name, agent.trust);
    for (const operation of representationOps) this.operations.add(operation);
    return agent;
  }

  get(name: string): ProvisionedAgent {
    const a = this.agents.get(name);
    if (!a) throw new Error(`no agent ${name}`);
    return a;
  }

  /** The reviewed introduction, both directions. */
  introduce(a: string, b: string): void {
    this.pin(a, b);
    this.pin(b, a);
  }

  // The synthetic cast chooses a year for its introductions and issuer pins.
  private pinOptions() {
    return { now: this.now, defaultLifetimeDays: 365 };
  }

  /** One-directional: `who` pins `whom` (e.g. a public client pinning a published service key). */
  pin(who: string, whom: string): void {
    this.trust.set(
      who,
      introduce(
        this.trust.get(who) as TrustStoreData,
        this.get(whom).card,
        undefined,
        this.pinOptions(),
      ),
    );
  }

  pinIssuer(who: string, issuer: Iri, key: SigningKey, note?: string): void {
    this.trust.set(
      who,
      pinIssuer(this.trust.get(who) as TrustStoreData, issuer, key, note, this.pinOptions()),
    );
  }

  rule(who: string, rule: SourceAuthorityRule): void {
    this.trust.set(who, addSourceRule(this.trust.get(who) as TrustStoreData, rule));
  }

  /** Install the synthetic cast's reviewed introductions as its available own-list policy. */
  ownListResolver(name: string, trust: TrustStore): TrustResolver {
    const introduced = new Set(
      trust.data.keys.flatMap((key) =>
        key.role === "actor" ? [key.subject, ...(key.party ? [key.party] : [])] : [],
      ),
    );
    return new TrustResolver({
      principal: name,
      trust,
      name: (id) => id ?? "unknown",
      ownList: [...introduced].map((party) => ({ party, tasks: [...this.operations] })),
    });
  }

  async runtime(
    name: string,
    handlers: OperationHandler[],
    effects: EffectAdapter[] = [],
    accepted: string[] = [CONFIG_ED25519],
    extra: Pick<
      AgentRuntimeOptions,
      | "gates"
      | "core"
      | "conformance"
      | "scenarioRuns"
      | "disclosureChecks"
      | "sourceKey"
      | "organizationMandateJws"
      | "bindings"
      | "settlement"
      | "settlementReceiptSource"
      | "emailChallengeNonce"
      | "recordPolicy"
      | "retainApprovalPrompts"
    > &
      Partial<Pick<AgentRuntimeOptions, "store">> & {
        readonly segmentMaxEntries?: number;
        readonly ledger?: MemoryLedger;
      } = {},
  ): Promise<{ runtime: AgentRuntime; ledger: MemoryLedger }> {
    const p = this.get(name);
    const { segmentMaxEntries, ledger: saved, ...options } = extra;
    const ledger =
      saved ?? new MemoryLedger(segmentMaxEntries === undefined ? {} : { segmentMaxEntries });
    const trust = await TrustStore.load(this.trust.get(name));
    const runtime = await AgentRuntime.create({
      identity: {
        actor: p.identity.actor,
        party: p.identity.party,
        ...(p.identity.operator ? { operator: p.identity.operator } : {}),
      },
      actorKeys: [p.actorKey],
      trust,
      mandateJws: p.mandateJws,
      representationJws: p.representationJws,
      accepted,
      handlers,
      effects,
      store: new MemoryStateStore(),
      ledger,
      now: this.now,
      ...(scenarioPolicyEngine() ? { policyEngine: scenarioPolicyEngine() } : {}),
      ...(this.options.ids ? { newId: this.options.ids(name) } : {}),
      ...options,
      gates: { resolver: this.ownListResolver(name, trust), ...options.gates },
    });
    return { runtime, ledger };
  }

  /** The represented party (owner) approves or denies one exact pending action. */
  approval(
    name: string,
    actionDigest: string,
    conversation: Iri,
    decision: "approve" | "deny" = "approve",
    note = "synthetic owner decision (scripted in the scenario driver)",
    payment?: import("../settlement/types.js").PaymentApprovalBinding,
  ): Promise<string> {
    const p = this.get(name);
    return signApproval(p.ownerKey, {
      type: "OwnerApproval",
      id: this.options.ids ? this.options.ids(`${name}-approval`)() : newUrn(),
      issuer: p.identity.party,
      actor: p.identity.actor,
      actionDigest,
      ...(payment ? { payment } : {}),
      conversation,
      decision,
      issuedAt: this.now().toISOString(),
      validUntil: new Date(this.now().getTime() + 3_600_000).toISOString(),
      note,
    });
  }
}

/**
 * Test-harness only: sign an arbitrary message with an agent's REAL actor key, bypassing
 * its runtime (models a buggy or compromised client) so responder-side checks can be shown.
 */
export async function craftSigned(
  agent: ProvisionedAgent,
  message: object,
): Promise<{ format: "awp-jws-compact/0.1"; jws: string }> {
  return {
    format: "awp-jws-compact/0.1",
    jws: await signStatement(agent.actorKey, TYP.message, message),
  };
}

export async function newIssuer(): Promise<SigningKey> {
  return (await generateSigningKey("EdDSA")).key;
}
