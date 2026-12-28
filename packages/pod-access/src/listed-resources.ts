// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { isWithinPodRoot } from "@jeswr/guarded-fetch";
import { containedResources } from "@jeswr/ldp-container";
import type { Resource } from "@solid/object";

/** Typed members of the requested folder that can be opened within it. */
export function listedResources(dataset: DatasetCore, folder: string): Resource[] {
  return containedResources(dataset, folder).filter(
    (member) =>
      member.termType === "NamedNode" && isWithinPodRoot(folder, member.id, { allowRoot: false }),
  );
}
