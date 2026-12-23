// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ReplacementChoice, ReplacementLoss } from "@jeswr/pod-connectors";
import type { Ref } from "react";
import { replacementCopy } from "../../lib/connect/copy";

/** Asked before anything stored is dropped: what would go, and the way to keep it first. */
export function ReplaceQuestion({
  loss,
  service,
  headingRef,
  onAnswer,
  onCancel,
}: {
  loss: ReplacementLoss;
  service: string;
  headingRef: Ref<HTMLHeadingElement>;
  onAnswer: (choice: ReplacementChoice) => void;
  onCancel: () => void;
}) {
  const { heading, details, keep, remove } = replacementCopy(loss, service);
  return (
    <div className="hm-connect-result">
      <h2 ref={headingRef} tabIndex={-1}>
        {heading}
      </h2>
      {details.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <div className="hm-connect-actions">
        <button type="button" className="hm-connect-button" onClick={() => onAnswer("keep")}>
          {keep}
        </button>
        <button
          type="button"
          className="hm-connect-button hm-connect-secondary"
          onClick={() => onAnswer("replace")}
        >
          {remove}
        </button>
        <button type="button" className="hm-connect-button hm-connect-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
