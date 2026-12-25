// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ComponentProps } from "react";
import { kindName, type PointField, pointKinds } from "../lib/points";

/** What a phone or email is for. A native list, so phones show their own picker. */
export function PointKindSelect({
  field,
  current,
  ...props
}: { field: PointField; current: string } & ComponentProps<"select">) {
  return (
    <select className="con-select con-kind" {...props}>
      <option value="">No label</option>
      {pointKinds(field, current).map((kind) => (
        <option key={kind} value={kind}>
          {kindName(kind)}
        </option>
      ))}
    </select>
  );
}
