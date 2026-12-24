// AUTHORED-BY Claude Opus 5.6
"use client";
import type { boardLanes } from "../../lib/board/swimlanes";
import type { StoredProject } from "../../lib/model/store";
import { useMemberNames } from "../../lib/views/use-member-names";

type Lane = ReturnType<typeof boardLanes>[number];
/** Assignee rows show each member's profile name once it is known, not their address. */
export function useLaneNames(project: StoredProject | undefined) {
  const members = project?.tracker.groupMembers ?? [];
  const nameOf = useMemberNames(members);
  return (lanes: readonly Lane[]): Lane[] =>
    lanes.map((row) =>
      row.lane?.group === "assignee" && members.includes(row.lane.value)
        ? { ...row, name: nameOf(row.lane.value) }
        : row,
    );
}
