// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

/** A side panel of the data tools. The keyboard moves into it as it opens; Escape closes it. */
export function ToolPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section
      className="sht-panel sht-data-tool"
      aria-label={title}
      data-undo-scope="native"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="sht-panel-heading">
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <IconButton label={`Close ${title.toLowerCase()}`} variant="ghost" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {children}
    </section>
  );
}
