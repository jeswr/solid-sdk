// AUTHORED-BY Claude Fable 5.2

export interface VersionGroup<T> {
  key: string;
  label: string;
  versions: T[];
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * Named versions first, then the rest grouped by local calendar day (DOC-10 §2.3).
 * The input order (newest first) is kept inside every group.
 */
export function groupVersions<T extends { created: string; kind: "named" | "automatic" }>(
  versions: readonly T[],
  now: number,
): VersionGroup<T>[] {
  const named: VersionGroup<T> = { key: "named", label: "Named versions", versions: [] };
  const days = new Map<string, VersionGroup<T>>();
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  for (const version of versions) {
    if (version.kind === "named") {
      named.versions.push(version);
      continue;
    }
    const created = new Date(version.created);
    const valid = !Number.isNaN(created.getTime());
    const key = valid ? dayKey(created) : "unknown";
    let group = days.get(key);
    if (!group) {
      group = {
        key,
        label: !valid
          ? "Unknown date"
          : key === dayKey(today)
            ? "Today"
            : key === dayKey(yesterday)
              ? "Yesterday"
              : created.toLocaleDateString(undefined, { dateStyle: "long" }),
        versions: [],
      };
      days.set(key, group);
    }
    group.versions.push(version);
  }
  return [...(named.versions.length ? [named] : []), ...days.values()];
}
