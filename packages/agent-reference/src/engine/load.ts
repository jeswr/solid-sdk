// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
import { parseRdf } from "@jeswr/fetch-rdf";
import jsonld from "jsonld";
import { isIri } from "../core/canonical.js";
import { validateRules } from "../derive/rules.js";
import { join, readFileSync } from "../platform/index.js";
import { checkDocumentTerms } from "../wire/contexts.js";
import { SCENARIO_CONTEXT, scenarioContext, scenarioJsonLdLoader } from "../wire/store-contexts.js";
import { gateFaultPlacementProblem } from "./faulty-gate.js";
import { fixtureContextResolver } from "./fixture-context-resolver.js";
import { patch } from "./patch-fixture.js";
import {
  type DomainProfile,
  domainProfileSchema,
  fixtureEnvelope,
  parseDomainProfile,
  type Scenario,
  scenarioSchema,
} from "./schema.js";

function readFixture(path: string): Record<string, unknown> {
  const document: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!document || typeof document !== "object" || Array.isArray(document))
    throw new Error(`${path}: invalid fixture envelope`);
  return document as Record<string, unknown>;
}

export function loadProfile(path: string): DomainProfile {
  return parseDomainProfile(readFixture(path), path);
}
export function loadScenario(path: string): Scenario {
  const document = fixtureEnvelope(readFixture(path), "scenario", path);
  checkProfileChangePlacement(document, path);
  return scenarioSchema.parse(document);
}

function typeTrustEntries(trust: Scenario["trust"]): void {
  Object.assign(trust, { "@type": "awp:TrustStore" });
  for (const entries of Object.values(trust.ownLists))
    for (const entry of entries) Object.assign(entry, { "@type": "awp:OwnListEntry" });
  for (const rules of Object.values(trust.sources))
    for (const rule of rules)
      Object.assign(rule, {
        "@type": "awp:SourceAuthorityRule",
        subjects: rule.subjects === "any" ? "any" : { "@list": rule.subjects },
      });
  if (!trust.root) return;
  Object.assign(trust.root, { "@type": "awp:TrustRoot" });
  for (const register of trust.root.delegates) {
    Object.assign(register, { "@type": "awp:Register" });
    for (const entry of register.entries) Object.assign(entry, { "@type": "awp:RegisterEntry" });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkProfileChangePlacement(document: Record<string, unknown>, path: string): void {
  for (const [group, fields] of [
    ["branches", ["change"]],
    ["configurations", ["change", "world"]],
  ] as const) {
    const entries = document[group];
    if (!Array.isArray(entries)) continue;
    for (const [index, entry] of entries.entries()) {
      if (!isRecord(entry)) continue;
      for (const field of fields) {
        const change = entry[field];
        if (isRecord(change) && Object.hasOwn(change, "profileChange")) {
          const scenario = typeof document.id === "string" ? document.id : path;
          throw new Error(
            `${scenario}: ${group}[${index}].${field}.profileChange is misplaced. Set it on ${group}[${index}] directly.`,
          );
        }
      }
    }
  }
}

function fixtureRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function iriReference(value: unknown) {
  return typeof value === "string" && isIri(value) ? { "@id": value } : value;
}

function linkRuleInputs(rules: unknown): void {
  for (const rule of fixtureRecords(rules))
    if (Array.isArray(rule.inputsFrom)) rule.inputsFrom = rule.inputsFrom.map(iriReference);
}

function linkActionClaimReferences(document: Record<string, unknown>): void {
  // The same authoring fields also accept local action names and source aliases.
  for (const rule of fixtureRecords(document.actionClaims))
    if ("action" in rule) rule.action = iriReference(rule.action);
}

function linkScenarioReferences(document: Record<string, unknown>): void {
  for (const step of fixtureRecords(document.script)) {
    if ("adapter" in step) step.adapter = iriReference(step.adapter);
    if (isRecord(step.protocol)) linkRuleInputs(step.protocol.rules);
  }
  for (const grant of fixtureRecords(document.queryGrants)) {
    if (!isRecord(grant.value)) continue;
    for (const protocol of fixtureRecords(grant.value.protocol)) linkRuleInputs(protocol.rules);
  }
}

/** Read a 0.2 authoring file as RDF using only the bundled fixture contexts. */
export async function readCaseGraph(path: string) {
  try {
    const document = readFixture(path);
    const profile = document.schema === "agent-profile/0.2";
    if (
      (!profile && document.schema !== "agent-scenario/0.2") ||
      document["@context"] !== SCENARIO_CONTEXT
    )
      throw new Error("invalid fixture JSON-LD envelope");
    if (
      typeof document.id !== "string" ||
      !/^[a-z0-9][a-z0-9-]*$/.test(document.id) ||
      "@id" in document ||
      "@type" in document
    )
      throw new Error("invalid fixture root");
    const root = `urn:${profile ? "profile" : "scenario"}:${document.id}`;
    document["@id"] = root;
    document["@type"] = profile ? "DomainProfile" : "Scenario";
    checkDocumentTerms(document, { allowJson: true, resolveContext: scenarioContext });
    if (profile) {
      domainProfileSchema.shape.sources.parse(document.sources);
      linkActionClaimReferences(document);
      linkRuleInputs(document.rules);
    } else {
      checkProfileChangePlacement(document, path);
      // Check the trust shape before adding RDF types to the authored nodes.
      scenarioSchema.shape.trust.parse(document.trust);
      typeTrustEntries(document.trust as Scenario["trust"]);
      linkScenarioReferences(document);
    }
    // The streaming parser drops entries from property-indexed arrays of objects.
    // Expand with the same offline JSON-LD processor used by the message reader.
    const contextResolver = await fixtureContextResolver(document);
    const options = {
      format: "application/n-quads" as const,
      documentLoader: scenarioJsonLdLoader,
      ...(contextResolver && { contextResolver }),
    };
    const quads = await jsonld.toRDF(document as import("jsonld").NodeObject, options);
    const dataset = await parseRdf(quads as unknown as string, "application/n-quads");
    return { dataset, root };
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`, { cause: error });
  }
}

export function loadCase(
  directory: string,
  id: string,
): { profile: DomainProfile; scenario: Scenario } {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error("invalid scenario id");
  const scenario = loadScenario(join(directory, "scenarios", `${id}.json`));
  const profile = loadProfile(join(directory, "profiles", `${scenario.profile}.json`));
  if (scenario.id !== id || scenario.profile !== profile.id)
    throw new Error("profile/scenario id mismatch");
  validateReferences(scenarioProfile(profile, scenario), scenario);
  return { profile, scenario };
}

/** Extend the selected profile for one fixture without changing what other fixtures advertise. */
export function scenarioProfile(profile: DomainProfile, scenario: Scenario): DomainProfile {
  if (!scenario.profileChange) return profile;
  const changed = domainProfileSchema.parse(patch(profile, scenario.profileChange));
  if (changed.id !== profile.id) throw new Error("scenario profile change must preserve the id");
  return changed;
}

export function validateReferences(
  profile: DomainProfile,
  scenario: Scenario,
  options: { readonly pathWorld?: boolean } = {},
): void {
  validateRules(profile.rules.filter((r) => "template" in r));
  // Brief 32: the faulty-gate stand-in may appear only in a vendor-fault branch's change. A
  // path's world (the branch change applied) is checked by runPath instead.
  const misplaced = gateFaultPlacementProblem(
    options.pathWorld ? { ...scenario, gateFault: undefined } : scenario,
  );
  if (misplaced) throw new Error(misplaced);
  const unique = (values: readonly string[], label: string) => {
    if (new Set(values).size !== values.length) throw new Error(`duplicate ${label}`);
  };
  unique(
    scenario.configurations.map((entry) => entry.id),
    "configuration",
  );
  for (const branch of scenario.branches)
    if (branch.onlyUnder && !scenario.configurations.some((entry) => entry.id === branch.onlyUnder))
      throw new Error("branch names an unknown configuration");
  unique(
    scenario.parties.map((p) => p.id),
    "party",
  );
  unique(
    scenario.script.map((s) => s.id),
    "step",
  );
  unique(
    scenario.statements.map((s) => s.id),
    "statement",
  );
  for (const { agent, holder } of scenario.mandateStatusAnswers?.statusKeys ?? []) {
    const held = scenario.parties.find((party) => party.id === holder);
    const named = scenario.parties.find((party) => party.id === agent);
    // The holder answers for the mandate, so it is a party of its own (AU-7, the status key).
    if (named?.runs !== "agent" || held?.runs !== "issuer-only" || held.id === named.actsFor)
      throw new Error("a status key needs an agent and an independent holder");
  }
  if (scenario.branches.some((branch) => branch.id === "main"))
    throw new Error("branch id main is reserved");
  unique(
    scenario.branches.map((b) => b.id),
    "branch",
  );
  unique(
    profile.operations.map((o) => o.id),
    "operation",
  );
  if (profile.personMayRelyOn.length) {
    const steps = [
      ...scenario.script,
      ...scenario.branches.flatMap((b) => {
        const change = b.change as { script?: Scenario["script"] };
        return change.script ?? [];
      }),
    ];
    for (const step of steps) {
      if (!("intent" in step)) continue;
      const intent = step.intent as import("../core/types.js").JsonObject;
      const parameters = intent.parameters as import("../core/types.js").JsonObject | undefined;
      const support = [parameters?.support, parameters?.evidence].flatMap((v) =>
        Array.isArray(v) ? v : [],
      );
      const kinds = profile.actionClaims
        .filter((r) => r.action === intent.action || r.action === intent.operation)
        .flatMap((r) => r.claims);
      const statements = scenario.statements.filter(
        (s) =>
          profile.personMayRelyOn.includes(s.kind) &&
          (kinds.includes(s.kind) ||
            support.includes(s.id) ||
            support.includes(`urn:scenario:${scenario.id}:${s.id}`)),
      );
      const depends = statements.length || kinds.some((k) => profile.personMayRelyOn.includes(k));
      if (!depends) continue;
      const pays = intent.action === "pay";
      const discloses =
        intent.action === "distribute" ||
        (Array.isArray(parameters?.evidence) && parameters.evidence.length > 0);
      const toAuthor =
        statements.length > 0 &&
        statements.every(
          (s) => scenario.parties.find((p) => p.id === s.issuer)?.identity === intent.recipient,
        );
      if (pays || (discloses && !toAuthor))
        throw new Error(
          "personMayRelyOn cannot support payment or disclosure of personal data to a third party",
        );
    }
  }
  const parties = new Map(scenario.parties.map((p) => [p.id, p]));
  const requireParty = (id: string) => {
    if (!parties.has(id)) throw new Error(`unknown party ${id}`);
  };
  if (scenario.carriage) {
    unique(scenario.carriage.parties, "carriage party");
    for (const id of scenario.carriage.parties) {
      requireParty(id);
      if (parties.get(id)?.runs !== "agent")
        throw new Error("a carriage endpoint must be an agent");
    }
  }
  for (const party of scenario.parties) {
    if (party.actsFor) requireParty(party.actsFor);
    if (party.runs === "agent" && (!party.actor || !party.actsFor))
      throw new Error(`agent ${party.id} needs actor and actsFor`);
  }
  for (const [a, b] of scenario.trust.introductions) {
    requireParty(a);
    requireParty(b);
  }
  for (const statement of scenario.statements) requireParty(statement.issuer);
  unique(
    scenario.mandates.map((mandate) => mandate.agent),
    "mandate for agent",
  );
  for (const mandate of scenario.mandates) requireParty(mandate.agent);
  const subjectConsents = scenario.subjectConsents ?? [];
  unique(
    subjectConsents.map((consent) => consent.id),
    "subject consent",
  );
  unique(
    scenario.datasets.map((dataset) => JSON.stringify([dataset.holder, dataset.id])),
    "holder dataset",
  );
  unique(
    scenario.queryGrants.map((grant) => grant.id),
    "query grant",
  );
  for (const consent of subjectConsents) requireParty(consent.signer);
  for (const dataset of scenario.datasets) {
    requireParty(dataset.holder);
    for (const subject of dataset.subjectPins ?? []) requireParty(subject);
  }
  for (const grant of scenario.queryGrants) {
    requireParty(grant.holder);
    requireParty(grant.value.reader);
    if (!scenario.datasets.some((d) => d.holder === grant.holder && d.id === grant.value.dataset))
      throw new Error(`unknown dataset ${grant.value.dataset} for holder ${grant.holder}`);
    if ("consent" in grant.value) {
      const consent = grant.value.consent;
      if (!subjectConsents.some((entry) => entry.id === consent))
        throw new Error(`unknown subject consent ${consent}`);
    }
  }
  const datasetSteps = new Set<string>();
  for (const step of scenario.script) {
    requireParty(step.agent);
    if (step.type === "dataset-query") {
      datasetSteps.add(step.id);
      for (const id of step.coConsents ?? []) {
        if (!subjectConsents.some((consent) => consent.id === id))
          throw new Error(`unknown subject consent ${id} in dataset query ${step.id}`);
      }
    }
    if (step.type === "admit-derived" && step.queryStep && !datasetSteps.has(step.queryStep))
      throw new Error(`unknown earlier dataset query step ${step.queryStep}`);
    if (step.type === "withdraw-subject-consent") {
      const consent = subjectConsents.find((entry) => entry.id === step.consent);
      const holder = scenario.parties.find((party) => party.id === step.holder);
      if (
        !consent ||
        consent.value.holder !== holder?.identity ||
        !scenario.datasets.some(
          (d) => d.holder === step.holder && d.subjectPins?.includes(consent.signer),
        )
      )
        throw new Error(`unknown subject consent ${step.consent} for holder ${step.holder}`);
    }
    if (step.type === "start") {
      requireParty(step.peer);
      if (!profile.operations.some((o) => o.id === step.operation))
        throw new Error(`unknown operation ${step.operation}`);
    }
    if (step.type === "admit")
      for (const id of step.statements)
        if (
          !scenario.statements.some((s) => s.id === id) &&
          !scenario.script.some((s) => s.type === "issue" && s.id === id)
        )
          throw new Error(`unknown statement ${id}`);
  }
  for (const injection of scenario.inject)
    if (!scenario.script.some((s) => s.id === injection.step))
      throw new Error(`unknown injection step ${injection.step}`);
}
