// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
  Check,
  Circle,
  Copy,
  GripVertical,
  Minus,
  Plus,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { MAX_WORDS } from "../lib/data/extras";
import { type FileKind, fileCounts, fileKinds } from "../lib/files";
import {
  addQuestion,
  addSection,
  asked,
  type Choice,
  changeType,
  conditionFor,
  duplicateQuestion,
  type FieldDescriptor,
  type FormModel,
  type GroupDescriptor,
  hasClosed,
  inSection,
  literal,
  MAX_FIELDS,
  MAX_SCALE,
  markable,
  moveQuestion,
  newQuestion,
  newRowId,
  OTHER,
  offered,
  type Picture,
  placeQuestion,
  type QuestionType,
  questionsBefore,
  questionType,
  questionTypes,
  type Row,
  removeQuestion,
  removeSection,
  replaceQuestion,
  scaleSteps,
  sections,
  shapeOf,
  takesSeveral,
  worthOf,
} from "../lib/questions";
import { marksText } from "../lib/quiz";
import { FormPicture } from "./form-picture";
import { type FormPictures, PictureEditor } from "./picture-editor";
import { QuizSettings, RightAnswer } from "./quiz-editor";
import { WordList } from "./word-list";

type Change = (form: FormModel) => void;
/** The same thing with this picture, or with none. */
function withPicture<T extends { picture?: Picture }>(thing: T, picture: Picture | undefined): T {
  const { picture: _old, ...rest } = thing;
  return (picture ? { ...rest, picture } : rest) as T;
}

/** A question as it will look, without anything to fill in. */
function Sketch({ field, quiz }: { field: FieldDescriptor; quiz: boolean }) {
  const type = questionType(field);
  const steps = scaleSteps(field);
  const Mark = takesSeveral(field) ? Square : Circle;
  if (field.rows)
    return (
      <span className="fm-sketch">
        {field.rows.map(({ id, label }) => (
          <span key={id} className="fm-sketch-choice">
            {label || "Empty row"}
          </span>
        ))}
        <span className="fm-muted">
          Choices: {field.options?.map(({ value }) => value || "Empty choice").join(", ")}
        </span>
      </span>
    );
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
  const choices: { value: string; label?: string; right?: true }[] | undefined =
    type === "boolean" ? [{ value: "Yes" }, { value: "No" }] : field.options;
  if (choices)
    return (
      <span className="fm-sketch">
        {[...choices, ...(field.other ? [literal(OTHER) as Choice] : [])].map((option, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two choices can read the same while written
          <span key={index} className="fm-sketch-choice">
            <Mark aria-hidden="true" size={16} /> {option.label || option.value || "Empty choice"}
            {quiz && option.right && (
              <span className="fm-mark" data-right="">
                <Check aria-hidden="true" size={16} /> Right
              </span>
            )}
          </span>
        ))}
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
  quiz,
  update,
}: {
  field: FieldDescriptor;
  /** Each choice can be ticked as a right answer. */
  quiz: boolean;
  update: (field: FieldDescriptor) => void;
}) {
  const options = field.options ?? [];
  const Sign = takesSeveral(field) ? Square : Circle;
  const sign = <Sign aria-hidden="true" size={16} />;
  return (
    <WordList
      title={field.rows ? "Choices for every row" : "Choices"}
      one="choice"
      // A choice another app defined by address keeps it; only its place can change here.
      items={options.map((option) =>
        option.termType === "Literal"
          ? { text: option.value }
          : { text: option.label ?? option.value, fixed: true },
      )}
      splice={(at, count, words) => {
        const old = options[at];
        const kept = count === 1 && words.length === 1 ? old : undefined;
        update({
          ...field,
          options: options.toSpliced(
            at,
            count,
            ...words.map((value) => ({
              ...literal(value),
              ...(kept?.right && { right: kept.right }),
              ...(kept?.rightIn && { rightIn: kept.rightIn }),
            })),
          ),
        });
      }}
      sign={sign}
      {...(quiz && {
        beside: (at) => {
          const option = options[at] as Choice;
          return (
            <IconButton
              variant="ghost"
              size="icon-sm"
              className="fm-right"
              label={`Choice ${at + 1} is right`}
              aria-pressed={!!option.right}
              onClick={() => {
                const { right, ...plain } = option;
                update({
                  ...field,
                  options: options.with(at, right ? plain : { ...plain, right: true }),
                });
              }}
            >
              <Check />
            </IconButton>
          );
        },
      })}
      last={(focus) =>
        field.other && (
          <li>
            {sign}
            <span className="fm-other">
              Other <span className="fm-muted">(people write their own answer)</span>
            </span>
            <IconButton
              variant="ghost"
              size="icon-sm"
              label="Remove “Other”"
              onClick={() => {
                const { other: _other, ...rest } = field;
                update(rest);
                focus();
              }}
            >
              <X />
            </IconButton>
          </li>
        )
      }
      more={
        !field.other &&
        !field.rows && (
          <Button size="sm" variant="ghost" onClick={() => update({ ...field, other: true })}>
            <Plus aria-hidden="true" /> Add “Other”
          </Button>
        )
      }
    />
  );
}

function Rows({ rows, change }: { rows: readonly Row[]; change: (rows: Row[]) => void }) {
  return (
    <WordList
      title="Rows"
      one="row"
      items={rows.map(({ label }) => ({ text: label }))}
      splice={(at, count, words) =>
        change(
          rows.toSpliced(
            at,
            count,
            ...words.map((label, index) => ({
              // A row keeps its answers when it is reworded. A new one never gets those of an old one.
              ...((index < count && rows[at + index]) || { id: newRowId() }),
              label,
            })),
          ),
        )
      }
      sign={<Minus aria-hidden="true" size={16} />}
    />
  );
}

/** Which files a question asks for, and how many. */
function Files({
  field,
  update,
}: {
  field: FieldDescriptor;
  update: (field: FieldDescriptor) => void;
}) {
  const id = useId();
  const most = field.maxCount ?? 1;
  return (
    <>
      <div className="fm-pair">
        <div className="fm-field">
          <Label htmlFor={`${id}-kind`}>What people can send</Label>
          <Select
            value={field.files ?? "any"}
            onValueChange={(files) => update({ ...field, files: files as FileKind })}
          >
            <SelectTrigger id={`${id}-kind`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(fileKinds).map(([kind, { name }]) => (
                <SelectItem key={kind} value={kind}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="fm-field">
          <Label htmlFor={`${id}-most`}>How many files at most</Label>
          <Select
            value={String(most)}
            onValueChange={(next) => update({ ...field, maxCount: Number(next) })}
          >
            <SelectTrigger id={`${id}-most`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[...new Set([...fileCounts, most])]
                .sort((a, b) => a - b)
                .map((count) => (
                  <SelectItem key={count} value={String(count)}>
                    {count}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="fm-muted">
        Files go into your storage and take up its space, up to 10 MB each. Only you can open them.
        Be careful with files from people you don't know.
      </p>
    </>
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
  pictures,
  changePicture,
}: {
  field: FieldDescriptor;
  form: FormModel;
  number: number;
  active: boolean;
  activate: (key: string | undefined) => void;
  change: Change;
  announce: (message: string) => void;
  pictures: FormPictures | undefined;
  changePicture: (key: string, next: (now: Picture | undefined) => Picture | undefined) => void;
}) {
  const id = useId();
  const total = form.fields.length;
  const words = useRef<HTMLTextAreaElement>(null);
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
  const worth = worthOf(field);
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
                dir="auto"
                ref={words}
                id={`${id}-label`}
                rows={1}
                value={field.label ?? ""}
                onChange={(event) =>
                  update({ ...field, label: event.target.value.replace(/\n/g, " ") })
                }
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
          {pictures && (
            <PictureEditor
              picture={field.picture}
              of={`question ${number}`}
              pictures={pictures}
              change={(next) => changePicture(field.key, next)}
            />
          )}
          {field.rows && <Rows rows={field.rows} change={(rows) => update({ ...field, rows })} />}
          {field.options && (
            <Choices
              field={field}
              quiz={
                !!form.quiz && !form.quiz.unread && !field.rows && !field.manual && markable(field)
              }
              update={update}
            />
          )}
          {field.options && (
            <div className="fm-field">
              <Label className="fm-switch" htmlFor={`${id}-shuffle`}>
                <Switch
                  id={`${id}-shuffle`}
                  checked={!!field.shuffle}
                  aria-describedby={`${id}-shuffle-help`}
                  onCheckedChange={(checked) => {
                    const { shuffle: _shuffle, ...rest } = field;
                    update(checked ? { ...rest, shuffle: true } : rest);
                  }}
                />
                {field.rows ? "Shuffle columns" : "Shuffle choices"}
              </Label>
              <p className="fm-muted" id={`${id}-shuffle-help`}>
                Use a random order for each response.{field.other ? " Other stays last." : ""}
              </p>
            </div>
          )}
          {field.files && <Files field={field} update={update} />}
          {type === "scale" && <ScaleEnds field={field} update={update} />}
          <div className="fm-field">
            <Label htmlFor={`${id}-help`}>Help text (optional)</Label>
            <Input
              dir="auto"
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
          {form.quiz && !form.quiz.unread && <RightAnswer field={field} update={update} />}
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
              {field.rows ? "Needs an answer in every row" : "Needs an answer"}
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
          {field.description && (
            <span dir="auto" className="fm-muted">
              {field.description}
            </span>
          )}
          {field.picture && pictures && (
            <FormPicture picture={field.picture} load={pictures.load} small />
          )}
          <Sketch field={field} quiz={!!form.quiz && !field.manual} />
          {form.quiz && !form.quiz.unread && (field.manual || markable(field)) && (
            <span className="fm-muted">
              {field.manual
                ? `Mark by hand · ${marksText(worth)}`
                : worth
                  ? marksText(worth)
                  : "Not marked: no right answer chosen"}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

/** When people see a section: always, or after giving certain answers to an earlier question. */
function SectionCondition({
  form,
  group,
  update,
}: {
  form: FormModel;
  group: GroupDescriptor;
  update: (group: GroupDescriptor) => void;
}) {
  const id = useId();
  const before = questionsBefore(form, group.iri);
  const { when, ...always } = group;
  const question = before.find(({ path }) => path === when?.question);
  // Without an earlier question to go by, there is nothing to choose.
  if (!before.length && !when) return null;
  return (
    <div className="fm-condition">
      <div className="fm-field">
        <Label htmlFor={`${id}-when`}>Who sees this section</Label>
        <Select
          value={when ? (question?.path ?? "") : "always"}
          onValueChange={(next) =>
            update(
              next === "always" ? always : { ...always, when: { question: next, answers: [] } },
            )
          }
        >
          <SelectTrigger id={`${id}-when`}>
            <SelectValue placeholder="That question isn't asked before this section" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="always">Everyone</SelectItem>
            {before.map((field) => (
              <SelectItem key={field.key} value={field.path}>
                By their answer to “{field.label?.trim() || "Untitled question"}”
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {when && question && (
        <fieldset className="fm-condition-answers">
          <legend className="fm-label">Show it to people who answer</legend>
          {offered(question).map(({ value, label }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two choices can read the same while written
            <Label key={index} className="fm-choice" htmlFor={`${id}-${index}`}>
              <Checkbox
                id={`${id}-${index}`}
                checked={when.answers.includes(value)}
                onCheckedChange={(checked) =>
                  update({
                    ...group,
                    when: {
                      ...when,
                      answers:
                        checked === true
                          ? [...when.answers, value]
                          : when.answers.filter((answer) => answer !== value),
                    },
                  })
                }
              />
              <span>{label}</span>
            </Label>
          ))}
          {!conditionFor(form, group.iri) && (
            <p className="fm-problem">
              Choose at least one answer. Until you do, everyone sees this section.
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}

/** What happens once people have answered, and until when they can. */
function Afterwards({
  form,
  change,
  closed,
  share,
}: {
  form: FormModel;
  change: Change;
  closed: boolean;
  share: () => void;
}) {
  const over = hasClosed(form);
  return (
    <section className="fm-card" aria-labelledby="fm-after">
      <h2 id="fm-after">After the questions</h2>
      <div className="fm-field">
        <Label htmlFor="fm-thanks">Thank-you message (optional)</Label>
        <Textarea
          dir="auto"
          id="fm-thanks"
          rows={2}
          maxLength={MAX_WORDS}
          placeholder="Thanks! We'll be in touch soon."
          value={form.thanks ?? ""}
          onChange={(event) => change({ ...form, thanks: event.target.value })}
        />
      </div>
      <div className="fm-field">
        <Label htmlFor="fm-closes">Last day for answers (optional)</Label>
        <div className="fm-actions">
          <Input
            id="fm-closes"
            type="date"
            className="fm-day"
            aria-invalid={over}
            aria-describedby="fm-closes-help"
            value={form.closes ?? ""}
            onChange={(event) => change(closing(form, event.target.value))}
          />
          {form.closes && (
            <Button size="sm" variant="ghost" onClick={() => change(closing(form, ""))}>
              No last day
            </Button>
          )}
        </div>
        <p id="fm-closes-help" className={over ? "fm-problem" : "fm-muted"}>
          {over
            ? closed
              ? "This day has passed and the form is closed. To take answers again, choose a later day and then open the form in Share."
              : "This day has passed, so nobody can answer. Choose a later day to take answers again."
            : form.closes
              ? "The form stops taking answers when this day ends."
              : "Without one, the form takes answers until you close it in Share."}
        </p>
        {closed && form.closes && !over && (
          <div className="fm-notice" role="status">
            <p>The form is still closed, so nobody can answer yet.</p>
            <Button size="sm" variant="outline" onClick={share}>
              Open it for answers
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
function closing(form: FormModel, day: string): FormModel {
  const { closes: _closes, ...rest } = form;
  return day ? { ...rest, closes: day } : rest;
}

/** Write the questions of a form. The caller saves; `change` receives every edit as it is made. */
export function Designer({
  form,
  latest,
  change: save,
  closed,
  share,
  pictures,
}: {
  form: FormModel;
  /** The form at the moment it is asked for, which an Undo pressed later needs. */
  latest: () => FormModel;
  change: Change;
  /** The form took answers once, and was closed. */
  closed: boolean;
  share: () => void;
  /** Undefined for a form whose storage has no place for pictures. */
  pictures: FormPictures | undefined;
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
    document.getElementById(sectionToName.current)?.focus();
    sectionToName.current = undefined;
  });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const change: Change = (next) => {
    const size = shapeOf(next).fields.length;
    if (size > MAX_FIELDS && size > shapeOf(form).fields.length)
      toast.error("That's more than one form can hold", {
        description: `The most is ${MAX_FIELDS} questions. Each row of a grid and each “Other” counts as one.`,
      });
    else save(next);
  };
  const order = asked(form);
  const shown = sections(form).map((section) => ({
    ...section,
    group: form.groups.find(({ iri }) => iri === section.iri),
  }));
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
  /** Into the form as it has become by the time a picture has arrived. */
  const changePicture = (key: string, next: (now: Picture | undefined) => Picture | undefined) => {
    const now = latest();
    const field = now.fields.find((one) => one.key === key);
    if (field) change(replaceQuestion(now, withPicture(field, next(field.picture))));
  };
  const add = (after?: string, section?: string) => {
    const id = crypto.randomUUID();
    change(addQuestion(form, inSection(newQuestion(id), section), after));
    setActive(newQuestion(id).key);
  };
  return (
    <div className="fm-stack fm-designer">
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="fm-card fm-title-card">
        <div className="fm-field">
          <Label htmlFor="fm-title">Form title</Label>
          <Input
            dir="auto"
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
            dir="auto"
            id="fm-description"
            rows={2}
            value={form.description ?? ""}
            onChange={(event) => change({ ...form, description: event.target.value })}
          />
        </div>
        {pictures && (
          <PictureEditor
            picture={form.picture}
            of="top of the form"
            pictures={pictures}
            change={(next) => {
              const now = latest();
              change(withPicture(now, next(now.picture)));
            }}
          />
        )}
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
          {shown.map(({ iri, label, fields, group }, index) => (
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
                      dir="auto"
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
                    onClick={() => change(removeSection(form, iri))}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              )}
              {group && (
                <SectionCondition
                  form={form}
                  group={group}
                  update={(next) =>
                    change({
                      ...form,
                      groups: form.groups.map((item) => (item.iri === next.iri ? next : item)),
                    })
                  }
                />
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
                      pictures={pictures}
                      changePicture={changePicture}
                    />
                  ))}
                </ol>
              )}
              {fields.some(({ key }) => key === active) && (
                <div>
                  <Button variant="outline" size="sm" onClick={() => add(active)}>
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
        <p className="fm-muted">Each section is a page of its own.</p>
      </div>
      <QuizSettings form={form} change={change} />
      <Afterwards form={form} change={change} closed={closed} share={share} />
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
