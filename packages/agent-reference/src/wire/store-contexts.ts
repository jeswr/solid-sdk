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

export const STORE_CONTEXT = "https://w3id.org/jeswr/awp/context/store/v1";
export const STORE_CONTEXT_SHA256 =
  "aaf66ff803817027047e6168c1e403ff9ba72666bf507fe594a07b577a638e2c";
export const SCENARIO_CONTEXT = "https://w3id.org/jeswr/awp/context/scenario/v1";
export const SCENARIO_CONTEXT_SHA256 =
  "8f471c4472c2fbefa8d0fc39b6788cf7f681c440bbdbba97291b6b9d68c3a663";

let storeContext: Record<string, unknown> | undefined;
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
    if (iri === STORE_CONTEXT) {
      storeContext ??= readPinnedContext(
        packageText("vocab/context/store-v1.jsonld"),
        STORE_CONTEXT_SHA256,
      );
      return structuredClone(storeContext);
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
