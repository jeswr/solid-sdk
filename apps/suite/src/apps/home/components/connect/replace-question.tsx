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
  // The suggested answer comes first: keep one's own data, but not invented examples.
  const answers: readonly (readonly [ReplacementChoice, string])[] = loss.sample
    ? [
        ["replace", remove],
        ["keep", keep],
      ]
    : [
        ["keep", keep],
        ["replace", remove],
      ];
  return (
    <div className="hm-connect-result">
      <h2 ref={headingRef} tabIndex={-1}>
        {heading}
      </h2>
      {details.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <div className="hm-connect-actions">
        {answers.map(([choice, label], index) => (
          <button
            key={choice}
            type="button"
            className={index ? "hm-connect-button hm-connect-secondary" : "hm-connect-button"}
            onClick={() => onAnswer(choice)}
          >
            {label}
          </button>
        ))}
        <button type="button" className="hm-connect-button hm-connect-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
