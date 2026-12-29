// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
import type { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import { type OwnListEntry, TrustResolver } from "@jeswr/agent-reference/trust/resolver";
import type { Iri } from "../core/types.js";

export * from "@jeswr/agent-reference/mechanisms/trust";

/** The pilot operator's introductions are accepted in the active role's operation scope. */
export function pilotTrustResolver(
  trust: TrustStore,
  principal: string,
  tasks: readonly Iri[],
  additional: readonly OwnListEntry[] = [],
) {
  const parties = new Set(
    trust.data.keys.flatMap((key) =>
      key.role === "actor" ? [key.subject, ...(key.party ? [key.party] : [])] : [],
    ),
  );
  return new TrustResolver({
    principal,
    trust,
    ownList: [...additional, ...Array.from(parties, (party) => ({ party, tasks }))],
    name: String,
  });
}
