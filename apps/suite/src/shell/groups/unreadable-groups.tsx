// AUTHORED-BY Claude Opus 5.6
import type { UnreadableGroup } from "@jeswr/suite-groups";

/** What to call it: the name it gives itself, or its file's. */
function label({ id, name }: UnreadableGroup) {
  if (name) return `"${name}"`;
  const file = id.replace(/#.*$/, "").split("/").pop() ?? id;
  try {
    return decodeURIComponent(file);
  } catch {
    return file;
  }
}
const REASONS: Record<UnreadableGroup["reason"], string> = {
  access:
    "can't be used, because who can open or change it was set separately from your other groups.",
  content: "couldn't be read.",
};

/** The groups that can't be used, by name, beside the ones that can. */
export function UnreadableGroups({ groups }: { groups: readonly UnreadableGroup[] }) {
  if (!groups.length) return null;
  return (
    <div role="status" className="su-stack">
      {groups.map((group) => (
        <p key={group.id}>
          {label(group)} {REASONS[group.reason]}
        </p>
      ))}
      <p>
        {groups.length === 1 ? "You can't share with it" : "You can't share with these"} for now.
        Your other groups work as usual.
      </p>
    </div>
  );
}
