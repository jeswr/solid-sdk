// AUTHORED-BY Claude Opus 5.6
"use client";
import { textChips } from "@jeswr/suite-sdk/chips";
import { Button, SafeMarkdown } from "@jeswr/suite-ui";
import { useRef, useState } from "react";
import { ChipText, ChipTextarea } from "@/components/chips";
import { plainTextLinks } from "@/lib/plain-text-links";
import { descriptionBlocks, descriptionMarkdown } from "../../lib/format/description";

export function DescriptionText({ text }: { text: string }) {
  return (
    <div className="tsk-detail-description-text">
      {descriptionBlocks(text).map((block) =>
        // A mention resolves its own name and link, which Markdown cannot draw.
        textChips(block.text).length ? (
          <p key={block.start} className="tsk-description-plain" dir="auto">
            <ChipText text={block.text} plain={plainTextLinks} />
          </p>
        ) : (
          <SafeMarkdown key={block.start} linkTarget="_blank">
            {descriptionMarkdown(block.text)}
          </SafeMarkdown>
        ),
      )}
    </div>
  );
}

/** Formatted until edited; the text field itself always holds exactly what was typed. */
export function DescriptionField({
  value,
  onChange,
  onCommit,
}: {
  value: string;
  onChange: (text: string) => void;
  onCommit: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const formatted = !editing && Boolean(value.trim());
  const edit = () => {
    setEditing(true);
    requestAnimationFrame(() => root.current?.querySelector("textarea")?.focus());
  };
  return (
    <div className="tsk-detail-description" ref={root}>
      <ChipTextarea
        dir="auto"
        className={formatted ? "sr-only" : undefined}
        aria-label="Description"
        placeholder="Add a description"
        value={value}
        onFocus={() => setEditing(true)}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          setEditing(false);
          onCommit();
        }}
      />
      {formatted && (
        <>
          <DescriptionText text={value} />
          <Button variant="ghost" size="sm" onClick={edit}>
            Edit description
          </Button>
        </>
      )}
    </div>
  );
}
