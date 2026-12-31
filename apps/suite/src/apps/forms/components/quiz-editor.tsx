// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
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
  cellsOf,
  type FieldDescriptor,
  type FormModel,
  fromLocal,
  keyIssue,
  localMinute,
  MAX_MARKS,
  markable,
  offered,
  questionType,
  rightAnswers,
  takesSeveral,
  withAnswerKey,
  withRight,
  worthOf,
} from "../lib/questions";
import { GridAnswer } from "./grid-answer";

type KeyProps = {
  field: FieldDescriptor;
  update: (field: FieldDescriptor) => void;
};

function GridKey({ field, update }: KeyProps) {
  const id = useId();
  const cells = cellsOf(field);
  const options = field.options?.map((option) => ({ ...option, value: option.value.trim() })) ?? [];
  const ready = (names: string[]) => names.every(Boolean) && new Set(names).size === names.length;
  if (
    !ready(options.map(({ value }) => value)) ||
    !ready((field.rows ?? []).map(({ label }) => label.trim()))
  )
    return (
      <p className="fm-muted">Give each row and choice a different name to set right answers.</p>
    );
  const inputs = Object.fromEntries(cells.map((cell) => [cell.key, rightAnswers(cell)]));
  return (
    <div className="fm-field fm-grid-key">
      <p className="fm-label" id={`${id}-title`}>
        Right answers
      </p>
      <p className="fm-muted" id={`${id}-help`}>
        {takesSeveral(field)
          ? "People must choose all the ticked answers in a row and no others."
          : "Any ticked answer in a row is right."}{" "}
        Leave a row blank to skip marking it.
      </p>
      <GridAnswer
        field={{ ...field, options }}
        marking
        inputs={inputs}
        change={(changes) => {
          const next = { ...inputs, ...changes };
          const key = new Map(cells.map((cell) => [cell.path, next[cell.key] as string[]]));
          update(withAnswerKey(field, key));
        }}
        id={id}
        labelId={`${id}-title`}
        describedBy={`${id}-help`}
        invalid={false}
        disabled={false}
      />
    </div>
  );
}

/** What a question is worth, and its right answer. Choices are ticked in their own list. */
export function RightAnswer({ field, update }: KeyProps) {
  const id = useId();
  const type = questionType(field);
  if (!type)
    return (
      <p className="fm-muted">
        This kind of question isn't marked, because it has no right answer to compare with.
      </p>
    );
  const right = rightAnswers(field);
  const set = (...answers: string[]) => update(withRight(field, answers.filter(Boolean)));
  const label = <Label htmlFor={`${id}-right`}>Right answer</Label>;
  const issue = keyIssue(field);
  const paragraph = type === "multiline";
  return (
    <div className="fm-key">
      <Label htmlFor={`${id}-manual`} className="fm-switch">
        <Switch
          id={`${id}-manual`}
          checked={!!field.manual}
          onCheckedChange={(manual) => {
            const { manual: _was, ...rest } = field;
            update(manual ? { ...rest, manual: true } : rest);
          }}
        />
        Mark by hand
      </Label>
      {field.manual ? (
        <p className="fm-muted">
          {field.rows ? "Give each row a mark" : "Give a mark"} in Answers. Only you see it.
          {cellsOf(field).some((cell) => rightAnswers(cell).length > 0) &&
            " Your right answer stays private in case you switch back."}
        </p>
      ) : !markable(field) ? (
        <p className="fm-muted">Turn on hand marking to give marks for files.</p>
      ) : field.rows ? (
        <GridKey field={field} update={update} />
      ) : type === "boolean" || type === "scale" ? (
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
          {right.length > 0 && (
            <div>
              <Button size="sm" variant="ghost" onClick={() => set()}>
                Clear right answer
              </Button>
            </div>
          )}
        </div>
      ) : type === "text" || paragraph ? (
        <div className="fm-field">
          <Label htmlFor={`${id}-right`}>
            {paragraph ? "Right answer" : "Right answers, one on each line"}
          </Label>
          <Textarea
            dir="auto"
            className={paragraph ? "fm-paragraph" : undefined}
            id={`${id}-right`}
            rows={paragraph ? 4 : 2}
            aria-describedby={`${id}-help`}
            // Lines stay as they are typed. Empty ones are left out when the form is saved.
            value={right.join("\n")}
            onChange={(event) =>
              update({
                ...field,
                right: paragraph ? [event.target.value] : event.target.value.split("\n"),
              })
            }
          />
          <p id={`${id}-help`} className="fm-muted">
            {paragraph
              ? "The words must match. Capital letters, line breaks and extra spaces don't matter."
              : "Any of them is right. Capital letters and extra spaces don't matter."}
          </p>
        </div>
      ) : type === "dateTime" || type === "iri" ? (
        <div className="fm-field">
          {label}
          <Input
            id={`${id}-right`}
            type={type === "dateTime" ? "datetime-local" : "text"}
            {...(type === "iri" && { inputMode: "url", placeholder: "example.org" })}
            aria-invalid={!!issue}
            aria-describedby={`${id}-help`}
            value={type === "dateTime" ? localMinute(right[0] ?? "") : (right[0] ?? "")}
            onChange={(event) => {
              const value = event.target.value;
              if (type !== "dateTime" || !value) return set(value);
              const instant = fromLocal(value);
              set(Number.isFinite(instant.getTime()) ? instant.toISOString() : value);
            }}
          />
          <p id={`${id}-help`} className={issue ? "fm-problem" : "fm-muted"}>
            {issue ??
              (type === "dateTime"
                ? "Use your local time. People in other time zones must give the same moment."
                : "You can leave out https://. Everything after the site name must match.")}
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
      {(field.manual || markable(field)) && (
        <div className="fm-field">
          <Label htmlFor={`${id}-marks`}>{field.rows ? "Marks per row" : "Marks"}</Label>
          <Input
            id={`${id}-marks`}
            type="number"
            min={1}
            max={MAX_MARKS}
            step={1}
            value={field.marks ?? field.rows?.find((row) => row.marks !== undefined)?.marks ?? 1}
            onChange={(event) => {
              const marks = event.target.valueAsNumber;
              const { marks: _old, ...rest } = field;
              update(Number.isNaN(marks) ? { ...rest, marks: 0 } : { ...rest, marks });
            }}
          />
        </div>
      )}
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
                : "Open a question above and choose a right answer or mark it by hand."}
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
            {quiz.shown &&
              form.fields.some((field) => field.manual) &&
              " People see only automatic marks. Marks you give by hand stay private."}
          </p>
        </>
      ) : (
        <p className="fm-muted">
          Choose right answers or mark by hand. You can give partial marks in Answers.
        </p>
      )}
    </section>
  );
}
