// AUTHORED-BY Claude Opus 5.6
import { CheckIcon, MinusIcon } from "lucide-react";
import type { ComponentProps } from "react";

/** The child of an `asChild` indicator, which hands it the state: a dash for "some", or a tick. */
export function CheckboxMark({
  size = "0.875rem",
  ...props
}: ComponentProps<"span"> & { size?: string | number; "data-state"?: string }) {
  const Icon = props["data-state"] === "indeterminate" ? MinusIcon : CheckIcon;
  return (
    <span {...props}>
      <Icon aria-hidden="true" strokeWidth={1.75} size={size} />
    </span>
  );
}
