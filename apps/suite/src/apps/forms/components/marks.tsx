// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { Check, PenLine, X } from "lucide-react";
import { formatDateTime, formatDay } from "@/lib/dates";
import { type FieldDescriptor, offered, rightAnswers } from "../lib/questions";
import { type Marked, marksText, type Score } from "../lib/quiz";

/** A right answer as people read it. */
export const rightText = (field: FieldDescriptor, answer: string): string =>
  field.kind === "date"
    ? formatDay(answer)
    : field.kind === "dateTime"
      ? formatDateTime(answer)
      : (offered(field).find(({ value }) => value === answer)?.label ?? answer);

export function RightList({ field }: { field: FieldDescriptor }) {
  return (
    <bdi>
      {rightAnswers(field)
        .map((answer) => rightText(field, answer))
        .join(field.kind === "choice" && field.maxCount !== 1 ? " and " : " or ")}
    </bdi>
  );
}

/** Whether one question was answered right, in words as well as by its sign. */
export function Mark({ marked: { field, right, got, of, pending, award } }: { marked: Marked }) {
  if (award || pending)
    return (
      <p className="fm-mark fm-by-hand">
        <PenLine aria-hidden="true" size={16} />
        <span>
          {pending
            ? `To mark by hand · ${marksText(of)}`
            : `Marked by hand · ${got} of ${marksText(of)}`}
          {pending && award && (
            <span className="fm-muted">
              Previously {award.got} of {award.of}
            </span>
          )}
        </span>
      </p>
    );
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
              Right answer: <RightList field={field} />
            </span>
          </>
        )}
      </span>
    </p>
  );
}

/** What someone's answers earned, question by question. */
export function Marks({ score: { got, of, questions, pending } }: { score: Score }) {
  const automatic = questions.reduce((sum, one) => sum + (one.pending ? 0 : one.of), 0);
  return (
    <section className="fm-stack" aria-label="Your marks">
      {pending ? (
        <>
          {automatic > 0 && (
            <p className="fm-score">
              Automatic marks: <strong>{got}</strong> of {automatic}
            </p>
          )}
          <p>
            {automatic ? "The remaining answers" : "Your answers"} will be marked by hand. Only the
            author will see the final marks.
          </p>
        </>
      ) : (
        <p className="fm-score">
          You got <strong>{got}</strong> of {marksText(of)}
        </p>
      )}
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
