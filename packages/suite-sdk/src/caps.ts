// AUTHORED-BY Claude Fable 5.2
import type { Feature, Features } from "@jeswr/storage-capabilities";

/** Boolean view of a storage's tri-state `Features`. Unknown is always false (fail closed). */
export interface SuiteCaps {
  protocol: "solid" | "lws";
  /** The access-control model, or "none" unless it is known to be available. */
  accessControl: "wac" | "acp" | "odrl-grants" | "none";
  realtimeCollab: boolean;
  liveUpdates: boolean;
  serverSearch: boolean;
  accessRequests: boolean;
  versioning: boolean;
  trash: boolean;
  /** Always false: no storage advertises a quota service. */
  quota: boolean;
  /** Native move. False means storage-client emulates it with copy and delete. */
  move: boolean;
  resumableUploads: boolean;
  publicLinks: boolean;
  authenticatedAgentGrants: boolean;
  grantExpiry: boolean;
  grantPurpose: boolean;
  notifyAgents: boolean;
  typeIndex: boolean;
  selfRegistration: boolean;
  patchMediaTypes: string[];
}

/** Facts about the session that are not storage features. */
export interface SuiteCapsContext {
  /** The active identity's profile names an `ldp:inbox` (Solid access requests through LDN). */
  hasInbox?: boolean;
  /** The configured provider can create accounts; a provider property, not a storage one. */
  selfRegistration?: boolean;
}

const available = (feature: Feature<unknown>): boolean => feature.state === "available";

/** Pure derivation of the capability flags the suite UI gates on (00-sdk-assumptions §3). */
export function deriveSuiteCaps(features: Features, context: SuiteCapsContext = {}): SuiteCaps {
  const solid = features.protocol === "solid";
  const model = available(features.accessControl) ? features.accessControl.detail.model : "none";
  const acl = model === "wac" || model === "acp";
  const odrl = model === "odrl-grants";
  return {
    protocol: features.protocol,
    accessControl: model,
    realtimeCollab: available(features.realtimeCollab),
    liveUpdates: available(features.liveUpdates),
    serverSearch: available(features.serverSearch),
    accessRequests: available(features.accessRequests) || (solid && context.hasInbox === true),
    versioning: available(features.versioning),
    trash: available(features.trash),
    quota: false,
    move: available(features.move) && features.move.detail.native === true,
    resumableUploads: available(features.resumableUploads),
    publicLinks: acl,
    authenticatedAgentGrants: acl,
    grantExpiry: odrl,
    grantPurpose: odrl,
    notifyAgents: solid,
    typeIndex: available(features.typeIndex),
    selfRegistration: context.selfRegistration === true,
    patchMediaTypes: available(features.patch)
      ? [...new Set(Object.values(features.patch.detail.formats).flat())]
      : [],
  };
}
