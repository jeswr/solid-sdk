// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Read-only port of PM type-index.ts. Index bootstrap/registration belongs to the later SDK.
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { solidOsInstances } from "@jeswr/pod-type-index";
import { isAuxiliaryResource } from "@jeswr/storage-client";
import { canonicalize, NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DiscoveryBudget, type DiscoveryBudgetOptions } from "./discovery-budget";
import { inStorage, subjectOf } from "./rdf";

export interface RegisteredLocation {
  forClass: string;
  instance?: string;
  container?: string;
}

/** Preserve both location forms and every valid sibling of malformed foreign values. */
export function registrationsFrom(dataset: DatasetCore): RegisteredLocation[] {
  const subjects = new Map<string, import("@rdfjs/types").Term>();
  for (const quad of dataset)
    subjects.set(`${quad.subject.termType}:${quad.subject.value}`, quad.subject);
  const locations: RegisteredLocation[] = [];
  for (const term of subjects.values()) {
    const node = subjectOf(dataset, term);
    if (!node.types.includes(`${NS.SOLID}TypeRegistration`)) continue;
    for (const forClass of node.iris(`${NS.SOLID}forClass`)) {
      for (const instance of node.iris(`${NS.SOLID}instance`))
        locations.push({ forClass: canonicalize(forClass), instance });
      for (const container of node.iris(`${NS.SOLID}instanceContainer`))
        locations.push({ forClass: canonicalize(forClass), container });
    }
  }
  return locations;
}

export interface DiscoveryFailure {
  url: string;
  error: unknown;
}

/** Read profile and preferences index links once each within the shared discovery budget. */
export async function readTypeIndexes(
  fetch: typeof globalThis.fetch,
  webId: string,
  profile: DatasetCore,
  storage: string,
  options: DiscoveryBudgetOptions & {
    /** Successful index reads, including the preferences documents needed to discover them. */
    onIndex?: (
      url: string,
      locations: readonly RegisteredLocation[],
      via: readonly string[],
    ) => void;
  } = {},
): Promise<{ locations: RegisteredLocation[]; failures: DiscoveryFailure[]; truncated: boolean }> {
  const budget = options.budget ?? new DiscoveryBudget(options);
  type Kind = "index" | "preferences" | "profile";
  const pending: { url: string; kind: Kind; via: string[] }[] = [];
  const seen = new Set([webId.replace(/#.*/, "")]);
  const collect = (dataset: DatasetCore, via: string[], preferences: boolean) => {
    const node = subjectOf(dataset, webId);
    const queue = (predicate: string, kind: Kind) => {
      for (const iri of node.iris(predicate)) {
        const url = iri.replace(/#.*/, "");
        if (seen.has(url)) continue;
        seen.add(url);
        pending.push({ url, kind, via });
      }
    };
    queue(`${NS.SOLID}publicTypeIndex`, "index");
    queue(`${NS.SOLID}privateTypeIndex`, "index");
    if (!preferences) {
      queue(`${NS.PIM}preferencesFile`, "preferences");
      queue(`${NS.RDFS}seeAlso`, "profile");
      queue(`${NS.FOAF}isPrimaryTopicOf`, "profile");
    }
  };
  collect(profile, [], false);
  const allowed = (url: string) => inStorage(url, storage) && !isAuxiliaryResource(url);
  const locations: RegisteredLocation[] = [];
  const failures: DiscoveryFailure[] = [];
  const read = budget.readAhead(fetch);
  for (const [index, { url, kind, via }] of pending.entries()) {
    try {
      if (!allowed(url)) throw new TypeError("Home cannot open this link in the selected storage.");
      const resource = await read(url, () =>
        pending
          .slice(index + 1)
          .map((next) => next.url)
          .filter(allowed),
      );
      if (!resource) break;
      const { dataset } = resource;
      if (kind !== "index") {
        collect(dataset, [...via, url], kind === "preferences");
      } else {
        const registered = registrationsFrom(dataset);
        for (const { forClass, instance } of solidOsInstances(dataset, url)) {
          if (allowed(instance)) registered.push({ forClass, instance });
        }
        options.onIndex?.(url, registered, via);
        locations.push(...registered);
      }
    } catch (error) {
      budget.throwIfCancelled();
      failures.push({ url, error });
    }
  }
  return { locations, failures, truncated: budget.truncated };
}
