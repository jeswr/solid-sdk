// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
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
import { type ReactNode, useId, useRef, useState } from "react";
import { answerable, type Inputs, problems, sectionsFor, toValues } from "../lib/answers";
import { validate } from "../lib/data/store";
import {
  asked,
  type FieldDescriptor,
  type FormModel,
  type FormValues,
  OTHER,
  otherKey,
  questionType,
  scaleSteps,
} from "../lib/questions";

/** Past this many choices, a menu is easier to use than a list of buttons. */
const MAX_RADIOS = 8;

const optionsOf = (field: FieldDescriptor): { value: string; label: string }[] =>
  field.kind === "boolean"
    ? [
        { value: "true", label: "Yes" },
        { value: "false", label: "No" },
      ]
    : (scaleSteps(field)?.map((step) => ({ value: String(step), label: String(step) })) ??
      (field.options ?? [])
        .filter((option) => option.value.trim())
        .map((option) => ({ value: option.value, label: option.label ?? option.value }))
        .concat(field.other ? [{ value: OTHER, label: OTHER }] : []));

function Control({
  field,
  value,
  change,
  own,
  id,
  labelId,
  describedBy,
  invalid,
  disabled,
}: {
  field: FieldDescriptor;
  value: string | string[] | undefined;
  change: (value: string | string[]) => void;
  /** What is written beside "Other". Writing there also chooses it. */
  own: { value: string; change: (text: string, chosen: string | string[]) => void };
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
  const ticked = Array.isArray(value) ? value : [];
  const ownWords = (
    <Input
      id={`${id}-other`}
      className="fm-own"
      aria-label={`${OTHER}: your answer`}
      aria-invalid={invalid && (text === OTHER || ticked.includes(OTHER))}
      placeholder="Your answer"
      disabled={disabled}
      value={own.value}
      onChange={(event) =>
        own.change(
          event.target.value,
          type === "choices" ? [...ticked.filter((item) => item !== OTHER), OTHER] : OTHER,
        )
      }
    />
  );
  /** "Other" has its text beside it, outside the label so that both keep their own names. */
  const beside = (option: string, choice: ReactNode) =>
    field.other && option === OTHER ? (
      <div key={OTHER} className="fm-other">
        {choice}
        {ownWords}
      </div>
    ) : (
      choice
    );
  if (type === "choices") {
    return (
      // biome-ignore lint/a11y/useSemanticElements: the question's own text names this group
      <div role="group" id={id} aria-labelledby={labelId} aria-describedby={describedBy}>
        {optionsOf(field).map((option, index) =>
          beside(
            option.value,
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
              <span>{option.label}</span>
            </Label>,
          ),
        )}
      </div>
    );
  }
  if (type === "choice" || type === "boolean" || type === "scale") {
    const options = optionsOf(field);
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
          {field.other && text === OTHER && ownWords}
          {clear}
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
          {options.map((option, index) =>
            beside(
              option.value,
              <Label key={option.value} className="fm-choice" htmlFor={`${id}-${index}`}>
                <RadioGroupItem id={`${id}-${index}`} value={option.value} />
                <span>{option.label}</span>
              </Label>,
            ),
          )}
        </RadioGroup>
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
    return <Textarea {...common} rows={4} onChange={(event) => change(event.target.value)} />;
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
  form,
  inputs,
  change,
  submit,
  submitLabel,
  disabled = false,
  heading: Heading = "h1",
  children,
}: {
  form: FormModel;
  inputs: Inputs;
  change: (inputs: Inputs) => void;
  submit: (values: FormValues) => void;
  submitLabel: string;
  disabled?: boolean;
  heading?: "h1" | "h2";
  /** Shown between the questions and the button. */
  children?: ReactNode;
}) {
  const prefix = useId();
  const element = useRef<HTMLFormElement>(null);
  const [found, setFound] = useState<Record<string, string>>({});
  const idOf = (field: FieldDescriptor) => `${prefix}${field.key}`;
  const shown = sectionsFor(form, inputs);
  // One in a section that is no longer asked needs nothing.
  const count = shown.flatMap(({ fields }) => fields).filter(({ key }) => found[key]).length;
  const required = shown.some(({ fields }) => fields.some((field) => field.minCount > 0));
  // Sections that follow from an answer come and go below it, which a screen reader can't see.
  const following = shown.filter(({ askedIf, fields }) => askedIf && fields.length);
  const settle = (key: string) => {
    if (!found[key]) return;
    const { [key]: _fixed, ...rest } = found;
    setFound(rest);
  };
  const question = (field: FieldDescriptor) => {
    const id = idOf(field);
    const type = questionType(field);
    const grouped =
      type === "choices" || type === "choice" || type === "boolean" || type === "scale";
    const problem = found[field.key];
    const described = [field.description && `${id}-help`, problem && `${id}-problem`]
      .filter(Boolean)
      .join(" ");
    const title = (
      <>
        {field.label ?? "Question"}
        {field.minCount > 0 && (
          <span className="fm-required">
            {" "}
            <span aria-hidden="true">*</span>
            <span className="sr-only">(required)</span>
          </span>
        )}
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
          <p id={`${id}-help`} className="fm-muted">
            {field.description}
          </p>
        )}
        <Control
          field={field}
          id={id}
          labelId={`${id}-label`}
          describedBy={described || undefined}
          invalid={!!problem}
          disabled={disabled}
          value={Object.hasOwn(inputs, field.key) ? inputs[field.key] : undefined}
          change={(value) => {
            change({ ...inputs, [field.key]: value });
            settle(field.key);
          }}
          own={{
            value: String(
              (Object.hasOwn(inputs, otherKey(field)) && inputs[otherKey(field)]) || "",
            ),
            change: (words, chosen) => {
              change({ ...inputs, [field.key]: chosen, [otherKey(field)]: words });
              settle(field.key);
            },
          }}
        />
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
      ref={element}
      noValidate
      className="fm-answer"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !answerable(form)) return;
        const next = problems(form, inputs, validate);
        setFound(next);
        const first = asked(form).find((field) => next[field.key]);
        if (!first) return submit(toValues(form, inputs));
        const values = toValues(form, inputs);
        const control =
          first.other && values[first.key] !== undefined && !values[otherKey(first)]
            ? document.getElementById(`${idOf(first)}-other`)
            : document.getElementById(idOf(first));
        (control?.matches("input,textarea,button")
          ? control
          : control?.querySelector<HTMLElement>("button")
        )?.focus();
      }}
    >
      <header className="fm-answer-head">
        <Heading>{form.label ?? "Untitled form"}</Heading>
        {form.description && <p className="fm-description">{form.description}</p>}
        {required && (
          <p className="fm-muted">
            <span className="fm-required" aria-hidden="true">
              *
            </span>{" "}
            means the question needs an answer.
          </p>
        )}
      </header>
      <p role="status" className="sr-only">
        {following.map(({ label }) => `More questions below: ${label ?? "Section"}.`).join(" ")}
      </p>
      {shown.map(({ iri, label, fields }) =>
        iri === undefined ? (
          fields.map(question)
        ) : fields.length ? (
          <section key={iri} className="fm-section" aria-label={label ?? "Section"}>
            {label && <h2>{label}</h2>}
            {fields.map(question)}
          </section>
        ) : null,
      )}
      {!answerable(form) && (
        <p role="alert" className="fm-notice">
          {form.fields.length
            ? "This form asks something that can't be answered on this page."
            : "This form has no questions yet."}
        </p>
      )}
      {children}
      <p role="alert" className="fm-problem">
        {count > 0 &&
          (count === 1 ? "One answer needs another look." : `${count} answers need another look.`)}
      </p>
      <div>
        <Button type="submit" disabled={disabled || !answerable(form)}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
