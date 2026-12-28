// AUTHORED-BY Claude Opus 5.6
import { Check, X } from "lucide-react";
import { formatDay } from "@/lib/dates";
import { type FieldDescriptor, offered, rightAnswers } from "../lib/questions";
import { type Marked, marksText, type Score } from "../lib/quiz";

/** A right answer as people read it. */
export const rightText = (field: FieldDescriptor, answer: string): string =>
  field.kind === "date"
    ? formatDay(answer)
    : (offered(field).find(({ value }) => value === answer)?.label ?? answer);

/** Whether one question was answered right, in words as well as by its sign. */
export function Mark({ marked: { field, right, got, of } }: { marked: Marked }) {
  const Sign = right ? Check : X;
  return (
    <p className="fm-mark" data-right={right || undefined}>
      <Sign aria-hidden="true" size={16} />
      <span>
        {right ? "Right" : "Not right"} · {got} of {marksText(of)}
        {!right && (
          <>
            {" "}
            <span className="fm-muted">
              Right answer:{" "}
              <bdi>
                {rightAnswers(field)
                  .map((answer) => rightText(field, answer))
                  .join(field.kind === "choice" && field.maxCount !== 1 ? " and " : " or ")}
              </bdi>
            </span>
          </>
        )}
      </span>
    </p>
  );
}

/** What someone's answers earned, question by question. */
export function Marks({ score: { got, of, questions } }: { score: Score }) {
  return (
    <section className="fm-stack" aria-label="Your marks">
      <p className="fm-score">
        You got <strong>{got}</strong> of {marksText(of)}
      </p>
      <ol className="fm-marks">
        {questions.map((marked) => (
          <li key={marked.field.key}>
            <p dir="auto" className="fm-label">
              {marked.field.label ?? "Question"}
            </p>
            <Mark marked={marked} />
          </li>
        ))}
      </ol>
    </section>
  );
}
