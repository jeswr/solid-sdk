// AUTHORED-BY Claude Opus 5.5
/**
 * The suite registry: one interface per layer, and configurations that pick
 * exactly one suite per layer (the way a verifiable credential picks a cryptosuite).
 *
 * Layer and suite ids are the ids of record in the explorer model (model.json; a test keeps
 * them in step). Only the
 * suites this runtime actually runs are registered; a configuration naming any other suite is
 * invalid here, so no trace can claim a suite the agent did not run.
 *
 * The pilot rule is kept: a message declares exactly one configuration, and an agent that
 * advertises two configurations never implies their product (no layer-by-layer mixing).
 */
import type { KeyAlg } from "../mechanisms/jws.js";

export const LAYER_IDS = [
  "transport",
  "data-access",
  "identity",
  "meaning",
  "authority",
  "authenticity",
  "trust",
  "reliance",
  "usage-control",
  "commitments",
  "accountability",
  "settlement",
] as const;
export type LayerId = (typeof LAYER_IDS)[number];
export type SuiteId = string;
export const SETTLEMENT_LAYER = { id: "settlement", partOf: "commitments" } as const;

interface SuiteBase<L extends LayerId> {
  readonly layer: L;
  readonly id: SuiteId;
  readonly name: string;
  /** One plain-English sentence on what the suite does in this runtime. */
  readonly summary: string;
}

/** How a message gets there. */
export interface TransportSuite extends SuiteBase<"transport"> {
  /** The binding id the runtime records for each hop. */
  readonly binding: string;
}
/** How the content gets there. */
export interface DataAccessSuite extends SuiteBase<"data-access"> {
  readonly mode: "by-value" | "by-reference" | "by-query";
  readonly accessControl?: "wac";
}
/** How a party or agent is named and its keys found. */
export interface IdentitySuite extends SuiteBase<"identity"> {
  readonly resolution: "pinned" | "resolved" | "none";
}
/** Layer 1: do both sides read the terms the same way? */
export interface MeaningSuite extends SuiteBase<"meaning"> {
  /** The vocabulary or profile both sides must declare. */
  readonly vocabulary: string;
}
/** Layer 2: may this agent do this for this person? */
export interface AuthoritySuite extends SuiteBase<"authority"> {
  readonly mandateFormat: string;
  readonly approvalFormat: string;
}
/** Layer 3: is this statement really from its source? */
export interface AuthenticitySuite extends SuiteBase<"authenticity"> {
  readonly mechanism: string;
  readonly algs: readonly KeyAlg[];
}
/** Layer 4: why accept this party or source at all? */
export interface TrustSuite extends SuiteBase<"trust"> {
  readonly anchors: "pinned" | "register-chain" | "federation";
}
/** Layer 4b: when two sources disagree, which wins, and how old is too old? */
export interface RelianceSuite extends SuiteBase<"reliance"> {
  /** Whether the gate applies the rules (false: stated, not yet enforced at the gate). */
  readonly enforcedAtGate: boolean;
}
/** Layer 5: what may be done with the data, and who enforces it? */
export interface UsageControlSuite extends SuiteBase<"usage-control"> {
  readonly policyLanguage: string;
  /** Whether anything other than deterministic rules takes part in a decision. */
  readonly rulesOnly: boolean;
}
/** Layer 6: what was agreed, and is it binding? */
export interface CommitmentsSuite extends SuiteBase<"commitments"> {
  readonly agreement: "signed-offer-acceptance" | "agreement-credential";
}
/** Layer 7: what happens when something goes wrong? */
export interface AccountabilitySuite extends SuiteBase<"accountability"> {
  readonly record: "hash-chained-local" | "pod-mirror";
}

export interface SettlementChoice extends SuiteBase<"settlement"> {
  readonly partOf: "commitments";
  readonly status: "run" | "not-run";
}

export interface SuiteByLayer {
  settlement: SettlementChoice;
  transport: TransportSuite;
  "data-access": DataAccessSuite;
  identity: IdentitySuite;
  meaning: MeaningSuite;
  authority: AuthoritySuite;
  authenticity: AuthenticitySuite;
  trust: TrustSuite;
  reliance: RelianceSuite;
  "usage-control": UsageControlSuite;
  commitments: CommitmentsSuite;
  accountability: AccountabilitySuite;
}
export type AnySuite = SuiteByLayer[LayerId];

/** One suite per layer. `pilotConfiguration` is the id messages declare on the wire. */
export interface Configuration {
  readonly id: string;
  readonly layers: Readonly<Record<LayerId, SuiteId>>;
  /** The pilot configuration identifier carried in each message's `configuration` field. */
  readonly pilotConfiguration: string;
  readonly versions?: Readonly<Partial<Record<LayerId, string>>>;
  /** Version IRIs of the schemes fixed by this configuration. */
  readonly vocabularies?: readonly string[];
}

/** The version of the list of checks that adds `conversation`. */
export const CHECKS_WITH_CONVERSATION = "https://answerableagents.org/ns/vocab/checks/0.2";
/** The version of the reason codes that adds its pass code, `fits-conversation`. */
export const REASONS_WITH_CONVERSATION = "https://answerableagents.org/ns/vocab/reason-codes/0.2";
const CHECKS_VERSIONS: readonly string[] = [
  "https://answerableagents.org/ns/vocab/checks/0.1",
  CHECKS_WITH_CONVERSATION,
];
/** Any way of naming a version of one of our lists, also a short or an unknown one. */
const listNames = (list: string) =>
  new RegExp(`^(https?://answerableagents\\.org/ns/(vocab/)?)?${list}([/@#:]|$)`);
const CHECKS_LIST = listNames("checks");
/** The core codes only. `reason-codes/reference` is the separate list that profiles add to. */
const REASONS_LIST = listNames("reason-codes(?!/reference([/@#:]|$))");

const PROFILE_REASONS = "https://answerableagents.org/ns/vocab/reason-codes/reference/0.1";
/** The list of codes that profiles add. */
const PROFILE_REASONS_LIST = listNames("reason-codes/reference");

/** Decision Semantics 5.2: why these versions of the checks and the reason codes can't be fixed. */
export function checksProblem({
  vocabularies = [],
}: Pick<Configuration, "vocabularies">): string | undefined {
  const lists = vocabularies.filter((id) => CHECKS_LIST.test(id));
  if (lists.length > 1 || lists.some((id) => !CHECKS_VERSIONS.includes(id)))
    return `this engine runs one list of checks: ${CHECKS_VERSIONS.join(" or ")}`;
  // The check and its pass code come together.
  const reasons = vocabularies.filter((id) => REASONS_LIST.test(id));
  if (
    lists.includes(CHECKS_WITH_CONVERSATION) &&
    !(reasons.length === 1 && reasons[0] === REASONS_WITH_CONVERSATION)
  )
    return `${CHECKS_WITH_CONVERSATION} needs ${REASONS_WITH_CONVERSATION} and no other version`;
  // The check can give `capacity`, which is in the list of codes that profiles add.
  const added = vocabularies.filter((id) => PROFILE_REASONS_LIST.test(id));
  if (
    lists.includes(CHECKS_WITH_CONVERSATION) &&
    !(added.length === 1 && added[0] === PROFILE_REASONS)
  )
    return `${CHECKS_WITH_CONVERSATION} needs ${PROFILE_REASONS} and no other version`;
  if (reasons.length > 1) return "a configuration fixes one version of the core reason codes";
  return undefined;
}

export function profileVersion(
  configuration: Pick<Configuration, "versions"> | undefined,
  layer: LayerId,
): string {
  return configuration?.versions?.[layer] ?? "0.1";
}

export type ConfigurationProblem =
  | { readonly layer: LayerId; readonly problem: "missing" }
  | { readonly layer: LayerId; readonly problem: "unknown-suite"; readonly suite: SuiteId }
  | { readonly layer: LayerId; readonly problem: "wrong-layer"; readonly suite: SuiteId }
  | { readonly layer: string; readonly problem: "unknown-layer" }
  | {
      readonly layer: LayerId | "vocabularies";
      readonly problem: "constraint";
      readonly detail: string;
    };

/** A rule that rules out a combination of suites (e.g. a proof suite needing a credential form). */
export interface SuiteConstraint {
  readonly id: string;
  readonly text: string;
  readonly violated: (
    layers: Readonly<Record<LayerId, SuiteId>>,
    suite: <L extends LayerId>(layer: L) => SuiteByLayer[L] | undefined,
  ) => LayerId | undefined;
}

export class SuiteRegistry {
  private readonly suites = new Map<string, AnySuite>();
  private readonly configurations = new Map<string, Configuration>();

  constructor(private readonly constraints: readonly SuiteConstraint[] = []) {}

  register(suite: AnySuite): this {
    const key = `${suite.layer}/${suite.id}`;
    if (this.suites.has(key)) throw new Error(`suite ${key} is already registered`);
    this.suites.set(key, suite);
    return this;
  }

  suite<L extends LayerId>(layer: L, id: SuiteId): SuiteByLayer[L] | undefined {
    return this.suites.get(`${layer}/${id}`) as SuiteByLayer[L] | undefined;
  }

  suitesFor<L extends LayerId>(layer: L): SuiteByLayer[L][] {
    return [...this.suites.values()].filter((s) => s.layer === layer) as SuiteByLayer[L][];
  }

  /** Every problem with a configuration; empty means it is valid in this registry. */
  check(
    config: { readonly layers: Readonly<Record<string, SuiteId>> } & Pick<
      Configuration,
      "versions" | "vocabularies"
    >,
  ): ConfigurationProblem[] {
    const problems: ConfigurationProblem[] = [];
    for (const key of new Set([
      ...Object.keys(config.layers),
      ...Object.keys(config.versions ?? {}),
    ])) {
      if (!(LAYER_IDS as readonly string[]).includes(key))
        problems.push({ layer: key, problem: "unknown-layer" });
    }
    for (const layer of LAYER_IDS) {
      const id = config.layers[layer];
      if (id === undefined) {
        problems.push({ layer, problem: "missing" });
        continue;
      }
      if (this.suites.has(`${layer}/${id}`)) {
        const version = profileVersion(config, layer);
        if (
          version !== "0.1" &&
          !(
            version === "0.2" &&
            ((layer === "usage-control" && id === "odrl-rules") ||
              (layer === "commitments" && id === "signed-offer-acceptance") ||
              (layer === "authenticity" && id === "jws"))
          )
        )
          problems.push({
            layer,
            problem: "constraint",
            detail: `${id} does not implement ${version}`,
          });
        continue;
      }
      const elsewhere = [...this.suites.values()].some((s) => s.id === id);
      problems.push({ layer, problem: elsewhere ? "wrong-layer" : "unknown-suite", suite: id });
    }
    const lists = checksProblem(config);
    if (lists) problems.push({ layer: "vocabularies", problem: "constraint", detail: lists });
    if (problems.length === 0) {
      const layers = config.layers as Readonly<Record<LayerId, SuiteId>>;
      for (const c of this.constraints) {
        const layer = c.violated(layers, (layer) => this.suite(layer, layers[layer]));
        if (layer) problems.push({ layer, problem: "constraint", detail: `${c.id}: ${c.text}` });
      }
    }
    return problems;
  }

  /** Register a configuration; refuses an invalid one and a second one with the same id. */
  configure(config: Configuration): Configuration {
    const problems = this.check(config);
    if (problems.length > 0)
      throw new Error(`configuration ${config.id} is invalid: ${JSON.stringify(problems)}`);
    if (this.configurations.has(config.id))
      throw new Error(`configuration ${config.id} is already registered`);
    const frozen = Object.freeze({
      ...config,
      layers: Object.freeze({ ...config.layers }),
      ...(config.versions && { versions: Object.freeze({ ...config.versions }) }),
      ...(config.vocabularies && { vocabularies: Object.freeze([...config.vocabularies]) }),
    });
    this.configurations.set(config.id, frozen);
    return frozen;
  }

  configuration(id: string): Configuration | undefined {
    return this.configurations.get(id);
  }

  /** The configuration a message declares, by its wire `configuration` id (exactly one). */
  configurationOfMessage(message: { readonly configuration: string }): Configuration | undefined {
    return [...this.configurations.values()].find(
      (c) => c.pilotConfiguration === message.configuration,
    );
  }

  /**
   * Settle on one configuration from two advertised lists: the first of `local` (in its
   * preference order) that `peer` advertises by the same id. Configurations are matched
   * whole; a suite from one and a suite from another are never combined.
   */
  settle(local: readonly string[], peer: readonly string[]): Configuration | undefined {
    for (const id of local) {
      if (peer.includes(id)) {
        const config = this.configurations.get(id);
        if (config) return config;
      }
    }
    return undefined;
  }

  /** The `{ layer, suite }` references for the given layers of a configuration. */
  refs(
    config: Configuration,
    layers: readonly LayerId[],
  ): { readonly layer: LayerId; readonly suite: SuiteId }[] {
    return layers.map((layer) => ({ layer, suite: config.layers[layer] }));
  }
}
