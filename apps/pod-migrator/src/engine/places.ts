// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Where things end up once the questions are answered, and what stays behind. The engine and the
// screens both use this, so what a person is told is what happens.
import type { MigrationPlan, ReportItem, Resolutions } from "./types.js";

/** Why something is not in the new pod because of this run. */
export const reasons = {
  already: "It is already in the new pod",
  leftOut: "You left it out",
  notChosen: "You chose not to copy it",
  finish: "You left this empty item for later",
  links: "The links in this copy still point to the earlier addresses",
  name: "The new pod can't hold this name",
  invalid: "The file is damaged or could not be read in full",
  missing: "The file is no longer in the old pod",
  refused: "The old pod would not let us read this file",
  rejected: "The new pod would not accept this file",
  changed: "The file changed in the old pod during the move",
  ruleChanged: "The sharing rules in the old pod changed during the move",
  unreviewed: "We couldn’t check the old file when you chose to replace this copy",
  targetChanged: "The file in the new pod changed after you made the plan",
  unconfirmed: "The new pod gave us no version we could check, and our mark is missing.",
  unchecked: "We couldn’t check this copy in the new pod",
  tooBig: "It is too big for the room that is left, or for the new service",
  full: "The new pod is full",
  cancelled: "You stopped the move before this file arrived",
  unfinished: "The move stopped before this file arrived",
} as const;
export function refusedFile(status: number): string | undefined {
  if (status === 404 || status === 410) return reasons.missing;
  if (status === 403) return reasons.refused;
  if (status === 500) return reasons.invalid;
  return undefined;
}
/** Reasons that mean the run ended first. */
export const RAN_OUT: readonly string[] = [reasons.full, reasons.cancelled, reasons.unfinished];

/** Kinds whose "skip" leaves out the item itself, and everything in it when it is a folder. */
const SKIPS_CONTENT = new Set<string>([
  "acl-unreadable",
  "too-complex",
  "protected-target",
  "target-exists",
  "name-conflict",
]);

/** A name next to `url` that says where the item came from: `list-from-old-pod.txt`. */
export function nameBeside(url: string, attempt: number): string {
  const [, holder, name, extension = "", slash] = /^(.*\/)([^/]+?)(\.[^./]+)?(\/?)$/.exec(
    url,
  ) as RegExpExecArray;
  const mark = `-from-old-pod${attempt > 1 ? `-${attempt}` : ""}`;
  // Folders have no extension: "v1.2/" stays together.
  return slash ? `${holder}${name}${extension}${mark}/` : `${holder}${name}${mark}${extension}`;
}

/** The same name with an ending that a server does not keep for itself: `backup.meta.txt`. */
export const withoutReservedEnding = (url: string): string =>
  url.endsWith("/") ? nameBeside(url, 1) : `${url}.txt`;

/** The name that `nameBeside` made this one from, if it could be such a name. */
export const nameBefore = (url: string): string | undefined => {
  const parts = /^(.*\/[^/]+?)-from-old-pod(?:-\d+)?(\.[^./]+)?$/.exec(url);
  return parts ? `${parts[1]}${parts[2] ?? ""}` : undefined;
};

/** Whether something is one of these, or in a folder that is. */
export function isUnder(url: string, places: ReadonlySet<string>): boolean {
  if (places.size === 0) return false;
  if (places.has(url)) return true;
  // Only a prefix ending at a slash could be a chosen folder. Work is
  // proportional to this path's depth even for thousands of exclusions.
  for (let slash = url.indexOf("/"); slash >= 0; slash = url.indexOf("/", slash + 1))
    if (places.has(url.slice(0, slash + 1))) return true;
  return false;
}
/** Whether the person left out everything that an item of the report is about. */
export const isLeftOut = (item: ReportItem, leaveOut: ReadonlySet<string>): boolean =>
  (item.affected ?? [item.resourceUrl]).every((url) => isUnder(url, leaveOut));

/** The question about copies that only their new owner can open. */
export const shareAgainId = (root: string): string => `not-shared:${root}:`;

/** Where a run keeps its own record in this browser. */
export const RUN_RECORD = "pod-migrator:last-run";
/** Copies that the last run recorded in this browser made, and could not share before it ended. */
export function leftUnshared(): string[] {
  try {
    const record = JSON.parse(globalThis.sessionStorage.getItem(RUN_RECORD) as string);
    return record.unshared.filter((url: unknown) => typeof url === "string");
  } catch {
    return []; // No record, or none that can be read: then the person is asked.
  }
}

/** Whether this question's "per-resource" copies a file next to the one that is there. */
const keepsBoth = (item: ReportItem) =>
  item.kind === "target-exists" || item.kind === "protected-target";

/** The plan with every file at the address these answers give it. */
export function withPlaces(plan: MigrationPlan, resolutions: Resolutions): MigrationPlan {
  const both = new Set(
    plan.report
      .filter((item) => keepsBoth(item) && resolutions[item.id] === "per-resource")
      .map((item) => item.resourceUrl),
  );
  const resources = plan.resources.map((resource) =>
    resource.besideUrl && both.has(resource.sourceUrl)
      ? { ...resource, targetUrl: resource.besideUrl }
      : resource,
  );
  if (!resources.some((resource) => resource.links)) return { ...plan, resources };
  const selected = new Map(resources.map((r) => [r.sourceUrl, r.targetUrl]));
  return {
    ...plan,
    resources: resources.map((resource) =>
      resource.links?.some(([url, comparedAt]) => selected.get(url) !== comparedAt)
        ? { ...resource, already: undefined }
        : resource,
    ),
  };
}

/** A skipped Finish question defers this branch for one run. A separate
 * exclusion, even within that branch, stays in the saved move. */
export function omissions(
  plan: MigrationPlan,
  resolutions: Resolutions,
  leaveOut: readonly string[],
  targetRoot: string,
) {
  const skipped = plan.report
    .filter((item) => SKIPS_CONTENT.has(item.kind) && resolutions[item.id] === "skip")
    .map((item) => item.resourceUrl);
  const declined = new Set(
    plan.report
      .filter((item) => item.kind === "update-links" && resolutions[item.id] === "skip")
      .map((item) => item.resourceUrl),
  );
  if (declined.size)
    for (const item of withPlaces(plan, resolutions).resources)
      if (declined.has(item.sourceUrl) && !item.already) skipped.push(item.sourceUrl);
  // Leaving the new pod's own top folder as it is says nothing about what goes into it.
  const top = plan.resources.find((resource) => resource.targetUrl === targetRoot)?.sourceUrl;
  const out = new Set([...leaveOut, ...skipped]);
  const folders = new Set([...leaveOut, ...skipped.filter((url) => url !== top)]);
  const saved = new Set(
    plan.resources
      .map((resource) => resource.sourceUrl)
      .filter((url) => out.has(url) || isUnder(url, folders)),
  );
  const deferred = new Set(
    plan.report
      .filter(
        (item) =>
          item.kind === "finish" && resolutions[item.id] === "skip" && !saved.has(item.resourceUrl),
      )
      .map((item) => item.resourceUrl),
  );
  const now = new Set(saved);
  if (deferred.size)
    for (const { sourceUrl } of plan.resources)
      if (isUnder(sourceUrl, deferred)) now.add(sourceUrl);
  return { now, saved, deferred };
}

/** Old addresses of everything these answers do not copy in this run. */
export function notCopied(...args: Parameters<typeof omissions>): Set<string> {
  return omissions(...args).now;
}
