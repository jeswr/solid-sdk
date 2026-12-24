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
import { answerable, type Inputs, problems, toValues } from "../lib/answers";
import { validate } from "../lib/data/store";
import {
  asked,
  type FieldDescriptor,
  type FormModel,
  type FormValues,
  questionType,
  scaleSteps,
  sections,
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
        .map((option) => ({ value: option.value, label: option.label ?? option.value })));

function Control({
  field,
  value,
  change,
  id,
  labelId,
  describedBy,
  invalid,
  disabled,
}: {
  field: FieldDescriptor;
  value: string | string[] | undefined;
  change: (value: string | string[]) => void;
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
        {optionsOf(field).map((option, index) => (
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
          </Label>
        ))}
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
          {options.map((option, index) => (
            <Label key={option.value} className="fm-choice" htmlFor={`${id}-${index}`}>
              <RadioGroupItem id={`${id}-${index}`} value={option.value} />
              <span>{option.label}</span>
            </Label>
          ))}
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
  const count = Object.keys(found).length;
  const required = form.fields.some((field) => field.minCount > 0);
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
            if (problem) {
              const { [field.key]: _fixed, ...rest } = found;
              setFound(rest);
            }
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
        const control = document.getElementById(idOf(first));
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
      {sections(form).map(({ iri, label, fields }) =>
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
