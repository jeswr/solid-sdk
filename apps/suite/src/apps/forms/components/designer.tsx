// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Button,
  Checkbox,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import {
  ArrowDown,
  ArrowUp,
  Circle,
  Copy,
  GripVertical,
  Plus,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  addQuestion,
  addSection,
  asked,
  askIf,
  changeType,
  decidingQuestions,
  decisions,
  duplicateQuestion,
  type FieldDescriptor,
  type FormModel,
  follows,
  inSection,
  MAX_SCALE,
  moveQuestion,
  newQuestion,
  OTHER,
  placeQuestion,
  type QuestionType,
  questionType,
  questionTypes,
  removeQuestion,
  removeSection,
  replaceQuestion,
  restoreSection,
  type Section,
  scaleSteps,
  sections,
} from "../lib/questions";

type Change = (form: FormModel) => void;

/** A question as it will look, without anything to fill in. */
function Sketch({ field }: { field: FieldDescriptor }) {
  const type = questionType(field);
  const steps = scaleSteps(field);
  const Mark = type === "choices" ? Square : Circle;
  if (steps)
    return (
      <span className="fm-sketch fm-scale">
        {steps.map((step) => (
          <span key={step} className="fm-sketch-choice">
            <Circle aria-hidden="true" size={16} /> {step}
          </span>
        ))}
      </span>
    );
  const choices = type === "boolean" ? [{ value: "Yes" }, { value: "No" }] : field.options;
  if (choices)
    return (
      <span className="fm-sketch">
        {choices.map((option, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two choices can read the same while written
          <span key={index} className="fm-sketch-choice">
            <Mark aria-hidden="true" size={16} />{" "}
            {("label" in option && option.label) || option.value || "Empty choice"}
          </span>
        ))}
        {field.other && (
          <span className="fm-sketch-choice">
            <Mark aria-hidden="true" size={16} /> {OTHER}…
          </span>
        )}
      </span>
    );
  return (
    <span className="fm-sketch-line">
      {type ? questionTypes[type] : "Another kind of question"}
    </span>
  );
}

function Choices({
  field,
  update,
}: {
  field: FieldDescriptor;
  update: (field: FieldDescriptor) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [focus, setFocus] = useState<number>();
  const options = field.options ?? [];
  useEffect(() => {
    if (focus === undefined) return;
    list.current?.querySelectorAll("input")[focus]?.focus();
    setFocus(undefined);
  }, [focus]);
  const set = (next: typeof options) => update({ ...field, options: next });
  const add = (index: number, values = [""]) => {
    set(
      options.toSpliced(
        index,
        0,
        ...values.map((value) => ({ value, termType: "Literal" as const })),
      ),
    );
    setFocus(index + values.length - 1);
  };
  const remove = (index: number) => {
    set(options.toSpliced(index, 1));
    setFocus(Math.max(0, index - 1));
  };
  const Mark = questionType(field) === "choices" ? Square : Circle;
  return (
    <div className="fm-field">
      <p className="fm-label">Choices</p>
      <ul ref={list} className="fm-options">
        {options.map((option, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a choice is known only by its place
          <li key={index}>
            <Mark aria-hidden="true" size={16} />
            <Input
              aria-label={`Choice ${index + 1}`}
              // A choice another app defined by address keeps it; only its place can change here.
              readOnly={option.termType !== "Literal"}
              value={option.termType === "Literal" ? option.value : (option.label ?? option.value)}
              onChange={(event) =>
                set(options.with(index, { value: event.target.value, termType: "Literal" }))
              }
              onPaste={(event) => {
                const lines = event.clipboardData.getData("text").split(/\r?\n/).filter(Boolean);
                if (lines.length < 2 || option.value || option.termType !== "Literal") return;
                event.preventDefault();
                set(
                  options.toSpliced(
                    index,
                    1,
                    ...lines.map((line) => ({ value: line.trim(), termType: "Literal" as const })),
                  ),
                );
                setFocus(index + lines.length - 1);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  add(index + 1);
                } else if (event.key === "Backspace" && !option.value && options.length > 1) {
                  event.preventDefault();
                  remove(index);
                }
              }}
            />
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={`Remove choice ${index + 1}`}
              disabled={options.length === 1}
              onClick={() => remove(index)}
            >
              <X />
            </IconButton>
          </li>
        ))}
        {field.other && (
          <li>
            <Mark aria-hidden="true" size={16} />
            <span className="fm-other-choice">
              {OTHER} <span className="fm-muted">People write their own answer</span>
            </span>
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={`Remove “${OTHER}”`}
              onClick={() => {
                const { other: _other, ...rest } = field;
                update(rest);
                setFocus(options.length - 1);
              }}
            >
              <X />
            </IconButton>
          </li>
        )}
      </ul>
      <div className="fm-actions">
        <Button size="sm" variant="ghost" onClick={() => add(options.length)}>
          <Plus aria-hidden="true" /> Add choice
        </Button>
        {!field.other && options.every(({ termType }) => termType === "Literal") && (
          <Button size="sm" variant="ghost" onClick={() => update(withOther(field))}>
            <Plus aria-hidden="true" /> Add “{OTHER}”
          </Button>
        )}
      </div>
    </div>
  );
}

/** With "Other", which takes the place of a choice that already says so, or of an empty last one. */
function withOther(field: FieldDescriptor): FieldDescriptor {
  const options = (field.options ?? []).filter(
    ({ value }, index, all) =>
      !/^other(…|\.{3})?$/i.test(value.trim()) && (value.trim() || index < all.length - 1),
  );
  return { ...field, options: options.length ? options : (field.options ?? []), other: true };
}

/** Everyone is asked a section, or only people who gave some answer to a choice before it. */
function AskedOf({ section, form, change }: { section: Section; form: FormModel; change: Change }) {
  const id = useId();
  const iri = section.iri as string;
  const { askedIf } = section;
  const possible = decidingQuestions(form, iri);
  if (!possible.length && !askedIf) return null;
  const question = possible.find(({ path }) => path === askedIf?.path);
  const name = (field: FieldDescriptor) => field.label?.trim() || "Untitled question";
  return (
    <div className="fm-asked-of">
      <div className="fm-field">
        <Label htmlFor={id}>Who is asked this section</Label>
        <Select
          value={askedIf ? (question?.path ?? "gone") : "everyone"}
          onValueChange={(path) => {
            const chosen = possible.find((field) => field.path === path);
            const first = chosen && decisions(chosen)[0]?.value;
            if (path === "everyone") change(askIf(form, iri, undefined));
            else if (first !== undefined) change(askIf(form, iri, { path, answers: [first] }));
          }}
        >
          <SelectTrigger id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="everyone">Everyone</SelectItem>
            {possible.map((field) => (
              <SelectItem key={field.path} value={field.path}>
                It depends on “{name(field)}”
              </SelectItem>
            ))}
            {askedIf && !question && (
              <SelectItem value="gone" disabled>
                It depends on a question that isn't before it
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      </div>
      {askedIf && question && (
        <fieldset className="fm-asked-answers">
          <legend className="fm-label">Asked if the answer is</legend>
          {decisions(question).map(({ value, label }, index) => (
            <Label key={value} className="fm-choice" htmlFor={`${id}-${index}`}>
              <Checkbox
                id={`${id}-${index}`}
                checked={askedIf.answers.includes(value)}
                onCheckedChange={(on) =>
                  change(
                    askIf(form, iri, {
                      path: question.path,
                      answers:
                        on === true
                          ? [...askedIf.answers, value]
                          : askedIf.answers.filter((answer) => answer !== value),
                    }),
                  )
                }
              />
              <span>{label}</span>
            </Label>
          ))}
          {!follows(form, iri) && (
            <p role="alert" className="fm-problem">
              Choose at least one answer. Until then, everyone is asked.
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}

function Limit({
  field,
  name,
  label,
  update,
}: {
  field: FieldDescriptor;
  name: "minLength" | "minInclusive" | "maxInclusive";
  label: string;
  update: (field: FieldDescriptor) => void;
}) {
  const id = useId();
  return (
    <div className="fm-field">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        step={field.kind === "decimal" ? "any" : 1}
        value={field[name] ?? ""}
        onChange={(event) => {
          const { [name]: _old, ...rest } = field;
          const number = event.target.valueAsNumber;
          update(Number.isNaN(number) ? rest : { ...rest, [name]: number });
        }}
      />
    </div>
  );
}

function ScaleEnds({
  field,
  update,
}: {
  field: FieldDescriptor;
  update: (field: FieldDescriptor) => void;
}) {
  const low = field.minInclusive ?? 1;
  const high = field.maxInclusive ?? 5;
  const end = (label: string, value: number, choices: number[], set: (value: number) => void) => (
    <div className="fm-field">
      <Label htmlFor={`${field.key}-${label}`}>{label}</Label>
      <Select value={String(value)} onValueChange={(next) => set(Number(next))}>
        <SelectTrigger id={`${field.key}-${label}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((choice) => (
            <SelectItem key={choice} value={String(choice)}>
              {choice}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
  return (
    <div className="fm-pair">
      {end(
        "From",
        low,
        [...new Set([0, 1, low])].sort((a, b) => a - b),
        (minInclusive) =>
          update({
            ...field,
            minInclusive,
            maxInclusive: Math.min(Math.max(high, minInclusive + 1), minInclusive + MAX_SCALE),
          }),
      )}
      {end(
        "To",
        high,
        Array.from({ length: MAX_SCALE }, (_, index) => low + index + 1),
        (maxInclusive) => update({ ...field, maxInclusive }),
      )}
    </div>
  );
}

function Question({
  field,
  form,
  number,
  active,
  activate,
  change,
  announce,
}: {
  field: FieldDescriptor;
  form: FormModel;
  number: number;
  active: boolean;
  activate: (key: string | undefined) => void;
  change: Change;
  announce: (message: string) => void;
}) {
  const id = useId();
  const total = form.fields.length;
  const words = useRef<HTMLTextAreaElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLButtonElement>(null);
  const wasActive = useRef(false);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: field.key });
  useEffect(() => {
    if (active && !wasActive.current) words.current?.focus();
    wasActive.current = active;
  }, [active]);
  const update = (next: FieldDescriptor) => change(replaceQuestion(form, next));
  const type = questionType(field);
  const name = field.label?.trim() || `Question ${number}`;
  const move = (by: 1 | -1) => {
    const next = moveQuestion(form, field.key, by);
    change(next);
    const place = asked(next).findIndex((item) => item.key === field.key) + 1;
    announce(`${name} is now question ${place} of ${total}.`);
  };
  const all = asked(form);
  const first = all[0]?.key === field.key && !field.group;
  const lastSection = sections(form).at(-1);
  const last = all.at(-1)?.key === field.key && lastSection?.fields.includes(field);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className="fm-card fm-item"
      data-active={active || undefined}
      data-dragging={isDragging || undefined}
    >
      <IconButton
        ref={setActivatorNodeRef}
        variant="ghost"
        size="icon-sm"
        label={`Move ${name}`}
        className="fm-grip"
        {...attributes}
        {...listeners}
      >
        <GripVertical />
      </IconButton>
      {active ? (
        // biome-ignore lint/a11y/useSemanticElements: named by the question itself, not by a legend
        <div
          ref={card}
          role="group"
          aria-label={`Question ${number}`}
          className="fm-editor"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.stopPropagation();
            activate(undefined);
            requestAnimationFrame(() => shown.current?.focus());
          }}
        >
          <div className="fm-editor-top">
            <div className="fm-field">
              <Label htmlFor={`${id}-label`}>Question</Label>
              <Textarea
                ref={words}
                id={`${id}-label`}
                rows={1}
                value={field.label ?? ""}
                onChange={(event) =>
                  update({ ...field, label: event.target.value.replace(/\n/g, " ") })
                }
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  // A question is one line. Its choices come next, ready to be written over.
                  event.preventDefault();
                  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
                  const first = card.current?.querySelector<HTMLInputElement>(".fm-options input");
                  first?.focus();
                  first?.select();
                }}
              />
            </div>
            <div className="fm-field">
              <Label htmlFor={`${id}-type`}>Answer type</Label>
              <Select
                value={type ?? ""}
                onValueChange={(next) => update(changeType(field, next as QuestionType))}
              >
                <SelectTrigger id={`${id}-type`}>
                  <SelectValue placeholder="Another kind" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(questionTypes).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {field.options && <Choices field={field} update={update} />}
          {type === "scale" && <ScaleEnds field={field} update={update} />}
          <div className="fm-field">
            <Label htmlFor={`${id}-help`}>Help text (optional)</Label>
            <Input
              id={`${id}-help`}
              value={field.description ?? ""}
              onChange={(event) => update({ ...field, description: event.target.value })}
            />
          </div>
          {(type === "integer" || type === "decimal") && (
            <div className="fm-pair">
              <Limit field={field} name="minInclusive" label="Lowest (optional)" update={update} />
              <Limit field={field} name="maxInclusive" label="Highest (optional)" update={update} />
            </div>
          )}
          {type === "multiline" && (
            <Limit
              field={field}
              name="minLength"
              label="Fewest characters (optional)"
              update={update}
            />
          )}
          {form.groups.length > 0 && (
            <div className="fm-field">
              <Label htmlFor={`${id}-section`}>Section</Label>
              <Select
                value={field.group ?? "none"}
                onValueChange={(next) =>
                  update(inSection(field, next === "none" ? undefined : next))
                }
              >
                <SelectTrigger id={`${id}-section`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Start of the form</SelectItem>
                  {form.groups.map((group) => (
                    <SelectItem key={group.iri} value={group.iri}>
                      {group.label || "Untitled section"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="fm-editor-foot">
            <Label className="fm-switch" htmlFor={`${id}-required`}>
              <Switch
                id={`${id}-required`}
                checked={field.minCount > 0}
                onCheckedChange={(checked) => update({ ...field, minCount: checked ? 1 : 0 })}
              />
              Needs an answer
            </Label>
            <div className="fm-actions">
              <IconButton
                variant="ghost"
                label={`Move ${name} up`}
                disabled={first}
                onClick={() => move(-1)}
              >
                <ArrowUp />
              </IconButton>
              <IconButton
                variant="ghost"
                label={`Move ${name} down`}
                disabled={!!last}
                onClick={() => move(1)}
              >
                <ArrowDown />
              </IconButton>
              <IconButton
                variant="ghost"
                label={`Duplicate ${name}`}
                onClick={() => {
                  const copy = crypto.randomUUID();
                  change(duplicateQuestion(form, field.key, copy));
                  activate(newQuestion(copy).key);
                }}
              >
                <Copy />
              </IconButton>
              <IconButton
                variant="ghost"
                label={`Delete ${name}`}
                onClick={() => {
                  const next = all[number] ?? all[number - 2];
                  change(removeQuestion(form, field.key));
                  activate(next?.key);
                }}
              >
                <Trash2 />
              </IconButton>
            </div>
          </div>
        </div>
      ) : (
        <div className="fm-shown">
          {/* The button covers the card, so a click anywhere on it starts editing. */}
          <p className="fm-question-title">
            <button
              ref={shown}
              type="button"
              aria-label={`Edit question ${number}: ${field.label?.trim() || "Untitled question"}`}
              onClick={() => activate(field.key)}
            >
              {field.label?.trim() || <span className="fm-muted">Untitled question</span>}
            </button>
            {field.minCount > 0 && (
              <>
                {" "}
                <span aria-hidden="true" className="fm-required">
                  *
                </span>
                <span className="sr-only">Required</span>
              </>
            )}
          </p>
          {field.description && <span className="fm-muted">{field.description}</span>}
          <Sketch field={field} />
        </div>
      )}
    </li>
  );
}

/** Write the questions of a form. The caller saves; `change` receives every edit as it is made. */
export function Designer({
  form,
  latest,
  change,
}: {
  form: FormModel;
  /** The form at the moment it is asked for, which an Undo pressed later needs. */
  latest: () => FormModel;
  change: Change;
}) {
  const [active, setActive] = useState<string | undefined>(() =>
    form.fields.every((field) => !field.label) ? "title" : undefined,
  );
  const [announcement, announce] = useState("");
  const title = useRef<HTMLInputElement>(null);
  const sectionToName = useRef<string | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a form that has just been made
  useEffect(() => {
    if (active === "title") title.current?.select();
  }, []);
  useEffect(() => {
    if (!sectionToName.current) return;
    // Selected, so that its name is typed over "New section".
    const name = document.getElementById(sectionToName.current) as HTMLInputElement | null;
    name?.focus();
    name?.select();
    sectionToName.current = undefined;
  });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const order = asked(form);
  /** Deleting offers the question back, where it was, into whatever the form has become. */
  const changeQuestions: Change = (next) => {
    const gone = form.fields.find((field) => !next.fields.some(({ key }) => key === field.key));
    change(next);
    if (!gone) return;
    const before = order[order.indexOf(gone) - 1];
    toast("Question deleted", {
      action: {
        label: "Undo",
        onClick: () => {
          const now = latest();
          if (now.fields.some(({ key }) => key === gone.key)) return;
          const section = now.groups.some(({ iri }) => iri === gone.group) ? gone.group : undefined;
          const back = addQuestion(now, gone, before?.key);
          // The first question goes back to the front, and each to its own section.
          const placed =
            before || !now.fields[0]
              ? back
              : placeQuestion(back, gone.key, asked(now)[0]?.key ?? "");
          change(
            replaceQuestion(
              placed,
              inSection(placed.fields.find(({ key }) => key === gone.key) ?? gone, section),
            ),
          );
          setActive(gone.key);
        },
      },
    });
  };
  const add = (after?: string, section?: string) => {
    const id = crypto.randomUUID();
    change(addQuestion(form, inSection(newQuestion(id), section), after));
    setActive(newQuestion(id).key);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the button that adds a question
    <div
      className="fm-stack fm-designer"
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        add(order.some(({ key }) => key === active) ? active : order.at(-1)?.key);
      }}
    >
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="fm-card fm-title-card">
        <div className="fm-field">
          <Label htmlFor="fm-title">Form title</Label>
          <Input
            ref={title}
            id="fm-title"
            className="fm-title-input"
            value={form.label ?? ""}
            onChange={(event) => change({ ...form, label: event.target.value })}
          />
        </div>
        <div className="fm-field">
          <Label htmlFor="fm-description">Description (optional)</Label>
          <Textarea
            id="fm-description"
            rows={2}
            value={form.description ?? ""}
            onChange={(event) => change({ ...form, description: event.target.value })}
          />
        </div>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{
          announcements: dragAnnouncements(order),
          screenReaderInstructions: {
            draggable:
              "Press Space to pick up the question, the arrow keys to move it, Space to drop it, or Escape to cancel.",
          },
        }}
        onDragEnd={({ active: moved, over }) => {
          if (over) change(placeQuestion(form, String(moved.id), String(over.id)));
        }}
      >
        <SortableContext items={order.map(({ key }) => key)} strategy={verticalListSortingStrategy}>
          {sections(form).map(({ iri, label, askedIf, fields }, index) => (
            <section
              key={iri ?? "start"}
              className="fm-stack"
              aria-label={
                iri === undefined ? "Questions" : `Section: ${label || "Untitled section"}`
              }
            >
              {iri !== undefined && (
                <div className="fm-section-head">
                  <div className="fm-field">
                    <Label htmlFor={iri}>Section {index}</Label>
                    <Input
                      id={iri}
                      value={label ?? ""}
                      onChange={(event) =>
                        change({
                          ...form,
                          groups: form.groups.map((group) =>
                            group.iri === iri ? { ...group, label: event.target.value } : group,
                          ),
                        })
                      }
                    />
                  </div>
                  <IconButton
                    variant="ghost"
                    label={`Delete section ${label || index}, keeping its questions`}
                    onClick={() => {
                      change(removeSection(form, iri));
                      toast("Section deleted. Its questions are kept.", {
                        action: {
                          label: "Undo",
                          onClick: () => change(restoreSection(latest(), form, iri)),
                        },
                      });
                    }}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              )}
              {iri !== undefined && (
                <AskedOf section={{ iri, label, askedIf, fields }} form={form} change={change} />
              )}
              {fields.length > 0 && (
                <ol className="fm-stack fm-questions">
                  {fields.map((field) => (
                    <Question
                      key={field.key}
                      field={field}
                      form={form}
                      number={order.indexOf(field) + 1}
                      active={active === field.key}
                      activate={setActive}
                      change={changeQuestions}
                      announce={announce}
                    />
                  ))}
                </ol>
              )}
              {fields.some(({ key }) => key === active) && (
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-keyshortcuts="Control+Enter Meta+Enter"
                    title="Ctrl + Enter"
                    onClick={() => add(active)}
                  >
                    <Plus aria-hidden="true" /> Add question after this one
                  </Button>
                </div>
              )}
              {iri !== undefined && !fields.length && (
                <Button variant="outline" onClick={() => add(undefined, iri)}>
                  <Plus aria-hidden="true" /> Add question to this section
                </Button>
              )}
            </section>
          ))}
        </SortableContext>
      </DndContext>
      <div className="fm-actions">
        <Button onClick={() => add(order.at(-1)?.key)}>
          <Plus aria-hidden="true" /> Add question
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            const next = addSection(form, crypto.randomUUID());
            sectionToName.current = next.groups.at(-1)?.iri;
            change(next);
          }}
        >
          Add section
        </Button>
      </div>
    </div>
  );
}

/** Screen-reader announcements name questions by their words and place, never by internal key. */
function dragAnnouncements(order: readonly FieldDescriptor[]) {
  type Item = { id: string | number };
  const place = ({ id }: Item) => order.findIndex((field) => field.key === id);
  const name = (item: Item) => order[place(item)]?.label || "Question";
  const position = (item: Item) => `position ${place(item) + 1} of ${order.length}`;
  return {
    onDragStart: ({ active }: { active: Item }) =>
      `Picked up ${name(active)}, ${position(active)}.`,
    onDragOver: ({ active, over }: { active: Item; over: Item | null }) =>
      over
        ? `${name(active)} is over ${position(over)}.`
        : `${name(active)} is no longer over a position.`,
    onDragEnd: ({ active, over }: { active: Item; over: Item | null }) =>
      over
        ? `${name(active)} was dropped at ${position(over)}.`
        : `${name(active)} was dropped and kept its place.`,
    onDragCancel: ({ active }: { active: Item }) => `Moving ${name(active)} was cancelled.`,
  };
}
