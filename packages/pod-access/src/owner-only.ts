// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.6

import type { DatasetCore } from "@rdfjs/types";
import { Policy } from "@solid/object";
import { DataFactory } from "n3";
import { fromAbove, publicFromAbove, type SignedInAbove } from "./above.js";
import {
  containersAbove,
  type DetectedAccessControl,
  detect,
  detectAccessControl,
  hasWacEvidence,
  isOwnerOnlyConflictError,
  loadAccessDocument,
  locate,
  type OwnerOnlySweep,
  ownerOnlyConflict,
  readAhead,
  shared,
  shownDialect,
  shownModel,
  walkReads,
  withSignal,
} from "./access-detect.js";

export type { OwnerOnlySweep } from "./access-detect.js";

import { assertNotWider } from "./policy.js";
import { ACL, ACP, modeIri, parent, RDF, RdfNode, safeIri } from "./rdf.js";
import { scoped } from "./roles/http.js";
import { readAcp } from "./systems/acp.js";
import { readWac } from "./systems/wac.js";
import type {
  AccessClientOptions,
  AccessMode,
  EffectivePolicy,
  Grant,
  Mode,
  Subject,
} from "./types.js";

/** Uses the same storage and independently established ACP dialect as createAccessClient. */
export interface OwnerOnlyOptions extends Pick<AccessClientOptions, "storage" | "acpDialect"> {
  url: string;
  ownerWebId: string;
  /**
   * The access-control model, when the caller knows it. It wins over unknown or absent
   * `storage.features.accessControl`. If it contradicts discovered features that name the other
   * model, or what the access document (or its link relation) shows, `checkOwnerOnly` throws
   * {@link OwnerOnlyConflict} instead of choosing a side. A WAC `private: true` verdict
   * additionally needs WAC evidence on the resource's HEAD (see `hasWacEvidence`; refusal
   * `no-wac-evidence` otherwise); non-owner grants are reported regardless. Use `checkOwnerOnlyAuto`
   * to have the model and dialect determined from the pod itself.
   */
  accessModel?: "wac" | "acp" | undefined;
  /**
   * Judge what a resource created directly in the container `url` would inherit, instead of
   * `url` itself: rules that apply to the container alone (WAC `acl:accessTo` without
   * `acl:default`, ACP `acp:accessControl`) are left out. Many servers make a new pod's root
   * listing public this way while everything made inside it stays private. `private: true` then
   * says nothing about `url` or anything already in it, and a server may hold an access document
   * for the new resource, so check the resource itself once it exists and before filling it.
   * Control over the container alone does count, because its holder can change what is passed on.
   * Under reactive authentication a public container's own HEAD shows only the anonymous view, so
   * here WAC-Allow on the access document that decides is accepted as WAC evidence too.
   */
  forNewMember?: boolean | undefined;
  /**
   * Cancels the walk: every HEAD and access-document read carries it, and once it aborts the
   * check rejects with its reason, even when a request ignores it. Without a signal the walk is
   * bounded in count (64 resources, 1 MiB per access document) but not in time.
   */
  signal?: AbortSignal | undefined;
  /** Shares requests between the checks of one sweep. See {@link createOwnerOnlySweep}. */
  sweep?: OwnerOnlySweep | undefined;
  /**
   * A fetch without anyone's credentials (default: `globalThis.fetch`), used only on a CSS-dialect
   * ACP pod below its server's root. There the rules of the folders above the pod reach into it,
   * and the owner cannot read them, so a `private: true` verdict also needs one HEAD of a name
   * that does not exist in the pod to be refused to the public. By itself that cannot show a rule
   * above the pod for signed-in people: pass `signedInAbove` as well. Neither can show a rule for
   * one other person, app or issuer, or one that lets others write but not read: only the
   * server's operator can write those.
   */
  publicFetch?: typeof globalThis.fetch | undefined;
  /**
   * Asks for a name beside the pod as the signed-in owner, on the same pods as `publicFetch`: pass
   * `(root, signal) => auth.accessAboveStorage?.(root, { signal })` with a pod-auth session (a
   * session's own `fetch` sends no credentials there, so it would always look closed). It finds a
   * rule above the pod that lets every signed-in account read the pod, which the public's request
   * does not. With it, `private: true` also needs the answer `"closed"`; anything else, a rejection
   * included, is a refusal with reason `"unknown"`. WITHOUT it such a pod can still be reported
   * `private: true` although every account on its server can read it.
   */
  signedInAbove?: SignedInAbove | undefined;
}

/**
 * Let several `checkOwnerOnly` or `checkOwnerOnlyAuto` calls that belong to one observation, such
 * as checking every item of a listing, read each shared ancestor and access document once instead
 * of once per item. A verdict can then rest on a policy as old as the sweep's first read, so make
 * a new sweep for each listing, use it only with the same storage, and never keep one for a later
 * check. A check that guards a write never shares another check's sweep. Failed reads are not
 * kept: the next check asks again. Checks already waiting for the same read share its failure,
 * including another check's abort, as a refusal.
 */
export function createOwnerOnlySweep(): OwnerOnlySweep {
  return walkReads();
}

/** Deliberately excludes policy text, identifiers and transport error messages. */
export interface OwnerOnlyReason {
  subject: "public" | "authenticated" | "agent" | "group" | "origin/client-scoped" | "unknown";
  modes: AccessMode[];
  reason:
    | "non-owner"
    | "unknown"
    | "unrepresentable"
    | "unsupported-model"
    | "not-storage-root"
    | "undecided"
    | "no-wac-evidence";
}

export type OwnerOnlyResult = { private: true } | { private: false; reasons: OwnerOnlyReason[] };

const PIM_STORAGE = "http://www.w3.org/ns/pim/space#Storage";
const TARGETS = [`${ACL}accessTo`, `${ACL}default`, `${ACP}resource`];

function refused(reason: OwnerOnlyReason["reason"]): OwnerOnlyResult {
  return { private: false, reasons: [{ subject: "unknown", modes: [], reason }] };
}

/** URL normalisation plus decoding of percent-escaped unreserved characters (`%2E` is `.`). */
function canonicalIri(value: string): string {
  return new URL(value).href.replace(/%([0-9a-f]{2})/gi, (match, hex: string) => {
    const character = String.fromCharCode(Number.parseInt(hex, 16));
    return /[A-Za-z0-9\-._~]/.test(character) ? character : match.toUpperCase();
  });
}

// The neutral readers intentionally omit unknown modes and some inactive constructs for
// migration. A privacy assertion must refuse those omissions, including untyped WAC rules.
function policy(
  dataset: DatasetCore,
  resource: string,
  endpoint: string,
  model: "wac" | "acp",
  dialect: "css" | "ess",
): EffectivePolicy {
  const allowed = (["read", "append", "write", "control"] as const).map((mode) => modeIri(mode));
  const canonical = canonicalIri(resource);
  for (const q of dataset) {
    if (q.graph.termType !== "DefaultGraph") throw new TypeError("Named access graph");
    for (const term of [q.subject, q.predicate, q.object]) {
      if (term.termType === "NamedNode") safeIri(term.value);
    }
    const other = model === "wac" ? ACP : ACL;
    if (
      q.predicate.value.startsWith(other) ||
      (q.predicate.value === `${RDF}type` && q.object.value.startsWith(other))
    )
      throw new TypeError("Mixed access models");
    // The readers compare targets as exact strings, but a server may normalise them. A target
    // that names this resource only after URL normalisation could hide an effective grant.
    if (
      TARGETS.includes(q.predicate.value) &&
      q.object.value !== resource &&
      canonicalIri(q.object.value) === canonical
    )
      throw new TypeError("Non-canonical access target");
    if ([`${ACL}mode`, `${ACP}allow`, `${ACP}deny`].includes(q.predicate.value)) {
      if (q.object.termType !== "NamedNode" || !allowed.includes(q.object.value))
        throw new TypeError("Unrepresentable access mode");
    }
    if (model === "wac" && q.predicate.value.startsWith(ACL)) {
      const node = new RdfNode(q.subject, dataset, DataFactory);
      if (!node.iris(`${RDF}type`).includes(`${ACL}Authorization`))
        throw new TypeError("Unplaced WAC rule");
    }
    if (q.predicate.value === `${ACP}allow`) {
      const p = new Policy(q.subject, dataset, DataFactory);
      if (!p.allOf.size && !p.anyOf.size) throw new TypeError("Unrepresented ACP matcher");
    }
  }
  if (model === "wac") {
    // Validate the closed grammar, then retain origin conditions for diagnostics.
    readWac(dataset, resource, endpoint, "css", true);
    return readWac(dataset, resource, endpoint, "css");
  }
  let omitted = false;
  const result = readAcp(dataset, resource, endpoint, dialect, true, () => {
    omitted = true;
  });
  if (omitted) throw new TypeError("Unrepresented ACP grant");
  return result;
}

function subjectKind(clause: Subject[]): OwnerOnlyReason["subject"] {
  if (clause.some((s) => ["origin", "client", "issuer", "vc"].includes(s.kind)))
    return "origin/client-scoped";
  const subject = clause[0];
  if (subject && ["public", "authenticated", "agent", "group"].includes(subject.kind))
    return subject.kind as OwnerOnlyReason["subject"];
  return "unknown";
}

/** What `checkOwnerOnlyAuto` determined, plus the documents its answer rests on. */
export type OwnerOnlyAutoResult = OwnerOnlyResult & {
  /** The model (and, for ACP, dialect) detected from the pod itself. */
  detected: DetectedAccessControl;
  /**
   * The access document that decided: the effective ACL for WAC (the resource's own, or the
   * nearest ancestor's it inherits), the resource's own ACR for ACP private, or the document
   * holding the first non-owner rule when exposed. Absent when nothing was read to a verdict.
   */
  decidedBy?: string;
  /** Every access document read for the verdict, nearest first. */
  evaluated: readonly string[];
};

/** The applicable grants an inspection collected, and whether any document held a denial. */
interface Audience {
  grants: Grant[];
  /**
   * Every denial in an evaluated document, whatever its scope. More denials can only narrow a
   * source, so over-collecting them errs toward "wider", never toward "within".
   */
  denials: Grant[];
  /**
   * Collect only grants that apply to the url itself: a container's own members-only grants
   * (WAC `acl:default`-only rules, ACP `acp:memberAccessControl`) are left out. Set for a
   * source, whose audience must never be overstated; a destination keeps them (erring wider).
   */
  own?: boolean;
  /** The ACP dialect the audience was read in; absent for WAC. Only CSS denials are decided. */
  dialect?: "css" | "ess" | undefined;
}

interface Inspection {
  result: OwnerOnlyResult;
  decidedBy?: string;
  evaluated: string[];
}

/** An explicit option must agree with what the access document itself shows. */
function assertAgrees(
  dataset: DatasetCore,
  acpLink: boolean,
  model: "wac" | "acp",
  dialect: "css" | "ess" | undefined,
  explicitModel: boolean,
): void {
  // Only an explicit `accessModel` can turn a disagreement into an error; every other caller
  // keeps the non-throwing refusal.
  if (!explicitModel) return;
  const shown = shownModel(dataset, acpLink);
  if ((shown === "wac" || shown === "acp") && shown !== model)
    throw ownerOnlyConflict("model", model, shown);
  const dialectShown = model === "acp" ? shownDialect(dataset) : undefined;
  if (dialectShown !== undefined && dialectShown !== dialect)
    throw ownerOnlyConflict("dialect", dialect as string, dialectShown);
}

async function inspect(
  options: Pick<
    OwnerOnlyOptions,
    "storage" | "url" | "ownerWebId" | "sweep" | "publicFetch" | "signedInAbove" | "signal"
  >,
  model: "wac" | "acp",
  acpDialect: "css" | "ess" | undefined,
  explicitModel: boolean,
  audience?: Audience,
  forNewMember = false,
  expected: readonly string[] = [],
): Promise<Inspection> {
  const { storage, url, ownerWebId, sweep = walkReads() } = options;
  const evaluated: string[] = [];
  const done = (result: OwnerOnlyResult, decidedBy?: string): Inspection => ({
    result,
    ...(decidedBy === undefined ? {} : { decidedBy }),
    evaluated,
  });
  try {
    const root = storage.root;
    scoped(root, root);
    scoped(url, root);
    safeIri(ownerWebId);
    const owner = new URL(ownerWebId);
    if (!/^https?:$/.test(owner.protocol) || owner.username || owner.password)
      return done(refused("unknown"));
    const reasons: OwnerOnlyReason[] = [];
    let container = false;
    let evidence = false;
    let current: string | undefined = url;
    // Detection has just walked these: ask for all of them again, together.
    readAhead(storage, expected, sweep);
    const publicAbove = () =>
      shared(sweep.above, root, () =>
        publicFromAbove(root, options.publicFetch ?? globalThis.fetch, options.signal),
      );
    if (model === "acp") {
      // Every rule up to the root counts, whatever the nearest document says: ask for them all.
      readAhead(storage, containersAbove(url, root), sweep);
      if (acpDialect === "css" && !audience?.own) publicAbove().catch(() => {});
    }
    for (let depth = 0; current !== undefined && depth < 64; depth++) {
      const target: string = current;
      const head = await shared(sweep.heads, target, () =>
        storage.head(target, { revalidate: true }),
      );
      if (head.url !== current || head.status !== 200) return done(refused("unknown"));
      // storage.root is caller-supplied and may be a sub-root. ACP member policies above it
      // would never be examined, so reaching the root requires the server's pim:Storage type.
      if (
        current === root &&
        !(head.links.get("type") ?? []).some((link) => link.target === PIM_STORAGE)
      )
        return done(refused("not-storage-root"));
      if (current === url) {
        container = head.kind === "container";
        evidence = hasWacEvidence(head);
        if (forNewMember && !container) return done(refused("unknown"));
      }
      const found = locate(head, storage, root);
      if ("problem" in found) return done(refused("unknown"));
      // A resource that advertises an ACP access-control relation is not a WAC resource. With
      // an explicit WAC model that is a conflict; with a discovered one, a refusal.
      if (model === "wac" && found.acpLink) {
        if (explicitModel) throw ownerOnlyConflict("model", "wac", "acp");
        return done(refused("unknown"));
      }
      // Only a revalidated 404 establishes absence and permits inheritance. An unreadable
      // document never establishes private access. On ACP only CSS leaves a resource without an
      // ACR, and it then applies the ancestors' member rules alone; a missing ACR anywhere else,
      // or one the server names with the ACP relation, refuses.
      const document = await shared(sweep.documents, found.endpoint, () =>
        loadAccessDocument(storage, found.endpoint),
      );
      if (!document) {
        if (model === "acp" && (acpDialect !== "css" || found.acpLink))
          return done(refused("unknown"));
        // Nothing of its own: whatever decides is above, so ask for all of that together.
        // On ACP, and for what detection has walked, that has been asked for.
        if (depth === 0 && model === "wac" && !expected.length)
          readAhead(storage, containersAbove(current, root), sweep);
        current = parent(current, root);
        continue;
      }
      const { endpoint } = found;
      evaluated.push(endpoint);
      if (forNewMember) evidence ||= hasWacEvidence(document.head);
      const dataset = document.dataset;
      if (!dataset.size) return done(refused("unknown"));
      assertAgrees(dataset, found.acpLink, model, acpDialect, explicitModel);
      let parsed: EffectivePolicy;
      try {
        parsed = policy(dataset, current, endpoint, model, acpDialect ?? "css");
      } catch {
        return done(refused("unrepresentable"));
      }
      if (!parsed.grants.length) return done(refused("unrepresentable"));
      if (
        (forNewMember ? current === url || model === "wac" : model === "wac" && current !== url) &&
        !parsed.grants.some((grant) => grant.appliesTo !== "resource")
      )
        return done(refused("unknown"));
      for (const grant of parsed.grants) {
        // Of a rule for a container alone, only Control reaches what is made inside: its holder
        // can rewrite what is passed on, but does not hold the rule's other modes there.
        const above = (current !== url || forNewMember) && grant.appliesTo === "resource";
        const modes = above
          ? new Set([...grant.modes].filter((m) => m === "control"))
          : grant.modes;
        if (!modes.size || (current === url && !container && grant.appliesTo === "members"))
          continue;
        if (!(audience?.own && (above || (current === url && grant.appliesTo === "members"))))
          audience?.grants.push({ ...grant, modes });
        // Exclusions and denials cannot make a potentially non-owner grant private here.
        // Requiring the exact supplied identity is the only accepted owner restriction.
        for (const clause of grant.who.length ? grant.who : [[]]) {
          if (clause.some((subject) => subject.kind === "agent" && subject.webId === ownerWebId))
            continue;
          const subject = subjectKind(clause);
          reasons.push({
            subject,
            modes: [...modes],
            reason: subject === "unknown" ? "unknown" : "non-owner",
          });
        }
      }
      audience?.denials.push(...parsed.denials);
      // An audience is every applicable grant: on ACP that means every ancestor's member policies
      // too, so the walk goes on to the root. A WAC audience, like a WAC verdict, also needs the
      // server's evidence that WAC is enforced.
      if (reasons.length && !(audience && model === "acp")) {
        if (audience && !evidence) return done(refused("no-wac-evidence"));
        return done({ private: false, reasons }, endpoint);
      }
      // Proving privacy under WAC needs positive server evidence that WAC is enforced: a
      // document's vocabulary only shows what someone wrote, and an ACP server advertises its
      // ACRs with rel="acl" as well. The gate blocks only this verdict. Non-owner grants above
      // are reported either way, so a public resource whose WAC-Allow shows only the anonymous
      // view (storage-client then reports no `allow`) still reads as exposed, never undecided.
      // Nothing above the pod is asked about either: WAC uses the nearest ACL alone, and one inside
      // the pod decided here, so no ACL above the pod's root can add to it.
      if (model === "wac")
        return evidence ? done({ private: true }, endpoint) : done(refused("no-wac-evidence"));
      if (current === root) {
        // A source audience may be understated, so it needs no word on the folders above.
        if (acpDialect === "css" && !audience?.own) {
          // Kept apart in a sweep: a check that asks as the owner never takes the lesser answer.
          const { signedInAbove } = options;
          const above = await (signedInAbove
            ? shared(sweep.above, `signed-in ${root}`, () =>
                fromAbove(root, publicAbove, signedInAbove, options.signal),
              )
            : publicAbove());
          if (above === "unknown" || (audience && above === "public"))
            return done(refused("unknown"));
          if (above === "public")
            return done({
              private: false,
              reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }],
            });
        }
        return done(reasons.length ? { private: false, reasons } : { private: true }, evaluated[0]);
      }
      current = parent(current, root);
    }
    return done(refused("unknown"));
  } catch (error) {
    if (isOwnerOnlyConflictError(error)) throw error;
    return done(refused("unknown"));
  }
}

/**
 * Inspect raw effective access, never the lossy role projection. Containers include member
 * defaults. Any discovery, transport or representation uncertainty refuses the assertion.
 * This is a read-time observation, not an atomic guarantee for a subsequent write.
 *
 * The model is `options.accessModel` when given, otherwise the discovered
 * `features.accessControl`; ACP additionally needs `options.acpDialect`, and without it the
 * dialect is read from the access documents as `checkOwnerOnlyAuto` does. An explicit option
 * must agree with the access document or an `OwnerOnlyConflict` error is thrown (the only error
 * this function throws). Without a model to hand, use {@link checkOwnerOnlyAuto}.
 *
 * WAC inheritance: a resource's own ACL decides when it exists (a revalidated 404 means
 * absent); otherwise the nearest ancestor ACL decides and only its `acl:default` rules apply,
 * its `acl:accessTo`-only rules being ignored unless they give Control, whose holder could
 * change the defaults. ACP evaluates the resource's own ACR and then
 * every ancestor's member policies up to a `pim:Storage` root; a CSS-dialect resource without an
 * ACR has only the ancestors' (see `publicFetch` and `signedInAbove` for the folders above the pod).
 */
export async function checkOwnerOnly(options: OwnerOnlyOptions): Promise<OwnerOnlyResult> {
  const { storage, acpDialect } = options;
  const discovered =
    storage.features.accessControl.state === "available"
      ? storage.features.accessControl.detail.model
      : "none";
  // An explicit model wins over unknown or absent features only; features that positively name
  // the other model are a contradiction, never silently resolved.
  if (
    options.accessModel !== undefined &&
    (discovered === "wac" || discovered === "acp") &&
    discovered !== options.accessModel
  )
    throw ownerOnlyConflict("model", options.accessModel, discovered);
  const model = options.accessModel ?? discovered;
  if (storage.protocol !== "solid" || (model !== "wac" && model !== "acp"))
    return refused("unsupported-model");
  if (model === "acp" && acpDialect === undefined) {
    const { detected, ...answer } = await checkOwnerOnlyAuto(options);
    if (detected.model !== "acp") return refused("unrepresentable");
    return answer.private ? { private: true } : { private: false, reasons: answer.reasons };
  }
  if (model === "acp" && acpDialect !== "css" && acpDialect !== "ess")
    return refused("unrepresentable");
  return (
    await withSignal(storage, options.signal, (signalled) =>
      inspect(
        { ...options, storage: signalled },
        model,
        acpDialect,
        options.accessModel !== undefined,
        undefined,
        options.forNewMember,
      ),
    )
  ).result;
}

/**
 * Detect the model and ACP dialect with {@link detectAccessControl}, then run the same check
 * with them as explicit options, returning that result plus what was detected and which
 * documents decided. A separate function rather than an option on `checkOwnerOnly`, because its
 * result carries extra fields and it needs no `features` or `acpDialect` from the caller.
 * Anything undecided is a refusal with reason `"undecided"`, never private. It does not throw
 * for a document that changed between detection and the check: that is a refusal too. An
 * optional `sweep` shares detection's reads as well. An optional `signal` behaves as for `checkOwnerOnly`: every request carries it, and once it aborts
 * the check rejects with its reason.
 */
export async function checkOwnerOnlyAuto(
  options: Pick<
    OwnerOnlyOptions,
    | "storage"
    | "url"
    | "ownerWebId"
    | "signal"
    | "forNewMember"
    | "sweep"
    | "publicFetch"
    | "signedInAbove"
  >,
): Promise<OwnerOnlyAutoResult> {
  return withSignal(options.storage, options.signal, (storage) => auto({ ...options, storage }));
}

async function auto(
  options: Pick<
    OwnerOnlyOptions,
    | "storage"
    | "url"
    | "ownerWebId"
    | "signal"
    | "forNewMember"
    | "sweep"
    | "publicFetch"
    | "signedInAbove"
  >,
): Promise<OwnerOnlyAutoResult> {
  // Without a caller's sweep, judging reads everything afresh: a policy that changed after
  // detection is seen, and refused.
  const walked: string[] = [];
  const detected = await detect(options.storage, options.url, options.sweep, walked);
  const reported = ({ result, decidedBy, evaluated }: Inspection): OwnerOnlyAutoResult => ({
    ...result,
    detected,
    ...(decidedBy === undefined ? {} : { decidedBy }),
    evaluated,
  });
  if (detected.model === "undecided") {
    // A WAC-shaped document without WAC evidence cannot prove privacy, but the non-owner grants
    // it shows are still reported (fail closed: an exposure never reads as undecided).
    if (detected.reason === "no-wac-evidence") {
      const inspection = await inspect(
        options,
        "wac",
        undefined,
        false,
        undefined,
        options.forNewMember,
        walked,
      );
      const { result } = inspection;
      if (!result.private && result.reasons.some((entry) => entry.reason === "non-owner"))
        return reported(inspection);
    }
    return { ...refused("undecided"), detected, evaluated: [] };
  }
  const dialect = detected.model === "acp" ? detected.dialect : undefined;
  try {
    return reported(
      await inspect(
        options,
        detected.model,
        dialect,
        true,
        undefined,
        options.forNewMember,
        walked,
      ),
    );
  } catch {
    // inspect throws only OwnerOnlyConflictError: the document changed after detection.
    return { ...refused("unknown"), detected, evaluated: [] };
  }
}

type Storage = OwnerOnlyOptions["storage"];

/** Access-document suffixes a container's own link can show: `.acl`, `.acr`, ESS `?ext=acr`. */
const DOCUMENT_SUFFIX = /^(?:\.[A-Za-z]{1,16}|\?ext=[a-z]{1,16})$/;

/**
 * Whether no access document already set up for the missing resource `url` gives anyone but the
 * owner any access to it: a server may hold a resource's ACL (or ACR) before the resource itself,
 * and it governs the resource the moment it is written. The resource's own 404 advertises no
 * link, so the candidate is named the way the container names its own access document (the
 * container's advertised document, minus the container URL, is the suffix: `.acl`, `.acr` or
 * `?ext=acr`); a container whose document is named any other way refuses. A candidate that is
 * absent (revalidated 404) passes. One that exists passes only when every rule naming the
 * resource is held by the exact owner, read under the vocabulary the document shows: WAC, or ACP
 * in `acpDialect` (`"detect"`: the dialect it shows). The shown model must also be the
 * pod's: the one `storage.features` names, else ACP when the container advertises an ACP relation
 * or `acpDialect` is `"css"` or `"ess"`. Everything else refuses (`false`), including an empty
 * or unreadable document and one in an unexpected model or dialect. It can only add a
 * refusal to the container check; a server that names access documents another way is not
 * covered. Rejects only with an aborted `signal`'s reason.
 */
export async function checkPresetAccess(options: {
  storage: Storage;
  url: string;
  ownerWebId: string;
  acpDialect?: "css" | "ess" | "detect" | undefined;
  signal?: AbortSignal | undefined;
}): Promise<boolean> {
  return withSignal(options.storage, options.signal, (storage) => preset({ ...options, storage }));
}

async function preset(options: {
  storage: Storage;
  url: string;
  ownerWebId: string;
  acpDialect?: "css" | "ess" | "detect" | undefined;
}): Promise<boolean> {
  const { storage, url, ownerWebId, acpDialect } = options;
  try {
    const root = storage.root;
    scoped(url, root);
    if (url.endsWith("/")) return false;
    const container = new URL(".", url).href;
    const head = await storage.head(container, { revalidate: true });
    if (head.url !== container || head.status !== 200) return false;
    const found = locate(head, storage, root);
    if ("problem" in found || !found.endpoint.startsWith(container)) return false;
    const suffix = found.endpoint.slice(container.length);
    if (!DOCUMENT_SUFFIX.test(suffix)) return false;
    const endpoint = scoped(url + suffix, root, true);
    if (!storage.isWithinStorage(endpoint)) return false;
    const document = await loadAccessDocument(storage, endpoint);
    if (!document) return true;
    const { dataset } = document;
    const model = shownModel(dataset, false);
    if (model !== "wac" && model !== "acp") return false;
    // Judge the candidate only under the model the pod is configured for: the model the
    // storage's features name, else ACP when the container advertises an ACP relation or the
    // caller states an ACP dialect. A document showing another model refuses.
    const features = storage.features.accessControl;
    const configured =
      features.state === "available" &&
      (features.detail.model === "wac" || features.detail.model === "acp")
        ? features.detail.model
        : found.acpLink || acpDialect === "css" || acpDialect === "ess"
          ? "acp"
          : undefined;
    if (configured !== undefined && configured !== model) return false;
    const stated = acpDialect === "detect" ? undefined : acpDialect;
    const shown = model === "acp" ? (shownDialect(dataset) ?? stated) : "css";
    if (!shown || (model === "acp" && acpDialect !== "detect" && acpDialect !== shown))
      return false;
    const parsed = policy(dataset, url, endpoint, model, shown);
    if (!parsed.grants.length) return false;
    return parsed.grants.every(
      (grant) =>
        !grant.modes.size ||
        (grant.who.length ? grant.who : [[]]).every((clause) =>
          clause.some((subject) => subject.kind === "agent" && subject.webId === ownerWebId),
        ),
    );
  } catch {
    return false;
  }
}

/** Why {@link checkAudienceWithin} could not show the destination's audience within the source's. */
export type AudienceResult = { within: true } | { within: false; reason: "wider" | "undecided" };

/**
 * The principals a single-subject source clause certainly lets in, for comparison. Conjunctive
 * clauses, exclusions and condition atoms are left out, so the source audience is never
 * overstated.
 */
function covers(source: Subject, target: Subject): boolean {
  if (source.kind === "public")
    return ["public", "authenticated", "agent", "group"].includes(target.kind);
  if (source.kind === "authenticated")
    return ["authenticated", "agent", "group"].includes(target.kind);
  if (source.kind === "agent") return target.kind === "agent" && target.webId === source.webId;
  return source.kind === "group" && target.kind === "group" && target.group === source.group;
}

/**
 * Whether everyone `destination`'s access lets in (other than the exact owner) already has at
 * least the same modes on `source`: a shared document may then be copied to a destination that
 * is not owner-only without reaching anyone new. Both audiences are read like `checkOwnerOnly`
 * reads access (a destination container's member defaults included; a source container's own
 * members-only grants, such as WAC `acl:default`-only rules or ACP `acp:memberAccessControl`, are
 * left out, since they admit nobody to the source itself), on the model `storage.features`
 * names, or per URL as detected (`acpDialect: "detect"`, as `checkOwnerOnlyAuto` does). The
 * comparison is conservative in both directions: the source counts only unconditional
 * single-principal grants (public, authenticated agents, a WebID, a group IRI) without
 * exclusions; each destination grant counts in full, and a destination clause is covered when
 * one of its principals is (a conjunction admits no more than any of its parts). Groups match
 * only the same group IRI: membership is never read. A source with denials is decided by the
 * symbolic `assertNotWider` proof (sst-c8a7) only in the CSS ACP dialect; with any other dialect
 * (ESS) it is `undecided`.
 * Anything that cannot be read to a verdict, including an owner-only check's refusals such as a
 * missing WAC-Allow, is `undecided`. A read-time comparison, not a lock; it never throws except
 * with an aborted `signal`'s reason.
 */
export async function checkAudienceWithin(options: {
  storage: Storage;
  source: string;
  destination: string;
  ownerWebId: string;
  acpDialect?: "css" | "ess" | "detect" | undefined;
  signal?: AbortSignal | undefined;
  /** As for `checkOwnerOnly`, for the destination on a CSS ACP pod. */
  publicFetch?: typeof globalThis.fetch | undefined;
  /** As for `checkOwnerOnly`, for the destination on a CSS ACP pod. */
  signedInAbove?: SignedInAbove | undefined;
}): Promise<AudienceResult> {
  return withSignal(options.storage, options.signal, async (storage) => {
    const read = (url: string, own: boolean) => audienceOf({ ...options, storage, url }, own);
    const source = await read(options.source, true);
    const destination = source && (await read(options.destination, false));
    if (!destination) return { within: false, reason: "undecided" };
    if (source.denials.length)
      // ESS deny semantics are not established (sst-c8a7 proved only the CSS engine's), so an
      // ESS or other non-CSS source with denials stays undecided.
      return source.dialect === "css"
        ? proveWithin(source, destination, options.ownerWebId)
        : { within: false, reason: "undecided" };
    const certain = source.grants.filter((grant) => !grant.except.length);
    for (const grant of destination.grants)
      for (const clause of grant.who) {
        if (
          clause.some((subject) => subject.kind === "agent" && subject.webId === options.ownerWebId)
        )
          continue;
        const covered = clause.some((target) =>
          [...grant.modes].every((mode: Mode) =>
            certain.some(
              (held) =>
                held.modes.has(mode) &&
                held.who.some((atoms) => atoms.length === 1 && covers(atoms[0] as Subject, target)),
            ),
          ),
        );
        if (!covered) return { within: false, reason: "wider" };
      }
    return { within: true };
  });
}

/**
 * A source with denials (ACP `acp:deny`): decide with the symbolic proof instead of the
 * single-principal comparison. The source keeps its grants and every collected denial; the
 * destination keeps every grant and drops its denials (erring wider). The exact owner is excluded
 * on both sides. A proof too complex to finish also reads as wider.
 */
function proveWithin(source: Audience, destination: Audience, owner: string): AudienceResult {
  const resource = (rules: Grant[]) =>
    rules.map((rule) => ({ ...rule, appliesTo: "resource" as const }));
  try {
    assertNotWider(
      { grants: resource(source.grants), denials: resource(source.denials) },
      { grants: resource(destination.grants), denials: [] },
      { sourceOwner: owner, targetOwner: owner },
    );
    return { within: true };
  } catch {
    // A counterexample, or a proof too complex to finish: either way not shown within.
    return { within: false, reason: "wider" };
  }
}

async function audienceOf(
  options: {
    storage: Storage;
    url: string;
    ownerWebId: string;
    acpDialect?: "css" | "ess" | "detect" | undefined;
    signal?: AbortSignal | undefined;
    publicFetch?: typeof globalThis.fetch | undefined;
    signedInAbove?: SignedInAbove | undefined;
  },
  own: boolean,
): Promise<Audience | undefined> {
  const { storage, acpDialect } = options;
  let model: string;
  let dialect = acpDialect === "detect" ? undefined : acpDialect;
  if (acpDialect === "detect") {
    const detected = await detectAccessControl(options);
    if (detected.model === "undecided") return undefined;
    model = detected.model;
    if (detected.model === "acp") dialect = detected.dialect;
  } else
    model =
      storage.features.accessControl.state === "available"
        ? storage.features.accessControl.detail.model
        : "none";
  if (storage.protocol !== "solid" || (model !== "wac" && model !== "acp")) return undefined;
  if (model === "acp" && !dialect) return undefined;
  const audience: Audience = { grants: [], denials: [], own, ...(model === "acp" && { dialect }) };
  try {
    const { result } = await inspect(options, model, dialect, acpDialect === "detect", audience);
    if (!result.private && result.reasons.some((entry) => entry.reason !== "non-owner"))
      return undefined;
  } catch {
    // Only a document that changed since detection throws (a conflict).
    return undefined;
  }
  return audience;
}
