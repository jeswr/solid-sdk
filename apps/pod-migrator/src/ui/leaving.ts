// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// What changes when a person leaves the old pod's service.
import { isUnder, notCopied, withPlaces } from "../engine/places.js";
import type { MigrationPlan, Resolutions } from "../engine/types.js";

const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname : "");
const isInrupt = (url: string) => host(url).endsWith(".inrupt.com");

/** The pod or the account is on Inrupt's servers. Most people who move from there are leaving. */
export const onPodSpaces = (root: string, webId: string): boolean =>
  isInrupt(root) || isInrupt(webId);

/** People the old rules let in whose accounts are with the same service. */
export function peopleLeftBehind(plan: MigrationPlan, webId: string): string[] {
  return plan.agents.filter(
    (agent) =>
      agent !== webId &&
      host(agent) !== "" &&
      (host(agent) === host(webId) || (isInrupt(agent) && isInrupt(webId))),
  );
}

/** Whether something is in what the person left out: itself, or a folder around it. */
export const inside = (address: string, folders: readonly string[]): boolean =>
  // `list.ttl#this` is in `list.ttl`.
  isUnder(address.split("#", 1)[0] as string, new Set(folders));

/** Old addresses of the files that stay in the old pod only, as things are answered now. */
export function staysBehind(
  plan: MigrationPlan,
  resolutions: Resolutions,
  leftOut: readonly string[],
  targetRoot: string,
): string[] {
  const out = notCopied(plan, resolutions, leftOut, targetRoot);
  const planned = new Set(plan.resources.map((resource) => resource.sourceUrl));
  return [
    ...withPlaces(plan, resolutions)
      .resources.filter(
        ({ kind, already, sourceUrl }) => kind === "resource" && !already && out.has(sourceUrl),
      )
      .map((resource) => resource.sourceUrl),
    // Names the new pod can't hold never became part of the plan.
    ...plan.report
      .filter(
        ({ kind, resourceUrl, severity }) =>
          (kind === "name-conflict" || (kind === "resource-unreadable" && severity === "info")) &&
          !planned.has(resourceUrl),
      )
      .map((item) => item.resourceUrl),
  ];
}

export const files = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "file" : "files"}`;

export interface Entry {
  url: string;
  folder: boolean;
  files: number;
  bytes: number;
  /** Files whose size the old pod did not say. */
  unknown: number;
  children: Entry[];
}

/** The plan as folders inside folders, each with what it holds in total. */
export function planTree(plan: MigrationPlan): Entry | undefined {
  const entries = new Map<string, Entry>();
  // Parents have shorter addresses than what they hold.
  const byLength = [...plan.resources].sort((a, b) => a.sourceUrl.length - b.sourceUrl.length);
  const root = byLength[0]?.sourceUrl;
  if (!root) return undefined;
  for (const { sourceUrl, kind, size } of byLength) {
    const folder = kind === "container";
    entries.set(sourceUrl, {
      url: sourceUrl,
      folder,
      files: folder ? 0 : 1,
      bytes: folder ? 0 : (size ?? 0),
      unknown: folder || size !== undefined ? 0 : 1,
      children: [],
    });
  }
  // From the deepest up, so that each total is complete when it is added to the next.
  for (const { sourceUrl } of byLength.reverse()) {
    const entry = entries.get(sourceUrl) as Entry;
    const parent = entries.get(new URL(entry.folder ? ".." : ".", sourceUrl).href);
    if (!parent || parent === entry) continue;
    parent.children.push(entry);
    parent.files += entry.files;
    parent.bytes += entry.bytes;
    parent.unknown += entry.unknown;
  }
  for (const entry of entries.values())
    entry.children.sort((a, b) => Number(b.folder) - Number(a.folder) || (a.url < b.url ? -1 : 1));
  return entries.get(root);
}

/** Totals of what still moves. */
export function selection(plan: MigrationPlan, leftOut: readonly string[]) {
  const exclusions = new Set(leftOut);
  const moving = plan.resources.filter((resource) => !isUnder(resource.sourceUrl, exclusions));
  const moved = moving.filter((resource) => resource.kind === "resource");
  let largest = moved[0];
  for (const file of moved) if ((file.size ?? 0) > (largest?.size ?? 0)) largest = file;
  return {
    files: moved.length,
    folders: moving.length - moved.length,
    bytes: moved.reduce((sum, file) => sum + (file.size ?? 0), 0),
    unknown: moved.filter((file) => file.size === undefined).length,
    largest,
  };
}

export function formatSize(bytes: number): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
  const power = bytes < 1000 ? 0 : Math.min(Math.floor(Math.log10(bytes) / 3), units.length - 1);
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: units[power],
    unitDisplay: power ? "short" : "long",
    maximumFractionDigits: 1,
  }).format(bytes / 1000 ** power);
}
