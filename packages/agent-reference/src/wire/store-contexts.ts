// AUTHORED-BY Claude Opus 5.5 (store/v1.1)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29l)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
import type { DocumentLoader } from "@jeswr/fetch-rdf";
import { packageText } from "../platform/index.js";
import {
  bundledContext,
  DocumentError,
  ODRL_CONTEXT,
  readPinnedContext,
  VC_CONTEXT,
} from "./contexts.js";

/**
 * store/v1 is immutable: views written before gate attribution cite it and must read the
 * same. store/v1.1 imports it and adds the attribution terms, each under one key; awp's
 * recordAction is `recordActionId` because v1 protects `recordAction` (odrl:action).
 */
export const STORE_CONTEXT_V1 = "https://w3id.org/jeswr/awp/context/store/v1";
export const STORE_CONTEXT_V1_SHA256 =
  "aaf66ff803817027047e6168c1e403ff9ba72666bf507fe594a07b577a638e2c";
/** The context new store views are written with. */
export const STORE_CONTEXT = "https://w3id.org/jeswr/awp/context/store/v1.1";
export const STORE_CONTEXT_SHA256 =
  "2bf9325ca8073f70b20dc0a340442c4e45ff9afded63f72871ddff08c5a52df8";
export const REJECTION_CONTEXT = "https://w3id.org/jeswr/awp/context/store/v1.2";
export const REJECTION_CONTEXT_SHA256 =
  "35d6777b0d9576bf507e588aa0e3c5fdcd52a6a6e0ed1aeb1b62f704d1657fc1";
export const RELEASE_CONTEXT = "https://w3id.org/jeswr/awp/context/store/v1.3";
export const RELEASE_CONTEXT_SHA256 =
  "a085a970b26ffd61d7495fba56d23a8f172b67a9a69a12dd76f57dd277ce82a7";
export const SCENARIO_CONTEXT = "https://w3id.org/jeswr/awp/context/scenario/v1";
export const SCENARIO_CONTEXT_SHA256 =
  "04823069ba6492048875fdfa061c486822f4bcc0e4c83937ad72bc6a025e3d72";

const storeContexts = new Map<string, Record<string, unknown>>();
// packageText takes literal names so the embed list includes every context.
const STORE_FILES = new Map<string, readonly [() => string, string]>([
  [STORE_CONTEXT_V1, [() => packageText("vocab/context/store-v1.jsonld"), STORE_CONTEXT_V1_SHA256]],
  [STORE_CONTEXT, [() => packageText("vocab/context/store-v1.1.jsonld"), STORE_CONTEXT_SHA256]],
  [
    REJECTION_CONTEXT,
    [() => packageText("vocab/context/store-v1.2.jsonld"), REJECTION_CONTEXT_SHA256],
  ],
  [RELEASE_CONTEXT, [() => packageText("vocab/context/store-v1.3.jsonld"), RELEASE_CONTEXT_SHA256]],
]);
let scenario: Record<string, unknown> | undefined;

export function scenarioContext(iri: string): Record<string, unknown> {
  if (iri === SCENARIO_CONTEXT) {
    scenario ??= readPinnedContext(
      packageText("vocab/context/scenario-v1.jsonld"),
      SCENARIO_CONTEXT_SHA256,
    );
    return structuredClone(scenario);
  }
  if (iri === ODRL_CONTEXT || iri === VC_CONTEXT) return bundledContext(iri);
  throw new DocumentError("context-not-accepted");
}

export const scenarioDocumentLoader: DocumentLoader = {
  async load(iri) {
    return scenarioContext(iri);
  },
};

export async function scenarioJsonLdLoader(iri: string) {
  return {
    documentUrl: iri,
    document: (await scenarioDocumentLoader.load(iri)) as import("jsonld").NodeObject,
  };
}

export const storeDocumentLoader: DocumentLoader = {
  async load(iri) {
    const pinned = STORE_FILES.get(iri);
    if (pinned) {
      const [read, hash] = pinned;
      const context = storeContexts.get(iri) ?? readPinnedContext(read(), hash);
      storeContexts.set(iri, context);
      return structuredClone(context);
    }
    if (iri === ODRL_CONTEXT || iri === VC_CONTEXT) return bundledContext(iri);
    throw new DocumentError("context-not-accepted");
  },
};

export async function storeJsonLdLoader(iri: string) {
  return {
    documentUrl: iri,
    document: (await storeDocumentLoader.load(iri)) as import("jsonld").NodeObject,
  };
}
