// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
/** readSiteModel: RDF -> the typed SiteModel projection, through the generated model. */
import { createParseScope, type ParseScope } from "@jeswr/model-runtime";
import type { Quad } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";
import { SiteModelError } from "./errors.js";
import siteModel, { entities } from "./generated/model.js";
import { ParameterLists } from "./lists.js";
import { normaliseSchemaTerms, type ParseOptions, parseText, skolemise } from "./rdf.js";
import type {
  CsrfRule,
  CsrfSource,
  CsrfTarget,
  EffectCheck,
  EffectClass,
  Extraction,
  FieldRule,
  Flow,
  FlowStep,
  LoginRoute,
  Operation,
  Parameter,
  Provenance,
  ReadBack,
  RequestTemplate,
  ResponseBinding,
  ResponsePolicy,
  ResponseSignature,
  SessionCheck,
  SiteModel,
} from "./types.js";
import {
  EFFECT_IRI,
  RDF_TYPE,
  SAB_FLOW,
  SAB_IRI_VALUE,
  SAB_OPERATION,
  SAB_SIGNED_IN,
  SAB_SITE_MODEL,
} from "./vocab.js";

type Entities = typeof entities;
type EntityName = keyof Entities;
type DataOf<N extends EntityName> = NonNullable<ReturnType<Entities[N]["parse"]>>;

const EFFECT_BY_IRI = new Map<string, EffectClass>(
  Object.entries(EFFECT_IRI).map(([effect, iri]) => [iri, effect as EffectClass]),
);

class Reader {
  private readonly scope: ParseScope;

  constructor(private readonly dataset: Store) {
    this.scope = createParseScope(dataset);
  }

  node<N extends EntityName>(name: N, iri: string): DataOf<N> {
    const entity = entities[name] as { parse: Entities[N]["parse"] };
    const data = entity.parse(iri, this.dataset, { scope: this.scope });
    if (data === undefined) {
      throw new SiteModelError(
        `<${iri}> is not a valid ${name}: it is untyped, a field is missing or malformed, or its fields don't belong together`,
      );
    }
    this.complete(name, iri, data);
    return data as DataOf<N>;
  }

  /**
   * The generated model leaves out an optional value that it can't use. Here that would lose a
   * part of what the author asked for without a sign, so such a node is refused.
   */
  private complete(name: EntityName, iri: string, data: object): void {
    const subject = DataFactory.namedNode(iri);
    const entity = siteModel.manifest.entities.find((e) => e.name === name);
    const fields = entity && "fields" in entity ? (entity.fields ?? []) : [];
    for (const { name: field, predicate } of fields) {
      // The same value in two graphs is one value.
      const objects = this.dataset.getObjects(subject, DataFactory.namedNode(predicate), null);
      const stated = objects.filter(
        (o) => !(field === "description" && o.termType === "Literal" && o.language),
      ).length;
      // The optional description can be omitted when its only alternatives are translations.
      if (
        field === "description" &&
        stated <= 1 &&
        stated < objects.length &&
        objects.every(
          (o) =>
            o.termType === "Literal" &&
            (o.language || o.datatype.value === "http://www.w3.org/2001/XMLSchema#string"),
        )
      )
        continue;
      const value = (data as Record<string, unknown>)[field];
      const used = Array.isArray(value) ? value.length : value === undefined ? 0 : 1;
      if (used < stated)
        throw new SiteModelError(
          `<${iri}> has a value of <${predicate}> that a ${name} can't have`,
        );
    }
  }

  /** Read linked nodes in schema:position order (unpositioned last, then by IRI). */
  ordered<N extends EntityName>(
    name: N,
    iris: readonly string[] | undefined,
  ): (DataOf<N> & { iri: string })[] {
    const nodes = (iris ?? []).map((iri) => ({ iri, data: this.node(name, iri) }));
    const position = (data: unknown) =>
      (data as { position?: number }).position ?? Number.POSITIVE_INFINITY;
    nodes.sort((a, b) => position(a.data) - position(b.data) || compare(a.iri, b.iri));
    return nodes.map((n) => Object.assign(n.data, { iri: n.iri }));
  }

  hasType(iri: string, type: string): boolean {
    return this.dataset.has(
      DataFactory.quad(
        DataFactory.namedNode(iri),
        DataFactory.namedNode(RDF_TYPE),
        DataFactory.namedNode(type),
      ),
    );
  }

  parameter(data: DataOf<"Parameter"> & { iri: string }): Parameter {
    const lists = new ParameterLists(data.iri, this.dataset, DataFactory);
    const options = lists.options;
    return {
      name: data.name,
      path: lists.valuePath,
      range: data.range,
      required: data.required,
      location: data.location,
      ...(data.description === undefined ? {} : { description: data.description }),
      ...(options === undefined ? {} : { options }),
      ...(data.example === undefined ? {} : { example: data.example }),
      ...(data.default === undefined ? {} : { default: data.default }),
    };
  }

  pairs(iris: readonly string[] | undefined): Record<string, string> {
    const record: Record<string, string> = {};
    for (const pair of this.ordered("PropertyValue", iris)) {
      if (Object.hasOwn(record, pair.name)) {
        throw new SiteModelError(`<${pair.iri}> repeats the name "${pair.name}"`);
      }
      record[pair.name] = pair.propertyValue;
    }
    return record;
  }

  request(iri: string): RequestTemplate {
    const data = this.node("EntryPoint", iri);
    const headers = data.headers?.length ? this.pairs(data.headers) : undefined;
    return {
      method: data.method,
      urlTemplate: data.urlTemplate,
      ...(data.contentType === undefined ? {} : { contentType: data.contentType }),
      ...(data.bodyTemplate === undefined ? {} : { bodyTemplate: data.bodyTemplate }),
      ...(headers === undefined ? {} : { headers }),
    };
  }

  csrfSource(iri: string): CsrfSource {
    const s = this.node("CsrfSource", iri);
    // The generated model has checked that the fields of the kind are there (sh:xone), and
    // node() that each of them has a usable value.
    switch (s.kind) {
      case "cookie":
        return { kind: "cookie", name: s.name as string };
      case "html":
        return {
          kind: "html",
          urlTemplate: s.urlTemplate as string,
          selector: s.selector as string,
          attribute: s.attribute as string,
        };
      case "json":
        return {
          kind: "json",
          urlTemplate: s.urlTemplate as string,
          pointer: s.pointer as string,
        };
      default:
        return {
          kind: "meta",
          urlTemplate: s.urlTemplate as string,
          name: s.name as string,
        };
    }
  }

  csrf(iris: readonly string[] | undefined): CsrfRule[] | undefined {
    if (!iris?.length) return undefined;
    return this.ordered("CsrfRule", iris).map((rule) => {
      const target = this.node("CsrfTarget", rule.target);
      return {
        source: this.csrfSource(rule.source),
        target: { kind: target.kind, name: target.name } as CsrfTarget,
      };
    });
  }

  extraction(iri: string): Extraction {
    const data = this.node("Extraction", iri);
    const fields = this.ordered("FieldRule", data.fields).map(
      (f): FieldRule => ({
        property: f.property,
        path: f.path,
        ...(f.attribute === undefined ? {} : { attribute: f.attribute }),
        ...(f.valueDatatype === undefined
          ? {}
          : { datatype: f.valueDatatype === SAB_IRI_VALUE ? "iri" : f.valueDatatype }),
        ...(f.untrusted === undefined ? {} : { untrusted: f.untrusted }),
      }),
    );
    return {
      format: data.format,
      ...(data.itemPath === undefined ? {} : { itemPath: data.itemPath }),
      ...(data.totalPath === undefined ? {} : { totalPath: data.totalPath }),
      itemType: data.itemType,
      ...(data.idField === undefined ? {} : { idField: data.idField }),
      fields,
    };
  }

  /** The bindings of a read; `kinds` are the ones its place in the model allows. */
  bindings<K extends "identity" | "input" | "value">(
    iris: readonly string[] | undefined,
    kinds: readonly K[],
  ): Record<string, Extract<ResponseBinding, Record<K, unknown>>> {
    const record: Record<string, ResponseBinding> = {};
    for (const iri of [...(iris ?? [])].sort(compare)) {
      const { name, kind, bound } = this.node("ResponseBinding", iri);
      if (Object.hasOwn(record, name))
        throw new SiteModelError(`<${iri}> repeats the name "${name}"`);
      if (!(kinds as readonly string[]).includes(kind))
        throw new SiteModelError(`<${iri}> can't be a binding of kind ${kind} here`);
      Object.defineProperty(record, name, {
        value: kind === "identity" ? { identity: true } : { [kind]: bound },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return record as Record<string, Extract<ResponseBinding, Record<K, unknown>>>;
  }

  signature(iri: string): ResponseSignature {
    const { status, contentType, structure } = this.node("ResponseSignature", iri);
    return { status, contentType, structure };
  }

  readBack(iri: string): ReadBack {
    const data = this.node("ReadBack", iri);
    return {
      operation: data.operation,
      bind: this.bindings(data.bindings, ["identity", "input", "value"]),
      identityPattern: data.identityPattern,
      ...(data.identityAliases?.length
        ? { identityAliases: [...data.identityAliases].sort(compare) }
        : {}),
    };
  }

  sessionCheck(iri: string): SessionCheck {
    const data = this.node("SessionCheck", iri);
    const refusal = this.node("Refusal", data.refusal);
    const verified = this.ordered("VerifiedRoute", refusal.verifiedRoutes).map(
      ({ route, url, requested, via }) => ({
        route,
        url,
        ...(requested === undefined ? {} : { requested }),
        ...(via === undefined ? {} : { via }),
      }),
    );
    return {
      operation: data.operation,
      bind: this.bindings(data.bindings, ["value"]),
      signature: this.signature(data.signature),
      anonymous: {
        refusal: refusal.kind,
        loginRoutes: [...(refusal.loginRoutes ?? [])].sort(compare),
        ...(refusal.route === undefined ? {} : { route: refusal.route }),
        ...(verified.length ? { verifiedRoutes: verified } : {}),
      },
    };
  }

  effectCheck(iri: string): EffectCheck {
    const data = this.node("EffectCheck", iri);
    const changes = this.ordered("InputChange", data.changes).map((change) => {
      const { input, property, mode, prefix, suffix, scale } = change;
      const format =
        prefix !== undefined && suffix !== undefined && scale !== undefined
          ? { prefix, suffix, scale }
          : undefined;
      return {
        input,
        property,
        ...(mode === undefined ? {} : { mode }),
        ...(format === undefined ? {} : { format }),
      };
    });
    const constants = this.ordered("ConstantChange", data.constantChanges).map(
      ({ name, sent, property }) => ({ name, value: sent, property }),
    );
    const scope = this.ordered("ScopeConstant", data.scopeConstants).map(
      ({ location, name, sent }) => ({ location, name, value: sent }),
    );
    const notFound = data.notFound === undefined ? undefined : this.signature(data.notFound);
    if (notFound && notFound.status !== 404 && notFound.status !== 410)
      throw new SiteModelError(`<${data.notFound}> of a missing item needs status 404 or 410`);
    return {
      operation: data.operation,
      bind: this.bindings(data.bindings, ["input", "value"]),
      identityInput: data.identityInput,
      identityPattern: data.identityPattern,
      ...(data.identityAliases?.length
        ? { identityAliases: [...data.identityAliases].sort(compare) }
        : {}),
      changes,
      ...(data.displaySlug === undefined ? {} : { displaySlug: data.displaySlug }),
      ...(notFound === undefined
        ? {}
        : { notFound: notFound as NonNullable<EffectCheck["notFound"]> }),
      ...(data.sessionCheck === undefined
        ? {}
        : { liveness: this.sessionCheck(data.sessionCheck) }),
      ...(scope.length ? { scopeConstants: scope } : {}),
      ...(constants.length ? { constantChanges: constants } : {}),
    };
  }

  success(iri: string): NonNullable<ResponsePolicy["success"]> {
    const { format, path, attribute, expected } = this.node("SuccessMarker", iri);
    if (format === "html")
      return {
        format,
        selector: path,
        ...(attribute === undefined ? {} : { attribute }),
        ...(expected === undefined ? {} : { value: expected }),
      };
    return { format, path, value: expected as string };
  }

  responsePolicy(iri: string): ResponsePolicy {
    const data = this.node("ResponsePolicy", iri);
    const evidence =
      data.inputEvidence === undefined ? undefined : this.node("InputEvidence", data.inputEvidence);
    return {
      createdLocationPattern: data.createdLocation,
      ...(data.errorLocations?.length
        ? { errorLocationPatterns: [...data.errorLocations].sort(compare) }
        : {}),
      ...(data.completionOnly === undefined ? {} : { completionOnly: data.completionOnly }),
      ...(evidence === undefined
        ? {}
        : { inputEvidence: { input: evidence.input, property: evidence.property } }),
      ...(data.redirectCount === undefined ? {} : { redirectCount: data.redirectCount }),
      ...(data.finalStatus === undefined ? {} : { finalStatus: data.finalStatus }),
      ...(data.extraction === undefined ? {} : { extraction: this.extraction(data.extraction) }),
      ...(data.readBack === undefined ? {} : { readBack: this.readBack(data.readBack) }),
      ...(data.effectCheck === undefined
        ? {}
        : { verification: this.effectCheck(data.effectCheck) }),
      ...(data.successMarker === undefined ? {} : { success: this.success(data.successMarker) }),
    };
  }

  operation(iri: string): Operation {
    const data = this.node("Operation", iri);
    const csrf = this.csrf(data.csrf);
    return {
      id: iri,
      actionType: data.actionType,
      label: data.label,
      ...(data.description === undefined ? {} : { description: data.description }),
      inputs: this.ordered("Parameter", data.inputs).map((p) => this.parameter(p)),
      request: this.request(data.request),
      session: data.session === SAB_SIGNED_IN ? "signed-in" : "none",
      ...(csrf === undefined ? {} : { csrf }),
      effect: effect(data.effect),
      ...(data.extraction === undefined ? {} : { extraction: this.extraction(data.extraction) }),
      ...(data.writeResponse === undefined
        ? {}
        : { writeResponse: this.responsePolicy(data.writeResponse) }),
      ...(data.returnsShape === undefined ? {} : { returnsShape: data.returnsShape }),
      provenance: provenance(data),
    };
  }

  flow(iri: string): Flow {
    const data = this.node("Flow", iri);
    return {
      id: iri,
      actionType: data.actionType,
      label: data.label,
      ...(data.description === undefined ? {} : { description: data.description }),
      inputs: this.ordered("Parameter", data.inputs).map((p) => this.parameter(p)),
      steps: this.ordered("FlowStep", data.steps).map(
        (step): FlowStep => ({ operation: step.operation, bind: this.pairs(step.bindings) }),
      ),
      effect: effect(data.effect),
      provenance: provenance(data),
    };
  }

  login(iris: readonly string[] | undefined): LoginRoute[] | undefined {
    if (!iris?.length) return undefined;
    return this.ordered("LoginRoute", iris).map((route): LoginRoute => {
      const refresh =
        route.refresh === undefined ? undefined : this.node("RefreshRule", route.refresh);
      const cookies = route.sessionCookies?.length
        ? [...route.sessionCookies].sort(compare)
        : undefined;
      return {
        method: route.method,
        ...(route.operation === undefined ? {} : { operation: route.operation }),
        ...(cookies === undefined ? {} : { sessionCookies: cookies }),
        ...(route.probeUrl === undefined ? {} : { probeUrl: route.probeUrl }),
        ...(refresh === undefined
          ? {}
          : {
              refresh: {
                urlTemplate: refresh.urlTemplate,
                tokenPointer: refresh.tokenPointer,
                ...(refresh.expiresInPointer === undefined
                  ? {}
                  : { expiresInPointer: refresh.expiresInPointer }),
              },
            }),
      };
    });
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function effect(iri: string): EffectClass {
  return EFFECT_BY_IRI.get(iri) as EffectClass;
}

function provenance(data: DataOf<"Operation"> | DataOf<"Flow">): Provenance {
  return {
    derivedFrom: [...(data.derivedFrom ?? [])].sort(compare),
    learnedAt: data.learnedAt.toISOString(),
    method: data.method,
    confidence: data.confidence,
    ...(data.lastVerified === undefined ? {} : { lastVerified: data.lastVerified.toISOString() }),
    ...(data.successes === undefined ? {} : { successes: data.successes }),
    ...(data.attempts === undefined ? {} : { attempts: data.attempts }),
  };
}

/** The position of an action among the model's actions (unpositioned last, then by IRI). */
function sortActions(
  reader: Reader,
  iris: readonly string[],
  type: "Operation" | "Flow",
): string[] {
  const position = (iri: string) => reader.node(type, iri).position ?? Number.POSITIVE_INFINITY;
  return [...iris].sort((a, b) => position(a) - position(b) || compare(a, b));
}

/**
 * Read a site model from Turtle-family text (default `text/turtle`; `application/ld+json`
 * accepts the JSON-LD subset of parseActionRequest) or from quads. The document must hold
 * exactly one sab:SiteModel. Blank nodes are replaced by `urn:x-site-model:genid:` IRIs
 * and `http://schema.org/` IRIs are normalised to https.
 */
export function readSiteModel(input: string | Quad[], options: ParseOptions = {}): SiteModel {
  const quads = typeof input === "string" ? parseText(input, options, "site model") : input;
  const dataset = skolemise(normaliseSchemaTerms(quads));
  const models = dataset
    .getSubjects(DataFactory.namedNode(RDF_TYPE), DataFactory.namedNode(SAB_SITE_MODEL), null)
    .map((term) => term.value);
  if (models.length !== 1) {
    throw new SiteModelError(`expected exactly one sab:SiteModel, found ${models.length}`);
  }
  const id = models[0] as string;
  const reader = new Reader(dataset);
  const model = reader.node("SiteModel", id);
  const actions = model.actions ?? [];
  const operations = actions.filter((iri) => reader.hasType(iri, SAB_OPERATION));
  const flows = actions.filter((iri) => reader.hasType(iri, SAB_FLOW));
  const untyped = actions.find((iri) => !operations.includes(iri) && !flows.includes(iri));
  if (untyped !== undefined) {
    throw new SiteModelError(`action <${untyped}> is neither a sab:Operation nor a sab:Flow`);
  }
  const login = reader.login(model.loginRoutes);
  return {
    id,
    site: model.site,
    version: model.version,
    generatedAt: model.generatedAt.toISOString(),
    operations: sortActions(reader, operations, "Operation").map((iri) => reader.operation(iri)),
    flows: sortActions(reader, flows, "Flow").map((iri) => reader.flow(iri)),
    ...(login === undefined ? {} : { login }),
  };
}
