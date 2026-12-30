// AUTHORED-BY Claude Opus 5.6
/**
 * Whether some new statement of a kind could still pass (Decision Semantics 5.2, "Curability
 * comes first"). The gate itself answers. This module makes up the most favourable statements that
 * the rules in force leave room for: from an accepted issuer, about the right subject, fresh, made
 * by an accepted method and for the right purpose. A copy of the inbound gate then runs its own
 * source, terms and fitness checks on them, with its derivation rules, proof verification and
 * corroboration. The kind is curable when one such set passes.
 *
 * The gate refuses only when this trial shows that no statement can pass. Whatever the trial cannot
 * decide counts as curable, and the gate asks: a wrong refusal ends a real exchange, and a wrong
 * question costs one round.
 *
 * A made-up statement never leaves this module. No real gate, memory or record sees one, and nothing
 * that the host installed is called with one.
 */
import { digestOf } from "../core/canonical.js";
import type { Iri } from "../core/types.js";
import { SPARQ_ZK_QUERY } from "../derive/adapters/sparq-zk-query.js";
import { SPARQ_ZK_RESULT } from "../derive/adapters/sparq-zk-result.js";
import {
  type DerivationRule,
  evaluateRule,
  isBooleanRule,
  MAX_RULE_DEPTH,
  queryFor,
  ruleDependency,
  ruleInputs,
  ruleSources,
} from "../derive/rules.js";
import { proofRequestPolicy } from "../derive/verification.js";
import type { ProofSystem, StoredDerivedRequest } from "../derive/verifiers.js";
import { JOINT_INPUT_ATTESTATION } from "../mechanisms/joint-attestation.js";
import type { TrustStore } from "../mechanisms/trust.js";
import { qualityCertificateSchema } from "../suites/reliance-certificate.js";
import { routesFor } from "../trust/roots/authority.js";
import type { RootQuestion } from "../trust/roots/question.js";
import { sourceVeto } from "../trust/roots/resolver.js";
import {
  activeConfiguration,
  type ContextItem,
  type GateContext,
  GateMemory,
  type RelianceProfile,
} from "./common.js";
import { relianceRuleFor } from "./quality.js";

/** A statement that nobody made. */
export interface MadeUp {
  readonly id: Iri;
  readonly issuer: Iri;
  readonly claimType: string;
  readonly [field: string]: unknown;
}

/** A copy of the inbound gate with a memory of its own, in which signatures are taken as valid. */
export interface Trial {
  readonly memory: GateMemory;
  admit(statements: readonly MadeUp[]): Promise<void>;
  accepts(issuer: Iri, claimType: string, subject: string): boolean;
}

export interface CurabilityInput {
  readonly gate: GateContext;
  readonly rootQuestion?: RootQuestion;
  readonly trust: TrustStore;
  readonly at: string;
  readonly subject?: string;
  readonly purpose?: Iri;
  readonly trial: (gate: GateContext, trust: TrustStore) => Trial;
}

const INCOME = "income.gross.monthly-series";
/** The kind of the bank's statement that shows the salary credits. */
const BALANCE = "deposit.balance";
export const TRIAL_TASK = "urn:hypothetical:task";
const NONCE = "urn:hypothetical:nonce";

/** The work that one question may cause. Letting a batch in compares each statement with the others. */
const TRIAL_BUDGET = 10_000;
class OutOfBudget extends Error {}

/** What the trial gate may use: the rules in force. None of it calls the host or keeps anything. */
const RULES_IN_FORCE = [
  "taskId",
  "reliance",
  "rules",
  "claimSources",
  "sourceAliases",
  "attestedDerivers",
  "acceptedProofs",
  "proofIssuerKeys",
  "proofStatusPolicy",
  "queryProofPolicies",
  "proofDatasets",
] as const satisfies readonly (keyof GateContext)[];

/** What a statement says, besides who made it, how and when. */
type Content = Readonly<Record<string, unknown>>;
/** The made-up statements that pass together, no way to pass, or an answer nobody can know yet. */
type Found = readonly MadeUp[] | "unknown" | undefined;

/** What a rule reads of one kind: from sources that suit every reader, and for each reader alone. */
interface Leaf {
  readonly kind: string;
  readonly shared: Supply | undefined;
  readonly each: readonly Supply[];
}
interface Supply {
  readonly sources: readonly Iri[];
  readonly contents: readonly Content[];
}

function hasRoute(input: CurabilityInput, claimType: string, issuer?: Iri): boolean {
  const { rootQuestion, gate, at } = input;
  if (!rootQuestion || !gate.trustRoots) return true;
  const { store, domain } = gate.trustRoots.settings();
  const question: RootQuestion = {
    ...rootQuestion,
    claimTypes: [claimType],
    ...(issuer && { identifier: issuer, party: issuer, role: "issuer", actions: [] }),
  };
  return routesFor(question, {
    roots: store.roots,
    requiresRegister: domain?.requiresRegister === true,
    at,
  }).some(({ inScope }) => inScope);
}

export async function couldPass(input: CurabilityInput, claimType: string): Promise<boolean> {
  if (!hasRoute(input, claimType)) return false;
  try {
    return await new Curability(input).passes(claimType);
  } catch (error) {
    if (error instanceof OutOfBudget) return true;
    throw error;
  }
}

class Curability {
  private readonly gate: GateContext;
  private readonly trust: TrustStore;
  private readonly subject: string;
  /** The sender can bring what makes one of these accept a source: a register answer, a
   * federation chain or a rating. Only the principal's block is final then. */
  private readonly evidenced: boolean;
  private made = 0;
  private spent = 0;

  constructor(private readonly input: CurabilityInput) {
    const { gate, trust, subject } = input;
    this.subject = subject ?? "urn:hypothetical:subject";
    this.evidenced = !!(
      gate.trustRoots ||
      gate.resolver?.readsAnswers ||
      gate.federation ||
      gate.reputation
    );
    this.trust = answering(trust, "assessSource", this.optimistic);
    const { resolver, qualityCertificate: certificate } = gate;
    // An accepted certificate makes up for how a product was recorded. It needs a resolver and an
    // authorised certifier, and is worth nothing once the principal has blocked that certifier.
    const certifies =
      !!certificate &&
      !!resolver &&
      !resolver.resolveBlock({
        party: certificate.policy.certifier,
        at: input.at,
        question: `May the agent rely on ${certificate.policy.certifier} for dataset quality?`,
      }) &&
      this.recognised(certificate.policy.certifier, "dataset.quality", certificate.policy.dataset);
    const rules = Object.fromEntries(
      RULES_IN_FORCE.flatMap((key) => (gate[key] === undefined ? [] : [[key, gate[key]]])),
    ) as Pick<GateContext, (typeof RULES_IN_FORCE)[number]>;
    this.gate = {
      ...rules,
      ...(certifies ? { reliance: certified(gate.reliance) } : {}),
      taskId: TRIAL_TASK,
      ...(resolver ? { resolver: answering(resolver, "resolveSource", this.optimistic) } : {}),
    };
  }

  private spend(work: number): void {
    this.spent += work;
    if (this.spent > TRIAL_BUDGET) throw new OutOfBudget();
  }

  /** Lets the statements in together, within the budget. */
  private async admit(trial: Trial, statements: readonly MadeUp[]): Promise<void> {
    this.spend(statements.length ** 2);
    await trial.admit(statements);
  }

  async passes(claimType: string): Promise<boolean> {
    return !!((await this.stated(claimType, { value: true })) ?? (await this.derived(claimType)));
  }

  /** Whether the principal's own rules accept a source. The gate asks nothing else of some. */
  private recognised(source: Iri, claimType: string, subject: string | undefined): boolean {
    const { outcome } = this.input.trust.assessSource({
      evaluator: source,
      source,
      claimType,
      ...(subject === undefined ? {} : { subject }),
      at: this.input.at,
    });
    return outcome === "accepted" || (outcome === "unresolved" && subject === undefined);
  }

  /** Who may state a kind, as far as anybody has been named. */
  private namedFor(kind: string): readonly Iri[] {
    return (
      this.gate.claimSources?.[kind] ??
      this.gate.resolver?.sourcesNamedFor(kind, this.input.at) ??
      this.trust.sourcesNamedFor(kind)
    );
  }

  /** A source counts as accepted here unless the rules in force already say no. */
  private readonly optimistic = <A extends { readonly outcome: string }>(
    ask: (lookup: Lookup) => A,
    lookup: Lookup,
  ): A => {
    const { subject: _placeholder, ...anyone } = lookup;
    const assessed = ask(this.input.subject === undefined ? anyone : lookup);
    const open =
      (assessed.outcome !== "blocked" && this.evidenced) ||
      // A missing route means "cannot establish", not "no": the use cases `degree-recognition` and
      // `visa-application` ask for more there. With an own list alone, the principal can add one.
      assessed.outcome === "no-route" ||
      // A rule for named subjects cannot answer until the subject is known.
      (assessed.outcome === "unresolved" && this.input.subject === undefined);
    return open ? { ...assessed, outcome: "accepted" } : assessed;
  };

  private trial(over: Partial<GateContext> = {}): Trial {
    return this.input.trial({ ...this.gate, ...over }, this.trust);
  }

  private statement(
    claimType: string,
    issuer: Iri,
    method: string,
    content: Content,
    asOf = this.input.at,
  ): MadeUp {
    const id = `urn:hypothetical:statement:${++this.made}`;
    return {
      id,
      issuer,
      subject: this.subject,
      claimType,
      method,
      asOf,
      ...content,
      ...(method === "model-output"
        ? { originalDigest: digestOf(id), implementation: id, implementationDigest: digestOf(id) }
        : {}),
      terms: { policy: { id, permissions: [{ type: "permission", action: "use", target: id }] } },
    };
  }

  /**
   * Statements that a source makes itself. With `scope`, one of them must come from an issuer in
   * it, and the others only support that one.
   */
  private async stated(
    kind: string,
    content: Content,
    scope?: readonly Iri[],
    asOf?: string,
    path: readonly string[] = [],
  ): Promise<Found> {
    this.spend(path.length + 1);
    if (path.includes(kind) || this.neverCorroborated(kind)) return undefined;
    const payroll = this.payrollFor(kind);
    if (payroll) {
      if (scope && !scope.includes(payroll)) return undefined;
      scope = [payroll];
    }
    const rule = relianceRuleFor(this.gate.reliance, kind);
    const methods = rule?.methods.filter((method) => method !== "derived") ?? [];
    if (!rule || !methods.length) return undefined;
    // What the gate finds missing beside the statement itself, it asks for in the same way.
    const needed = this.gate.reliance?.rules.find(({ claimType }) => claimType === kind);
    let reliance = this.gate.reliance;
    let complete: readonly MadeUp[] = [];
    if (needed?.completeness) {
      const saysSo = {
        complete: true,
        forClaim: kind,
        ...(content.period === undefined ? {} : { period: content.period }),
      };
      const found = await this.stated(needed.completeness, saysSo, undefined, asOf, [
        ...path,
        kind,
      ]);
      if (!found) return undefined;
      if (found === "unknown") reliance = without(reliance, kind);
      else complete = found;
    }
    const named = this.gate.claimSources?.[kind];
    // Anyone could come to be accepted, or be shown to be independent of another source.
    if (this.evidenced && !named && (!scope || needed?.corroboration)) return "unknown";
    const candidates = new Set([...(scope ?? []), ...this.namedFor(kind)]);
    const support = needed?.corroboration;
    if (support && candidates.size < support.sources) return undefined;
    this.spend(candidates.size);
    const sources = this.trial();
    const roots = this.input.gate.trustRoots;
    const policy = roots?.settings().policy;
    const issuers = [...candidates].filter(
      (issuer) =>
        (!roots || !named || named.includes(issuer)) &&
        hasRoute(this.input, kind, issuer) &&
        (!policy ||
          !roots ||
          !sourceVeto(
            policy,
            roots.principal,
            issuer,
            [kind],
            this.input.subject,
            this.input.at,
          )) &&
        sources.accepts(issuer, kind, this.subject),
    );
    const leads = issuers.filter((issuer) => !scope || scope.includes(issuer));
    const pool = support ? this.supporters(support, issuers, scope) : [];
    const controllers = this.trust.data.controllers ?? {};
    for (const method of methods)
      for (const lead of leads) {
        // A source whose controller is unknown counts for nothing where independence is needed.
        const wanted = !support
          ? 0
          : support.independent && !controllers[lead]
            ? support.sources
            : support.sources - 1;
        const others = pool
          .filter(
            (issuer) =>
              issuer !== lead &&
              !(support?.independent && controllers[issuer] === controllers[lead]),
          )
          .slice(0, wanted);
        if (others.length < wanted) continue;
        this.spend(others.length + 1);
        const [first, ...rest] = [lead, ...others].map((issuer) =>
          this.statement(kind, issuer, method, content, asOf),
        );
        const batch = [...complete, first!, ...rest];
        const trial = this.trial(reliance ? { reliance } : {});
        await this.admit(trial, batch);
        if (trial.memory.facts.has(first!.id)) return batch;
      }
    return undefined;
  }

  /**
   * The sources that can say the same as another one, once for all of them, and no more than the
   * profile needs: a rule that reads one value cannot read two statements of it. Those that no
   * rule reads come first.
   */
  private supporters(
    needed: NonNullable<RelianceProfile["rules"][number]["corroboration"]>,
    issuers: readonly Iri[],
    scope: readonly Iri[] = [],
  ): Iri[] {
    const controllers = this.trust.data.controllers ?? {};
    const taken = new Set<string>();
    return [
      ...issuers.filter((issuer) => !scope.includes(issuer)),
      ...issuers.filter((issuer) => scope.includes(issuer)),
    ]
      .filter((issuer) => {
        const controller = controllers[issuer];
        if (!needed.independent) return true;
        if (!controller || taken.has(controller)) return false;
        taken.add(controller);
        return true;
      })
      .slice(0, needed.sources);
  }

  /** The one party that may state monthly income, where the profile configures it. */
  private payrollFor(kind: string): Iri | undefined {
    return kind === INCOME ? this.input.gate.incomeCorroboration?.payroll : undefined;
  }

  /** Monthly income needs the configured payroll provider and bank, each with a known controller
   * of its own, and a bank whose record of the salary credits counts. No statement changes that. */
  private neverCorroborated(kind: string): boolean {
    const pair = this.input.gate.incomeCorroboration;
    if (!pair || kind !== INCOME) return false;
    const controllers = this.trust.data.controllers ?? {};
    const [payroll, bank] = [controllers[pair.payroll], controllers[pair.bank]];
    return (
      !payroll ||
      !bank ||
      payroll === bank ||
      !relianceRuleFor(this.gate.reliance, BALANCE)?.methods.length ||
      !this.recognised(pair.bank, "income.salary-credits", this.input.subject) ||
      !this.trial().accepts(pair.bank, BALANCE, this.subject)
    );
  }

  /** An answer by a rule: recomputed, on somebody's word, or with a proof. */
  private async derived(kind: string): Promise<Found> {
    if (!relianceRuleFor(this.gate.reliance, kind)?.methods.includes("derived")) return undefined;
    if (this.neverCorroborated(kind)) return undefined;
    let unknown = false;
    for (const rule of this.gate.rules ?? []) {
      this.spend(1);
      if (rule.output !== kind) continue;
      for (const found of [
        rule.assurances.includes("recomputed") ? await this.recomputed(rule) : undefined,
        await this.vouched(rule),
        await this.proved(rule),
      ]) {
        if (found && found !== "unknown") return found;
        unknown ||= found === "unknown";
      }
      // Whether a joint result passes depends on a session that these parties have yet to hold.
      unknown ||=
        rule.assurances.includes("joint") &&
        !!this.input.gate.acceptedJoint?.some(
          (entry) =>
            entry.rule === rule.id &&
            // What the host installed has to be able to check a result.
            typeof this.input.gate.jointProtocols?.get(entry.method)?.verifyOutcome ===
              "function" &&
            (this.input.purpose === undefined || entry.purposes.includes(this.input.purpose)) &&
            this.contributorsFor(entry),
        );
    }
    return unknown ? "unknown" : undefined;
  }

  /**
   * Whether enough parties may attest an input of a joint result: the attestation itself, its item,
   * and that it is complete.
   */
  private contributorsFor({
    item,
    completeness,
    minimumContributors,
  }: NonNullable<GateContext["acceptedJoint"]>[number]): boolean {
    const kinds = [
      JOINT_INPUT_ATTESTATION,
      item,
      ...(completeness === undefined ? [] : [completeness]),
    ];
    // Without a list for any kind, a party that nobody has named yet could still be accepted.
    if (this.evidenced && !kinds.some((kind) => this.gate.claimSources?.[kind])) return true;
    const parties = new Set(kinds.flatMap((kind) => this.namedFor(kind)));
    this.spend(parties.size);
    const trial = this.trial();
    const accepted = [...parties].filter((party) =>
      kinds.every((kind) => trial.accepts(party, kind, this.subject)),
    );
    return accepted.length >= Math.max(1, minimumContributors);
  }

  /** Anybody can send what the receiver recomputes, and what a proof shows. Where independent
   * sources are needed, it has to be a party whose controller is known. */
  private authors(kind: string): Iri[] {
    const needed = this.gate.reliance?.rules.find(({ claimType }) => claimType === kind);
    const controlled = needed?.corroboration?.independent ? this.trust.data.controllers : undefined;
    const payroll = this.payrollFor(kind);
    if (payroll) return [payroll];
    return [this.subject, ...Object.keys(controlled ?? {})];
  }

  private async admits(trial: Trial, answer: MadeUp): Promise<Found> {
    if ((this.payrollFor(answer.claimType) ?? answer.issuer) !== answer.issuer) return undefined;
    await this.admit(trial, [answer]);
    return trial.memory.facts.has(answer.id) ? [answer] : undefined;
  }

  /** From inputs that the receiver admits itself. */
  private async recomputed(rule: DerivationRule): Promise<Found> {
    const leaves = this.leaves(rule);
    if (!leaves) return undefined;
    let unknown = false;
    for (const asOf of this.times(rule)) {
      const inputs: MadeUp[] = [];
      let missing = false;
      let unsure = false;
      /** One reader's statements may be in another's way, so a failure below shows nothing. */
      let apart = false;
      for (const { kind, shared, each } of leaves) {
        const together = shared && (await this.supplied(kind, [shared], asOf));
        const found = together ?? (await this.supplied(kind, each, asOf));
        apart ||= !together && each.length > 1;
        if (!found) missing = true;
        else if (found === "unknown") unsure = true;
        else inputs.push(...found);
      }
      if (missing) continue;
      if (unsure) {
        unknown = true;
        continue;
      }
      for (const author of this.authors(rule.output)) {
        const trial = this.trial();
        await this.admit(trial, inputs);
        const answer = this.evaluate(rule, trial.memory, author, "recomputed");
        const found = answer && (await this.admits(trial, answer));
        if (found) return found;
      }
      unknown ||= apart;
    }
    return unknown ? "unknown" : undefined;
  }

  /** Everything that these readers need of a kind. */
  private async supplied(kind: string, supplies: readonly Supply[], asOf: string): Promise<Found> {
    const statements: MadeUp[] = [];
    let unsure = false;
    for (const { sources, contents } of supplies)
      for (const content of contents) {
        const found = await this.stated(kind, content, sources, asOf);
        if (!found) return undefined;
        if (found === "unknown") unsure = true;
        else statements.push(...found);
      }
    return unsure ? "unknown" : statements;
  }

  /** On the word of a source that the rule reads, or of a party accepted to attest the answer. */
  private async vouched(rule: DerivationRule): Promise<Found> {
    const { purpose } = this.input;
    const words = [
      ...ruleSources(rule, this.gate.sourceAliases).map((by) => ["by-source", by] as const),
      ...(this.gate.attestedDerivers ?? []).flatMap((entry) =>
        entry.rule === rule.id && (purpose === undefined || entry.purposes.includes(purpose))
          ? [["attested", entry.deriver] as const]
          : [],
      ),
    ].filter(([assurance]) => rule.assurances.includes(assurance));
    if (!words.length) return undefined;
    const leaves = this.leaves(rule);
    if (!leaves) return undefined;
    /** As above: the inputs of an attested answer came from more than one source of a kind. */
    let apart = false;
    for (const asOf of this.times(rule))
      for (const [assurance, deriver] of words) {
        const trial = this.trial();
        const memory = new GateMemory();
        const issuers = new Set<Iri>();
        const accepted = (kind: string, { sources }: Supply) => {
          this.spend(sources.length);
          return sources.find((source) => trial.accepts(source, kind, this.subject));
        };
        // The receiver reads the record of these inputs, and never the inputs themselves.
        let own = false;
        for (const { kind, shared, each } of leaves) {
          const together = shared && (assurance === "by-source" || accepted(kind, shared));
          const supplies = together ? [shared] : each;
          own ||= supplies.length > 1 && supplies.every((supply) => accepted(kind, supply));
          const method =
            relianceRuleFor(this.gate.reliance, kind)?.methods.find((m) => m !== "derived") ??
            "recorded-by-authority";
          for (const supply of supplies) {
            const issuer =
              assurance === "by-source"
                ? deriver
                : (accepted(kind, supply) ?? supply.sources[0] ?? deriver);
            issuers.add(issuer);
            for (const content of supply.contents)
              hold(memory, this.statement(kind, issuer, method, content, asOf), this.input.purpose);
          }
        }
        const answer = this.evaluate(rule, memory, deriver, assurance, issuers);
        const found = answer && (await this.admits(trial, answer));
        if (found) return found;
        apart ||= own && assurance === "attested";
      }
    return apart ? "unknown" : undefined;
  }

  /** The answer as the rule evaluator gives it, or nothing where it gives none. */
  private evaluate(
    rule: DerivationRule,
    memory: GateMemory,
    deriver: Iri,
    assurance: "recomputed" | "by-source" | "attested",
    readFrom?: ReadonlySet<Iri>,
  ): MadeUp | undefined {
    const { rules = [], sourceAliases, reliance } = this.gate;
    const { at, purpose = "" } = this.input;
    const result = evaluateRule({
      configuration: activeConfiguration(this.gate),
      // Whoever vouches for an answer computed it by its own means. Only the answer's rule is
      // checked then, and the gate does that below.
      rules: readFrom
        ? rules.map((r) => ({
            ...r,
            assurances: [assurance],
            inputsFrom: [...new Set([...r.inputsFrom, ...readFrom])],
          }))
        : rules,
      rule: rule.id,
      memory,
      task: TRIAL_TASK,
      subject: this.subject,
      deriver,
      at,
      purpose,
      assurance,
      ...(sourceAliases ? { sources: sourceAliases } : {}),
      ...(reliance ? { reliance } : {}),
    });
    if (!result.ok) return undefined;
    const answer = result.statement as unknown as MadeUp;
    if (!readFrom) return answer;
    const record = answer.derivation as Content;
    return { ...answer, derivation: { ...record, ruleDigest: digestOf(rule) } };
  }

  /** With a proof that an installed verifier would confirm in full. */
  private async proved(rule: DerivationRule): Promise<Found> {
    const { gate } = this.input;
    let unknown = false;
    for (const [method, system] of gate.proofSystems ?? []) {
      // The installed verifiers refuse every proof where a used nonce would not be remembered.
      const remembers = method === SPARQ_ZK_QUERY.method || method === SPARQ_ZK_RESULT.method;
      if (remembers && system.kind === "real" && !gate.saveDerivationState) continue;
      for (const assurance of ["proved", "attested"] as const) {
        if (!rule.assurances.includes(assurance)) continue;
        const accepts = this.trial();
        let policy: ReturnType<typeof proofRequestPolicy>;
        let query: string;
        try {
          policy = proofRequestPolicy(gate, rule, this.subject, (issuer, kind) =>
            accepts.accepts(issuer, kind, this.subject),
          );
          query = queryFor(rule);
        } catch {
          // The receiver could not ask for this proof. Without a subject it cannot tell yet.
          unknown ||=
            this.input.subject === undefined &&
            !!this.gate.queryProofPolicies?.some((entry) => entry.rule === rule.id);
          continue;
        }
        // A real result proof of a yes shows the subject's row, and not a value.
        const positiveRow =
          method === SPARQ_ZK_RESULT.method && system.kind === "real" && isBooleanRule(rule);
        const value = isBooleanRule(rule) ? true : 1;
        const released = positiveRow ? [{ subject: { kind: "iri", value: this.subject } }] : value;
        const covered = this.gate.queryProofPolicies?.find(
          (entry) => entry.rule === rule.id && entry.subject === this.subject,
        );
        const keySets = [
          ...(covered ? [covered.coverage.map(({ key }) => key)] : []),
          ...(this.gate.proofIssuerKeys ?? []).map(({ key }) => [key]),
        ];
        const derivers = [
          ...(this.gate.attestedDerivers ?? []).flatMap((entry) =>
            entry.rule === rule.id ? [entry.deriver] : [],
          ),
          ...this.authors(rule.output),
        ];
        for (const issuerKeys of keySets)
          for (const deriver of new Set(derivers)) {
            const request: StoredDerivedRequest = {
              rule: rule.id,
              ruleDigest: digestOf(rule),
              subject: this.subject,
              purpose: this.input.purpose ?? "",
              assurances: rule.assurances,
              nonce: NONCE,
              query,
              ...policy,
              consumed: false,
            };
            const confirming = {
              method,
              kind: system.kind,
              binds: system.binds,
              verify: async () => ({ ok: true, released, binds: system.binds, issuerKeys }),
            } as unknown as ProofSystem;
            const answer = this.statement(rule.output, deriver, "derived", {
              value,
              derivation: {
                rule: rule.id,
                ruleDigest: digestOf(rule),
                params: rule.params,
                assurance,
                deriver,
                at: this.input.at,
                outputDigest: digestOf(value),
                proof: {
                  method,
                  nonce: NONCE,
                  presentation: { issuer_slots: policy.policy.trustedIssuers ?? [] },
                },
                proofBinds: system.binds,
              },
            });
            const trial = this.trial({
              derivedRequests: { [NONCE]: request },
              proofSystems: new Map([[method, confirming]]),
            });
            const found = await this.admits(trial, answer);
            if (found) return found;
          }
      }
    }
    return unknown ? "unknown" : undefined;
  }

  /**
   * What a rule reads in the end, through the rules below it, and from whom. Every rule on the way
   * accepts its inputs only from its own sources, so an input has to suit all of them. A chain
   * deeper than the evaluator follows gives nothing.
   */
  private leaves(rule: DerivationRule): Leaf[] | undefined {
    const rules = this.gate.rules ?? [];
    const found = new Map<string, { scopes: (readonly Iri[])[]; readers: DerivationRule[] }>();
    const walk = (r: DerivationRule, scope: readonly Iri[] | undefined, depth: number): boolean => {
      this.spend(1);
      if (depth > MAX_RULE_DEPTH) return false;
      const own = ruleSources(r, this.gate.sourceAliases);
      const sources = scope ? own.filter((source) => scope.includes(source)) : own;
      return kindsRead(r).every((kind) => {
        const below = ruleDependency(rules, kind);
        if (below) return walk(below, sources, depth + 1);
        const leaf = found.get(kind) ?? { scopes: [], readers: [] };
        leaf.scopes.push(sources);
        leaf.readers.push(r);
        found.set(kind, leaf);
        return true;
      });
    };
    if (!walk(rule, undefined, 1)) return undefined;
    const { at } = this.input;
    return [...found].map(([kind, { scopes, readers }]) => {
      const [first = [], ...others] = scopes;
      const sources = first.filter((source) => others.every((scope) => scope.includes(source)));
      return {
        kind,
        shared: sources.length ? { sources, contents: contentFor(kind, readers, at) } : undefined,
        each: scopes.map((scope, i) => ({
          sources: scope,
          contents: contentFor(kind, readers.slice(i, i + 1), at),
        })),
      };
    });
  }

  /** When the inputs could be from: now, or in the period that a rule on the way sums over. */
  private times(rule: DerivationRule): string[] {
    const { at } = this.input;
    const periods: string[] = [];
    const seen = new Set<string>();
    const walk = (r: DerivationRule) => {
      if (seen.has(r.id)) return;
      seen.add(r.id);
      if ("period" in r.params && r.params.period) {
        const { start, end } = r.params.period;
        for (const edge of [end, start]) {
          const time = Date.parse(edge);
          if (Number.isFinite(time) && time < Date.parse(at))
            periods.push(new Date(time).toISOString());
        }
      }
      for (const kind of kindsRead(r)) {
        const below = ruleDependency(this.gate.rules ?? [], kind);
        if (below) walk(below);
      }
    };
    walk(rule);
    return [...new Set([at, ...periods])];
  }
}

type Lookup = Parameters<TrustStore["assessSource"]>[0];

/** The same object, except that one of its questions about a source goes through `answer`. */
function answering<T extends object>(
  target: T,
  question: string,
  answer: <A extends { readonly outcome: string }>(ask: (lookup: Lookup) => A, lookup: Lookup) => A,
): T {
  return new Proxy(target, {
    get(real, name) {
      const value: unknown = Reflect.get(real, name, real);
      if (typeof value !== "function") return value;
      const call = value.bind(real);
      return name === question ? (lookup: Lookup) => answer(call, lookup) : call;
    },
  });
}

/** The profile without the need for a statement that a kind is complete. */
function without(profile: RelianceProfile | undefined, kind: string): RelianceProfile | undefined {
  return (
    profile && {
      ...profile,
      rules: profile.rules.map((rule) => {
        const { completeness: _shown, ...rest } = rule;
        return rule.claimType === kind ? rest : rule;
      }),
    }
  );
}

/** The profile as a quality certificate can change it: how a product was recorded is no bar. */
function certified(profile: RelianceProfile | undefined): RelianceProfile {
  const claimType = qualityCertificateSchema.shape.claimType.value;
  const method = "recorded-by-authority";
  const rules = profile?.rules ?? [];
  const own = relianceRuleFor(profile, claimType) ?? { id: claimType, maxAgeDays: 0, text: "" };
  return {
    id: profile?.id ?? claimType,
    rules: [{ ...own, claimType, methods: [method] }, ...rules],
  };
}

function hold(memory: GateMemory, statement: MadeUp, purpose: Iri | undefined): void {
  const digest = digestOf(statement);
  const item = {
    id: statement.id,
    label: statement.claimType,
    claimType: statement.claimType,
    subject: statement.subject,
    source: statement.issuer,
    method: statement.method,
    asOf: statement.asOf,
    terms: statement.terms,
    statement,
    digest,
    kind: "statement",
    accepted: true,
    ...(purpose === undefined ? {} : { admittedPurpose: purpose }),
  } as unknown as ContextItem;
  memory.facts.set(item.id, item);
  memory.enter(TRIAL_TASK, item);
}

/** The kinds that the evaluator looks up to work a rule out. */
function kindsRead(rule: DerivationRule): string[] {
  const { params } = rule;
  return "conditions" in params && params.conditions
    ? params.conditions.map(({ input }) => input)
    : ruleInputs(rule);
}

/** What statements of a kind have to say, so that the rules that read it can be worked out. */
function contentFor(kind: string, readers: readonly DerivationRule[], at: string): Content[] {
  const main: Record<string, unknown> = {};
  const complete = new Map<string, Content>();
  const fields = new Set<string>();
  let rows: Record<string, unknown>[] | undefined;
  let months = false;
  for (const { params: p } of readers) {
    if ("completeness" in p) {
      if (p.completeness === kind)
        complete.set(digestOf([p.input, p.period]), {
          complete: true,
          forClaim: p.input,
          period: p.period,
        });
      if (p.input !== kind) continue;
      fields.add(p.field);
      if (!months) rows = [...(rows ?? []), { asOf: p.period.start }];
    } else if ("months" in p) {
      fields.add(p.field);
      if (!months) rows = monthsFrom(p.period?.start, p.months, at);
      months = true;
    } else if ("conditions" in p && p.conditions) {
      for (const condition of p.conditions)
        if (condition.input === kind)
          main.value = condition.operator === "not-in" ? [] : condition.value;
    } else if ("inputs" in p) main.value = true;
    else if ("values" in p) main.value ??= p.values[0];
    else main.value = 1;
  }
  if (rows) {
    for (const row of rows) for (const field of fields) row[field] = 1;
    main.monthly = rows;
  }
  return [...(Object.keys(main).length ? [main] : []), ...complete.values()];
}

/** One row a month, from the start of the rule's period or up to last month. */
function monthsFrom(start: string | undefined, count: number, at: string) {
  const first = new Date(start ? `${start.slice(0, 7)}-01T00:00:00Z` : Date.parse(at));
  if (!start) first.setUTCDate(1);
  if (!start) first.setUTCMonth(first.getUTCMonth() - count);
  return Array.from({ length: count }, (_, i): Record<string, unknown> => {
    const month = new Date(first);
    month.setUTCMonth(first.getUTCMonth() + i);
    return { month: month.toISOString().slice(0, 7) };
  });
}
