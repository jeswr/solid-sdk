// AUTHORED-BY Claude Opus 5.6
// Where things end up once the questions are answered, and what stays behind. The engine and the
// screens both use this, so what a person is told is what happens.
import type { MigrationPlan, ReportItem, Resolutions } from "./types.js";

/** Why something is not in the new pod because of this run. */
export const reasons = {
  already: "It is already in the new pod",
  leftOut: "You left it out",
  notChosen: "You chose not to copy it",
  name: "The new pod can't hold this name",
  tooBig: "It is too big for the room that is left, or for the new service",
  full: "The new pod is full",
  cancelled: "You stopped the move before this file arrived",
  unfinished: "The move stopped before this file arrived",
} as const;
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
  return {
    ...plan,
    resources: plan.resources.map((resource) =>
      resource.besideUrl && both.has(resource.sourceUrl)
        ? { ...resource, targetUrl: resource.besideUrl }
        : resource,
    ),
  };
}

/** Old addresses of everything these answers do not copy. */
export function notCopied(
  plan: MigrationPlan,
  resolutions: Resolutions,
  leaveOut: readonly string[],
  targetRoot: string,
): Set<string> {
  const skipped = plan.report
    .filter((item) => SKIPS_CONTENT.has(item.kind) && resolutions[item.id] === "skip")
    .map((item) => item.resourceUrl);
  // Leaving the new pod's own top folder as it is says nothing about what goes into it.
  const top = plan.resources.find((resource) => resource.targetUrl === targetRoot)?.sourceUrl;
  const out = new Set([...leaveOut, ...skipped]);
  const folders = [...leaveOut, ...skipped.filter((url) => url !== top)].filter((url) =>
    url.endsWith("/"),
  );
  return new Set(
    plan.resources
      .map((resource) => resource.sourceUrl)
      .filter((url) => out.has(url) || folders.some((folder) => url.startsWith(folder))),
  );
}
