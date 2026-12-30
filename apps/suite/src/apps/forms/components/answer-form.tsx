// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Checkbox,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@jeswr/suite-ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { answerable, choseOther, formFor, type Inputs, problems, toValues } from "../lib/answers";
import { validate } from "../lib/data/store";
import type { ChosenFiles } from "../lib/files";
import {
  asked,
  cellsOf,
  type FieldDescriptor,
  type FormModel,
  type FormValues,
  inAnswerOrder,
  offered,
  otherKey,
  questionType,
  sections,
  worthOf,
} from "../lib/questions";
import { marksText } from "../lib/quiz";
import { FileAnswer } from "./file-answer";
import { FormPicture, type LoadPicture } from "./form-picture";
import { GridAnswer } from "./grid-answer";

/** Past this many choices, a menu is easier to use than a list of buttons. */
const MAX_RADIOS = 8;

function Control({
  field,
  value,
  change,
  id,
  labelId,
  describedBy,
  invalid,
  disabled,
  own,
}: {
  field: FieldDescriptor;
  value: string | string[] | undefined;
  change: (value: string | string[]) => void;
  /** Where people write their own answer, once they chose "Other". */
  own: ReactNode;
  id: string;
  labelId: string;
  describedBy: string | undefined;
  invalid: boolean;
  disabled: boolean;
}) {
  const type = questionType(field);
  const text = typeof value === "string" ? value : "";
  const required = field.minCount > 0;
  if (!type) return <p role="alert">This question can't be answered here.</p>;
  if (type === "choices") {
    const ticked = Array.isArray(value) ? value : [];
    return (
      // biome-ignore lint/a11y/useSemanticElements: the question's own text names this group
      <div role="group" id={id} aria-labelledby={labelId} aria-describedby={describedBy}>
        {offered(field).map((option, index) => (
          <Label key={option.value} className="fm-choice" htmlFor={`${id}-${index}`}>
            <Checkbox
              id={`${id}-${index}`}
              disabled={disabled}
              checked={ticked.includes(option.value)}
              onCheckedChange={(checked) =>
                change(
                  checked === true
                    ? [...ticked, option.value]
                    : ticked.filter((item) => item !== option.value),
                )
              }
            />
            <span dir="auto">{option.label}</span>
          </Label>
        ))}
        {own}
      </div>
    );
  }
  if (type === "choice" || type === "boolean" || type === "scale") {
    const options = offered(field);
    const clear = !required && text && !disabled && (
      <Button type="button" size="sm" variant="ghost" onClick={() => change("")}>
        Clear answer
      </Button>
    );
    if (options.length > MAX_RADIOS && type === "choice")
      return (
        <div className="fm-actions">
          <Select disabled={disabled} value={text} onValueChange={change}>
            <SelectTrigger
              id={id}
              aria-labelledby={labelId}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              aria-required={required}
            >
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {clear}
          {own}
        </div>
      );
    return (
      <>
        <RadioGroup
          id={id}
          className={type === "scale" ? "fm-scale" : "fm-choices"}
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          aria-required={required}
          disabled={disabled}
          value={text}
          onValueChange={change}
        >
          {options.map((option, index) => (
            <Label key={option.value} className="fm-choice" htmlFor={`${id}-${index}`}>
              <RadioGroupItem id={`${id}-${index}`} value={option.value} />
              <span dir="auto">{option.label}</span>
            </Label>
          ))}
        </RadioGroup>
        {own}
        {clear && <div>{clear}</div>}
      </>
    );
  }
  const common = {
    id,
    disabled,
    value: text,
    "aria-describedby": describedBy,
    "aria-invalid": invalid,
    "aria-required": required,
  };
  if (type === "multiline")
    return (
      <Textarea
        className="fm-paragraph"
        dir="auto"
        {...common}
        rows={4}
        onChange={(event) => change(event.target.value)}
      />
    );
  // Numbers stay text so that a mistyped one is explained rather than silently lost.
  return (
    <Input
      {...common}
      type={type === "date" ? "date" : type === "dateTime" ? "datetime-local" : "text"}
      {...(type === "integer" ? { inputMode: "numeric" as const } : {})}
      {...(type === "decimal" ? { inputMode: "decimal" as const } : {})}
      {...(type === "iri" ? { inputMode: "url" as const, placeholder: "example.org" } : {})}
      onChange={(event) => change(event.target.value)}
    />
  );
}

/** A form as the people answering it see it. The caller keeps what they type. */
export function AnswerForm({
  answerId,
  form,
  inputs,
  chosen,
  change,
  submit,
  submitLabel,
  disabled = false,
  heading: Heading = "h1",
  picture,
  children,
}: {
  /** The same id follows a draft through a reload. A preview has one of its own. */
  answerId?: string;
  form: FormModel;
  inputs: Inputs;
  /** The files that answers name, which can't be kept with what is typed. */
  chosen: ChosenFiles;
  change: (inputs: Inputs) => void;
  /** `asked` is the form without the sections that these answers left out. */
  submit: (values: FormValues, asked: FormModel) => void;
  submitLabel: string;
  disabled?: boolean;
  heading?: "h1" | "h2";
  picture: LoadPicture;
  /** Shown between the last questions and the button. */
  children?: ReactNode;
}) {
  const prefix = useId();
  const [order] = useState(() => answerId ?? crypto.randomUUID());
  const [found, setFound] = useState<Record<string, string>>({});
  const [at, setAt] = useState(0);
  /** What to put the cursor in after the next change of page: a question, or the page itself. */
  const arriving = useRef<string | undefined>(undefined);
  const top = useRef<HTMLDivElement>(null);
  // A section someone's answers leave out is neither shown nor sent.
  const current = formFor(form, inputs);
  // Each section is a page of its own, after the questions outside every section.
  const pages = sections(current).filter(({ fields }) => fields.length);
  const place = Math.min(at, Math.max(0, pages.length - 1));
  const page = pages[place];
  const last = place >= pages.length - 1;
  const idOf = (field: FieldDescriptor) => `${prefix}${field.key}`;
  const onPage = page?.fields.filter((field) => found[field.key]).length ?? 0;
  const required = form.fields.some((field) => field.minCount > 0);
  const focusOn = (field: FieldDescriptor) => {
    const own = document.getElementById(`${idOf(field)}-own`) as HTMLInputElement | null;
    if (own && !own.value.trim()) return own.focus();
    // In a grid, the first row that still needs an answer.
    const row = cellsOf(field).findIndex(({ key }) => !inputs[key]?.length);
    const control = document.getElementById(
      field.rows ? `${idOf(field)}-${Math.max(0, row)}-0` : idOf(field),
    );
    (control?.matches("input,textarea,button")
      ? control
      : control?.querySelector<HTMLElement>("button")
    )?.focus();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only after the page has changed
  useEffect(() => {
    const target = arriving.current;
    arriving.current = undefined;
    if (target === undefined) return;
    const field = form.fields.find(({ key }) => key === target);
    top.current?.scrollIntoView({ block: "start" });
    if (field) focusOn(field);
    else top.current?.focus({ preventScroll: true });
  }, [place]);
  const goTo = (next: number, key = "") => {
    arriving.current = key;
    setAt(next);
  };
  const question = (field: FieldDescriptor) => {
    const shown = inAnswerOrder(field, order);
    const id = idOf(field);
    const type = questionType(field);
    const grouped =
      type === "choices" ||
      type === "choice" ||
      type === "boolean" ||
      type === "scale" ||
      type === "file" ||
      !!field.rows;
    const problem = found[field.key];
    const described = [field.description && `${id}-help`, problem && `${id}-problem`]
      .filter(Boolean)
      .join(" ");
    // Without the right answers, which people aren't given, a question still says what it is worth.
    const worth =
      form.quiz &&
      (worthOf(field) || cellsOf(field).reduce((sum, cell) => sum + (cell.marks ?? 0), 0));
    const answers = (some: Inputs) => {
      change({ ...inputs, ...some });
      if (problem) {
        const { [field.key]: _fixed, ...rest } = found;
        setFound(rest);
      }
    };
    const answer = (key: string, value: string | string[]) => answers({ [key]: value });
    const about = {
      id,
      labelId: `${id}-label`,
      describedBy: described || undefined,
      invalid: !!problem,
      disabled,
    };
    const given = Object.hasOwn(inputs, field.key) ? inputs[field.key] : undefined;
    const words = Object.hasOwn(inputs, otherKey(field)) ? inputs[otherKey(field)] : "";
    const title = (
      <>
        <bdi>{field.label ?? "Question"}</bdi>
        {field.minCount > 0 && (
          <span className="fm-required">
            {" "}
            <span aria-hidden="true">*</span>
            <span className="sr-only">(required)</span>
          </span>
        )}
        {!!worth && <span className="fm-muted fm-worth"> {marksText(worth)}</span>}
      </>
    );
    return (
      <div className="fm-question" key={field.key} data-problem={problem ? "" : undefined}>
        {grouped ? (
          <p id={`${id}-label`} className="fm-question-title">
            {title}
          </p>
        ) : (
          <Label id={`${id}-label`} htmlFor={id} className="fm-question-title">
            {title}
          </Label>
        )}
        {field.description && (
          <p dir="auto" id={`${id}-help`} className="fm-muted">
            {field.description}
          </p>
        )}
        {field.picture && <FormPicture picture={field.picture} load={picture} />}
        {field.rows ? (
          <GridAnswer {...about} field={shown} inputs={inputs} change={answers} />
        ) : field.files ? (
          <FileAnswer
            {...about}
            field={field}
            value={given}
            chosen={chosen}
            change={(tokens) => answer(field.key, tokens)}
          />
        ) : (
          <Control
            {...about}
            field={shown}
            value={given}
            change={(value) => answer(field.key, value)}
            own={
              choseOther(field, inputs) && (
                <Input
                  dir="auto"
                  id={`${id}-own`}
                  className="fm-own"
                  aria-label={`Your own answer to ${field.label ?? "this question"}`}
                  placeholder="Your own answer"
                  disabled={disabled}
                  aria-invalid={!!problem && !words}
                  aria-describedby={problem ? `${id}-problem` : undefined}
                  value={typeof words === "string" ? words : ""}
                  onChange={(event) => answer(otherKey(field), event.target.value)}
                />
              )
            }
          />
        )}
        {problem && (
          <p id={`${id}-problem`} className="fm-problem">
            {problem}
          </p>
        )}
      </div>
    );
  };
  return (
    <form
      noValidate
      className="fm-answer"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !answerable(form)) return;
        const all = problems(current, inputs, validate);
        // Going on asks only about this page; sending asks about every page.
        const now = last ? asked(current) : (page?.fields ?? []);
        const next = Object.fromEntries(
          now.flatMap(({ key }) => (all[key] ? [[key, all[key]]] : [])),
        );
        setFound(next);
        const first = now.find((field) => next[field.key]);
        if (!first) {
          if (last) submit(toValues(current, inputs), current);
          else goTo(place + 1);
          return;
        }
        const on = pages.findIndex(({ fields }) => fields.includes(first));
        if (on === place) focusOn(first);
        else goTo(on, first.key);
      }}
    >
      <div
        ref={top}
        tabIndex={-1}
        className="fm-answer-page"
        {...(pages.length > 1
          ? { role: "group", "aria-label": `Page ${place + 1} of ${pages.length}` }
          : {})}
      >
        <header className="fm-answer-head">
          {place === 0 && form.picture && <FormPicture picture={form.picture} load={picture} />}
          <Heading>{form.label ?? "Untitled form"}</Heading>
          {place === 0 && form.description && (
            <p dir="auto" className="fm-description">
              {form.description}
            </p>
          )}
          {required && (
            <p className="fm-muted">
              <span className="fm-required" aria-hidden="true">
                *
              </span>{" "}
              means the question needs an answer.
            </p>
          )}
        </header>
        {pages.length > 1 && (
          <div className="fm-progress">
            <span aria-hidden="true">
              <span style={{ inlineSize: `${((place + 1) / pages.length) * 100}%` }} />
            </span>
            <p className="fm-muted">
              Page {place + 1} of {pages.length}
            </p>
          </div>
        )}
        {page &&
          (page.iri === undefined ? (
            page.fields.map(question)
          ) : (
            <section className="fm-section" aria-label={page.label ?? "Section"}>
              {page.label && <h2 dir="auto">{page.label}</h2>}
              {page.fields.map(question)}
            </section>
          ))}
      </div>
      {!answerable(form) && (
        <p role="alert" className="fm-notice">
          {form.fields.length
            ? "This form asks something that can't be answered on this page."
            : "This form has no questions yet."}
        </p>
      )}
      {last && children}
      <p role="alert" className="fm-problem">
        {onPage > 0 &&
          (onPage === 1
            ? "One answer needs another look."
            : `${onPage} answers need another look.`)}
      </p>
      <div className="fm-actions">
        {place > 0 && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => goTo(place - 1)}
          >
            Back
          </Button>
        )}
        <Button type="submit" disabled={disabled || !answerable(form)}>
          {last ? submitLabel : "Next"}
        </Button>
      </div>
    </form>
  );
}
