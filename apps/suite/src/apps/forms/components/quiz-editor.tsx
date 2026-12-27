// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
} from "@jeswr/suite-ui";
import { useId } from "react";
import {
  type FieldDescriptor,
  type FormModel,
  MAX_MARKS,
  markable,
  offered,
  questionType,
  rightAnswers,
  withRight,
  worthOf,
} from "../lib/questions";

/** What a question is worth, and its right answer. Choices are ticked in their own list. */
export function RightAnswer({
  field,
  update,
}: {
  field: FieldDescriptor;
  update: (field: FieldDescriptor) => void;
}) {
  const id = useId();
  const type = questionType(field);
  if (!markable(field))
    return (
      <p className="fm-muted">
        This kind of question isn't marked, because it has no right answer to compare with.
      </p>
    );
  const right = rightAnswers(field);
  const set = (...answers: string[]) => update(withRight(field, answers.filter(Boolean)));
  const label = <Label htmlFor={`${id}-right`}>Right answer</Label>;
  return (
    <div className="fm-pair fm-key">
      {type === "boolean" || type === "scale" ? (
        <div className="fm-field">
          {label}
          <Select value={right[0] ?? ""} onValueChange={(value) => set(value)}>
            <SelectTrigger id={`${id}-right`}>
              <SelectValue placeholder="Choose the right answer" />
            </SelectTrigger>
            <SelectContent>
              {offered(field).map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : type === "text" ? (
        <div className="fm-field">
          <Label htmlFor={`${id}-right`}>Right answers, one on each line</Label>
          <Textarea
            dir="auto"
            id={`${id}-right`}
            rows={2}
            aria-describedby={`${id}-help`}
            // Lines stay as they are typed. Empty ones are left out when the form is saved.
            value={right.join("\n")}
            onChange={(event) =>
              update({
                ...field,
                right: event.target.value ? event.target.value.split("\n") : [],
              })
            }
          />
          <p id={`${id}-help`} className="fm-muted">
            Any of them is right. Capital letters and extra spaces don't matter.
          </p>
        </div>
      ) : type === "choice" || type === "choices" ? (
        <p className="fm-muted">
          {right.length === 0
            ? "Tick the right answer in the list above."
            : type === "choice" && right.length > 1
              ? "Any of the ticked choices is right."
              : type === "choices"
                ? "People have to choose every ticked answer and no others."
                : "The ticked choice is right."}
        </p>
      ) : (
        <div className="fm-field">
          {label}
          <Input
            id={`${id}-right`}
            type={type === "date" ? "date" : "number"}
            step={type === "date" ? undefined : "any"}
            value={right[0] ?? ""}
            onChange={(event) => set(event.target.value)}
          />
        </div>
      )}
      <div className="fm-field">
        <Label htmlFor={`${id}-marks`}>Marks</Label>
        <Input
          id={`${id}-marks`}
          type="number"
          min={1}
          max={MAX_MARKS}
          step={1}
          value={field.marks ?? 1}
          onChange={(event) => {
            const marks = event.target.valueAsNumber;
            const { marks: _old, ...rest } = field;
            update(Number.isNaN(marks) ? { ...rest, marks: 0 } : { ...rest, marks });
          }}
        />
      </div>
    </div>
  );
}

/** Whether answers are marked, and whether people see their marks. */
export function QuizSettings({
  form,
  change,
}: {
  form: FormModel;
  change: (form: FormModel) => void;
}) {
  const id = useId();
  const { quiz } = form;
  const total = form.fields.reduce((sum, field) => sum + worthOf(field), 0);
  return (
    <section className="fm-card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Quiz</h2>
      <Label className="fm-switch" htmlFor={`${id}-on`}>
        <Switch
          id={`${id}-on`}
          checked={!!quiz}
          onCheckedChange={(on) => {
            const { quiz: _quiz, ...rest } = form;
            change(on ? { ...rest, quiz: { shown: false } } : rest);
          }}
        />
        Mark the answers
      </Label>
      {quiz ? (
        <>
          <p className="fm-muted" role="status">
            {quiz.unread
              ? "The right answers couldn't be read just now, so they can't be changed. Reload to try again. To choose them afresh, turn this off and on."
              : total
                ? `The questions are worth ${total} in all.`
                : "Now open a question above and choose its right answer."}
          </p>
          <Label className="fm-switch" htmlFor={`${id}-shown`}>
            <Switch
              id={`${id}-shown`}
              aria-describedby={`${id}-help`}
              checked={quiz.shown}
              onCheckedChange={(shown) => change({ ...form, quiz: { ...quiz, shown } })}
            />
            Show people their marks once they have answered
          </Label>
          <p id={`${id}-help`} className="fm-muted">
            {quiz.shown
              ? "The right answers are sent along with the form, so someone who knows where to look could find them before answering. Leave this off for a real test."
              : "Only you see the marks. The right answers are kept where nobody else can open them."}
          </p>
        </>
      ) : (
        <p className="fm-muted">Choose right answers, and each person's marks are added up.</p>
      )}
    </section>
  );
}
