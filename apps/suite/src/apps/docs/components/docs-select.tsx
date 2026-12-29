// AUTHORED-BY Claude Opus 5.6
"use client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@jeswr/suite-ui";
import type { CSSProperties, ReactNode } from "react";

export interface DocsSelectOption {
  value: string;
  label: string;
  /** Shows the choice in the list the way it will look in the document. */
  style?: CSSProperties;
}

/** The suite's select, sized for the toolbar. Choosing hands the keyboard back to the page. */
export function DocsSelect({
  label,
  value,
  options,
  change,
  className = "",
  icon,
  done,
}: {
  label: string;
  value: string;
  options: readonly DocsSelectOption[];
  change: (value: string) => void;
  className?: string;
  icon?: ReactNode;
  /** Where focus goes when the list closes. Without it, focus stays on the control. */
  done?: () => void;
}) {
  const current = options.find((option) => option.value === value);
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger size="sm" aria-label={label} className={`docs-select ${className}`}>
        {icon}
        <SelectValue>{current?.label ?? "Mixed"}</SelectValue>
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="start"
        className="docs-select-list"
        onCloseAutoFocus={(event) => {
          if (!done) return;
          event.preventDefault();
          done();
        }}
      >
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} style={option.style}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
