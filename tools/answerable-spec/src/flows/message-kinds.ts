// AUTHORED-BY Codex GPT-6
import type { Store } from "n3";
import { ANS, AWP, NS } from "../names.ts";
import { nodeOf } from "./graph.ts";

/** BL-14 lists just these request kinds. The mortgage variant inherits them (MG-5). */
export function permitsPublicRequest(configuration?: string, kind?: string): boolean {
  return (
    (configuration === `${NS}config/public-read/0.1` ||
      configuration === `${NS}config/public-read-mortgage/0.1`) &&
    (kind === `${AWP}kind/describe` || kind === `${AWP}kind/invoke`)
  );
}

/** Only a proposed flow without a configuration chooses its own profiles. */
export function domainKinds(data: Store, flow: string): Set<string> {
  const node = nodeOf(data, flow);
  const configuration = node.node("configuration");
  const profiles = configuration ? configuration.nodes("selects") : node.nodes("assumesProfile");
  return new Set(
    profiles.flatMap((profile) => profile.nodes("addsKind").map((kind) => kind.value)),
  );
}

export function isDomainKind(data: Store, kind: string): boolean {
  return !kind.startsWith(`${AWP}kind/`) || data.countQuads(null, `${ANS}addsKind`, kind, null) > 0;
}
