// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetTitle,
  TagInput,
  toast,
} from "@jeswr/suite-ui";
import { Bell, Flag, FolderPlus, Mic, Repeat2, Square, Tag, User, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useBackLayer } from "@/shell/lib/back-layer";
import {
  applyControls,
  type ComposeOverrides,
  preferTyped,
  rebaseKeepText,
} from "../../lib/compose/draft";
import { needsConfirm } from "../../lib/compose/paste";
import {
  composeContext,
  type PasteEntry,
  planPaste,
  taskSubmission,
} from "../../lib/compose/planning";
import {
  type Chip,
  type ChipId,
  type ComposeContext,
  type ComposeDue,
  type ComposeResult,
  parseQuickAdd,
  removeChip,
} from "../../lib/compose/quick-add";
import { inputLocale } from "../../lib/format/locale";
import type { StoredProject, StoredTask } from "../../lib/model/store";
import { reminderChoices } from "../../lib/reminders/choices";
import { useMemberNames } from "../../lib/views/use-member-names";
import { offerNotificationPermission, reminderPromise } from "../../state/reminders";
import {
  draftKey,
  dropSentDraft,
  readDraft,
  useKeepDraft,
  useSentDraft,
  writeDraft,
} from "../../state/session-draft";
import { useTasks } from "../../state/tasks-context";
import { tellAssignee } from "../../state/tell-assignee";
import { usePhone } from "../../state/use-phone";
import { DueControl } from "./due-control";
import { TitleField } from "./title-field";
import { useDictation } from "./use-dictation";

export const TASK_PLACEHOLDER = "Add a task… e.g. Pay rent Friday 5pm p2";
const SUBTASK_PLACEHOLDER = "Add a sub-task… e.g. Buy paint Friday p2";
type TaskSave = () => Promise<{ task: StoredTask; project: StoredProject } | undefined>;
interface PasteBatch {
  entries: PasteEntry[];
  index: number;
  created: Map<number, { task: StoredTask; project: StoredProject }>;
  save?: TaskSave | undefined;
}
interface DraftSave {
  revision: number;
  /** The words as typed, which name the draft this save makes unnecessary. */
  typed: { title: string; description: string };
  draft: ComposeResult;
  save?: TaskSave | undefined;
}
const parseFailure = "Couldn't interpret this task. Edit the text and try again.";

export function Composer({
  project,
  sectionId,
  due,
  onClose,
  modal = false,
  labels,
  parent,
}: {
  project: StoredProject;
  sectionId?: string | undefined;
  due?: ComposeDue | undefined;
  onClose: () => void;
  modal?: boolean;
  /** Labels every new task starts with, as in a label's own view. */
  labels?: string[] | undefined;
  /** Adds sub-tasks of this task, which stay in its project. */
  parent?: StoredTask | undefined;
}) {
  const tasks = useTasks();
  const { cache, projects, webId } = tasks;
  const mobile = usePhone();
  const [now, setNow] = useState(() => new Date());
  const [defaults] = useState<ComposeContext["defaults"]>(() => ({
    projectUrl: project.url,
    ...(sectionId
      ? {
          sectionId,
          sectionName:
            project.tracker.sections.find((section) => section.id === sectionId)?.name ?? "Section",
        }
      : {}),
    ...(due ? { due } : {}),
  }));
  // Each place to add from keeps its own words, so a reload gives them back where they were typed.
  const [storageKey] = useState(() =>
    draftKey(
      webId,
      modal
        ? "quick-add"
        : parent
          ? `${parent.url} sub-task`
          : `${project.url} ${sectionId ?? ""} ${due?.allDay ?? ""}`.trim(),
    ),
  );
  const [restored] = useState(() => readDraft(storageKey));
  const [text, setText] = useState(restored.title ?? "");
  const [description, setDescription] = useState(restored.description ?? "");
  useKeepDraft(storageKey, { title: text, description });
  const [added, setAdded] = useState("");
  const [keepText, setKeepText] = useState(new Set<ChipId>());
  const [initial] = useState<ComposeOverrides>(() => (labels?.length ? { labels } : {}));
  const [controls, setControls] = useState<ComposeOverrides>(initial);
  const [discard, setDiscard] = useState(false);
  const [batch, setBatch] = useState<PasteBatch>();
  const [confirmPaste, setConfirmPaste] = useState(false);
  const [pasteFailed, setPasteFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const revision = useRef(0);
  const preparedSave = useRef<DraftSave | undefined>(undefined);
  const enteredAhead = useRef(false);
  const requestCloseRef = useRef<() => void>(() => {});
  const id = useId();
  const [labelName, setLabelName] = useState("");
  const nameOf = useMemberNames(
    projects.flatMap(({ tracker }) =>
      tracker.groupMembers.some((member) => member !== webId) ? tracker.groupMembers : [],
    ),
  );
  const ctx = composeContext(
    projects,
    defaults,
    now,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    inputLocale(),
    nameOf,
    webId,
  );
  ctx.keepText = keepText;
  /** A sub-task goes where its parent is, so a "#" in its title is only text. */
  const interpret = (title: string, context: ComposeContext) => {
    const read = parseQuickAdd(title, context);
    const named = parent && read.chips.find((chip) => chip.kind === "project");
    return named
      ? parseQuickAdd(title, {
          ...context,
          keepText: new Set([...(context.keepText ?? []), named.id]),
        })
      : read;
  };
  let parsed: ComposeResult = {
    title: text,
    priority: 4,
    labels: [],
    reminders: [],
    chips: [],
    canSubmit: false,
  };
  let result = parsed;
  let parseError = false;
  try {
    parsed = interpret(text, ctx);
    result = applyControls(parsed, controls, ctx, text);
  } catch {
    parseError = true;
  }
  const editControls = (change: (previous: ComposeOverrides) => ComposeOverrides) => {
    revision.current++;
    setControls(change);
  };
  const editText = (next: string) => {
    revision.current++;
    try {
      setKeepText(rebaseKeepText(text, next, keepText, ctx));
      // What was typed last wins over a choice made earlier with a button.
      const typed = interpret(next, ctx);
      setControls((previous) => preferTyped(previous, parsed, typed));
    } catch {
      // An invalid previous phrase must not prevent the next edit from recovering.
      setKeepText(new Set());
    }
    setAdded("");
    setNow(new Date());
    setText(next);
  };
  const projectValue =
    result.project?.kind === "existing"
      ? result.project.url
      : result.project?.kind === "create"
        ? "__create__"
        : project.url;
  const people = [
    ...new Map(
      (ctx.people ?? [])
        .filter((person) => person.projectUrl === projectValue)
        .map((person) => [person.webId, person.label]),
    ),
  ];
  const focus = () => requestAnimationFrame(() => input.current?.focus());
  const dictation = useDictation((transcript) => {
    editText([text.trimEnd(), transcript].filter(Boolean).join(" "));
    focus();
  });
  useEffect(() => {
    mounted.current = true;
    input.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);
  // The view changed before the pod answered, and this form opened with words that are now saved.
  useSentDraft(storageKey, reset);
  const requestClose = () => {
    dictation.cancel();
    // What is on its way to the pod needs no question; if it fails, the words come back as a draft.
    if (busyRef.current && !batch && preparedSave.current?.revision === revision.current) onClose();
    else if (text.trim() || description.trim() || batch) setDiscard(true);
    else onClose();
  };
  requestCloseRef.current = requestClose;
  // On a phone Back closes the sheet, or first the question over it.
  useBackLayer(mobile, () => requestCloseRef.current());
  useBackLayer(mobile && discard, () => setDiscard(false));
  // The owning Dialog sees Escape before the input. Both paths use the same discard guard.
  const remove = (chip: Chip) => {
    revision.current++;
    const removed = removeChip(text, chip, keepText);
    setKeepText(removed.keepText);
    setControls((previous) => {
      const next = { ...previous };
      if (chip.kind === "due") delete next.due;
      if (chip.kind === "priority") delete next.priority;
      if (chip.kind === "assignee") delete next.assignee;
      if (chip.kind === "project") delete next.projectUrl;
      if (chip.kind === "label" && next.labels)
        next.labels = next.labels.filter((name) => `@${name}` !== chip.label);
      if (chip.kind === "reminder") {
        // Preserve other reminders when one chip is removed.
        const index = result.chips
          .filter((item) => item.kind === "reminder")
          .findIndex((item) => item.id === chip.id);
        if (next.reminders) next.reminders = next.reminders.filter((_, at) => at !== index);
      }
      return next;
    });
    focus();
  };
  function prepareSave(
    draft: ComposeResult,
    parent?: { task: StoredTask; project: StoredProject },
    onRetry?: () => void,
  ) {
    if (!draft.canSubmit) throw new Error("Every task needs a title");
    let createProject: ReturnType<typeof cache.prepareProjectCreate> | undefined;
    let create: ReturnType<typeof cache.prepareTaskCreate> | undefined;
    let destination: StoredProject | undefined;
    let announced = false;
    return async () => {
      if (!create) {
        const snapshot = cache.getSnapshot();
        let target = parent?.project;
        if (!target && draft.project?.kind === "create") {
          const name = draft.project.name;
          // Once reserved, finish this project operation even if discovery sees its partial write.
          target = createProject
            ? await createProject()
            : snapshot.projects.find(
                (item) => item.tracker.title?.toLowerCase() === name.toLowerCase(),
              );
          if (!target && !createProject) {
            createProject = cache.prepareProjectCreate(name, onRetry);
            target = await createProject();
          }
        } else if (!target) {
          const targetUrl =
            draft.project?.kind === "existing" ? draft.project.url : defaults?.projectUrl;
          target =
            snapshot.projects.find((item) => item.url === targetUrl) ??
            (targetUrl === project.url ? project : undefined);
          target &&= await cache.savedProject(target);
        }
        if (!target) return undefined;
        target = await cache.ensureLabels(
          target,
          draft.labels.map((label) => label.name),
          onRetry,
        );
        if (!target) return undefined;
        await cache.loadTasks(target, cache.getSnapshot().tasks[target.url]?.status === "error");
        if (cache.getSnapshot().tasks[target.url]?.status !== "ready")
          throw new Error("Couldn't load the project's tasks. Try again.");
        create = cache.prepareTaskCreate(
          target,
          taskSubmission(draft, target, parent?.task.task.id),
          onRetry,
        );
        destination = target;
      }
      const task = await create();
      if (!task || !destination) return undefined;
      if (!announced && task.task.assignee) void tellAssignee(tasks, destination, task);
      if (!announced && destination.url !== project.url)
        toast.success(`Added to ${destination.tracker.title}`);
      announced = true;
      return { task, project: destination };
    };
  }
  async function submit() {
    if (parseError || !result.canSubmit || batch) return;
    if (busyRef.current) {
      // The next task, typed and entered while this one is still being saved.
      if (preparedSave.current?.revision !== revision.current) enteredAhead.current = true;
      return;
    }
    if (preparedSave.current?.revision !== revision.current) {
      // Capture a fresh interpretation once; retries keep this submission and its reservations.
      const current = { ...ctx, now: new Date() };
      try {
        const draft = applyControls(interpret(text, current), controls, current, text);
        if (!draft.canSubmit) return;
        preparedSave.current = {
          revision: revision.current,
          typed: { title: text, description },
          draft: description.trim() ? { ...draft, description: description.trim() } : draft,
        };
      } catch {
        toast.error(parseFailure);
        return;
      }
    }
    // Typing the next task replaces these words; if they can't be saved they are still here.
    if (document.activeElement === input.current) input.current?.select();
    await saveDraft(preparedSave.current);
  }
  useEffect(() => {
    if (busy || !enteredAhead.current) return;
    enteredAhead.current = false;
    void submit();
  });
  function reset() {
    revision.current++;
    preparedSave.current = undefined;
    setText("");
    setDescription("");
    setKeepText(new Set());
    setControls(initial);
    setLabelName("");
    setDiscard(false);
    setNow(new Date());
  }
  async function saveDraft(prepared: DraftSave) {
    if (busyRef.current) return;
    dictation.cancel();
    busyRef.current = true;
    setBusy(true);
    try {
      prepared.save ??= prepareSave(
        prepared.draft,
        parent && { task: parent, project },
        () => void saveDraft(prepared),
      );
      const saved = await prepared.save?.();
      if (saved && prepared.draft.reminders.length) offerNotificationPermission();
      if (saved && revision.current === prepared.revision) {
        reset();
        setAdded(prepared.draft.title);
      }
      if (saved && !mounted.current) dropSentDraft(storageKey, prepared.typed);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't add task");
    } finally {
      busyRef.current = false;
      setBusy(false);
      focus();
    }
  }
  async function addPaste(pending: PasteBatch) {
    if (busyRef.current || pending.index === pending.entries.length) return;
    busyRef.current = true;
    setBusy(true);
    setConfirmPaste(false);
    setPasteFailed(false);
    try {
      while (pending.index < pending.entries.length) {
        const entry = pending.entries[pending.index] as PasteEntry;
        const under =
          entry.parentIndex === undefined
            ? parent && { task: parent, project }
            : pending.created.get(entry.parentIndex);
        pending.save ??= prepareSave(entry.result, under, () => void addPaste(pending));
        const saved = await pending.save?.();
        if (!saved) {
          setPasteFailed(true);
          return;
        }
        pending.created.set(pending.index, saved);
        pending.index++;
        pending.save = undefined;
      }
      setBatch(undefined);
      setNow(new Date());
      if (pending.entries.some((entry) => entry.result.reminders.length))
        offerNotificationPermission();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't add tasks");
      setPasteFailed(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
      focus();
    }
  }
  const add = parent ? "Add sub-task" : "Add task";
  const titleLabel = parent ? "Sub-task title" : sectionId ? "Task title in section" : "Task title";
  const chipOf = (kind: Chip["kind"]) => result.chips.find((chip) => chip.kind === kind);
  const removeButton = (chip: Chip) => (
    <button
      type="button"
      className="tsk-chip-remove"
      aria-label={`Remove ${chip.label}`}
      onClick={() => remove(chip)}
    >
      <X size={14} aria-hidden="true" />
    </button>
  );
  const listed = (kind: Chip["kind"], icon?: ReactNode) =>
    result.chips
      .filter((chip) => chip.kind === kind)
      .map((chip) => (
        <span className="tsk-compose-chip" data-invalid={chip.invalid || undefined} key={chip.id}>
          {icon}
          <span>{chip.label}</span>
          {removeButton(chip)}
        </span>
      ));
  const dueChip = chipOf("due");
  const assigneeChip = chipOf("assignee");
  const priorityChip = chipOf("priority");
  const newProject = result.project?.kind === "create" ? result.project.name : undefined;
  const projectChip = chipOf("project");
  const field = (
    <>
      <form
        className="tsk-composer"
        aria-label={add}
        onKeyDown={(event) => {
          if (event.defaultPrevented) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            requestClose();
          } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void submit();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TitleField
          id={id}
          label={titleLabel}
          placeholder={parent ? SUBTASK_PLACEHOLDER : TASK_PLACEHOLDER}
          ref={input}
          text={text}
          chips={parsed.chips}
          context={{
            projects: parent ? [] : ctx.projects,
            labels: ctx.labels,
            sections: parent
              ? []
              : (ctx.sections ?? []).filter((section) => section.projectUrl === projectValue),
            people: (ctx.people ?? []).filter((person) => person.projectUrl === projectValue),
          }}
          invalid={parseError}
          describedBy={parseError ? `${id}-error` : undefined}
          onChange={editText}
          onPick={(suggestion) =>
            editControls((previous) =>
              suggestion.projectUrl
                ? { ...previous, projectUrl: suggestion.projectUrl }
                : {
                    ...previous,
                    labels: [
                      ...new Set([
                        ...result.labels.map((label) => label.name),
                        suggestion.labelName as string,
                      ]),
                    ],
                  },
            )
          }
          onSubmit={() => void submit()}
          onEscape={requestClose}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text/plain");
            if (!/[\r\n]/.test(pasted)) return;
            event.preventDefault();
            if (busyRef.current || batch) return;
            dictation.cancel();
            let entries: PasteEntry[];
            try {
              entries = planPaste(pasted, { ...ctx, now: new Date(), keepText: new Set() });
            } catch {
              editText(pasted.replace(/[\r\n]+/g, " "));
              return;
            }
            if (!entries.length) return;
            if (entries.some((entry) => !entry.result.canSubmit)) {
              toast.error("Every task needs a title");
              return;
            }
            const pending = { entries, index: 0, created: new Map() };
            setBatch(pending);
            if (needsConfirm(entries.length)) setConfirmPaste(true);
            else void addPaste(pending);
          }}
        />
        <div className="tsk-composer-description">
          <span aria-hidden="true">
            {description || "Description"}
            {"\u200b"}
          </span>
          <textarea
            aria-label="Description"
            placeholder="Description"
            rows={1}
            value={description}
            onChange={(event) => {
              revision.current++;
              setDescription(event.target.value);
            }}
          />
        </div>
        <fieldset className="tsk-composer-chips" aria-label="Task properties">
          {!parent && listed("section")}
          <span
            className="tsk-compose-chip"
            data-set={dueChip ? "" : undefined}
            data-invalid={dueChip?.invalid || undefined}
          >
            <DueControl
              label={dueChip?.label ?? "Due"}
              value={result.due}
              context={ctx}
              onChange={(value) => editControls((previous) => ({ ...previous, due: value }))}
            />
            {dueChip && removeButton(dueChip)}
          </span>
          {listed("repeat", <Repeat2 size={16} aria-hidden="true" />)}
          <span className="tsk-compose-chip" data-set={result.priority < 4 ? "" : undefined}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="tsk-chip-button">
                  <Flag
                    size={16}
                    className="tsk-flag"
                    data-priority={result.priority}
                    aria-hidden="true"
                  />
                  <span className={result.priority < 4 ? "tsk-sr-only" : undefined}>Priority</span>
                  <span className={result.priority < 4 ? undefined : "tsk-sr-only"}>
                    {" "}
                    P{result.priority}
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={String(result.priority)}
                  onValueChange={(value) =>
                    editControls((previous) => ({
                      ...previous,
                      priority: Number(value) as 1 | 2 | 3 | 4,
                    }))
                  }
                >
                  {[1, 2, 3, 4].map((level) => (
                    <DropdownMenuRadioItem key={level} value={String(level)}>
                      <Flag
                        size={16}
                        className="tsk-flag"
                        data-priority={level}
                        aria-hidden="true"
                      />
                      P{level}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {priorityChip && removeButton(priorityChip)}
          </span>
          {listed("label")}
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="tsk-chip-button tsk-compose-chip">
                <Tag size={16} aria-hidden="true" />
                Labels
              </button>
            </PopoverTrigger>
            <PopoverContent className="tsk-composer-popover" align="start" aria-label="Labels">
              <TagInput
                label="Labels"
                options={[
                  ...new Set([...ctx.labels, ...result.labels.map((label) => label.name)]),
                ].map((name) => ({ id: name, label: name }))}
                value={result.labels.map((label) => label.name)}
                onChange={(names) => {
                  let kept = keepText;
                  for (const chip of parsed.chips.filter(
                    (chip) => chip.kind === "label" && !names.includes(chip.label.slice(1)),
                  ))
                    kept = removeChip(text, chip, kept).keepText;
                  setKeepText(kept);
                  editControls((previous) => ({ ...previous, labels: names }));
                }}
              />
              <label className="tsk-composer-label" htmlFor={`${id}-label`}>
                New label
              </label>
              <Input
                id={`${id}-label`}
                value={labelName}
                onChange={(event) => {
                  revision.current++;
                  setLabelName(event.target.value);
                }}
              />
              <Button
                type="button"
                disabled={!labelName.trim()}
                onClick={() => {
                  const names = [
                    ...new Set([...result.labels.map((label) => label.name), labelName.trim()]),
                  ];
                  editControls((previous) => ({ ...previous, labels: names }));
                  setLabelName("");
                }}
              >
                Create label
              </Button>
            </PopoverContent>
          </Popover>
          {people.length > 0 && (
            <span className="tsk-compose-chip" data-set={result.assignee ? "" : undefined}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="tsk-chip-button">
                    <User size={16} aria-hidden="true" />
                    {assigneeChip ? assigneeChip.label.slice(1) : "Assignee"}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuRadioGroup
                    value={result.assignee ?? ""}
                    onValueChange={(assignee) =>
                      editControls((previous) => ({ ...previous, assignee: assignee || null }))
                    }
                  >
                    <DropdownMenuRadioItem value="">Nobody</DropdownMenuRadioItem>
                    {people.map(([id, name]) => (
                      <DropdownMenuRadioItem key={id} value={id}>
                        {name}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              {assigneeChip && removeButton(assigneeChip)}
            </span>
          )}
          {listed("reminder", <Bell size={16} aria-hidden="true" />)}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="tsk-chip-button tsk-compose-chip"
                disabled={!result.due}
                title={result.due ? undefined : "Set a due date to add a reminder"}
              >
                <Bell size={16} aria-hidden="true" />
                Reminder
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup
                value={result.reminders[0]?.offset ?? "none"}
                onValueChange={(offset) =>
                  editControls((previous) => ({
                    ...previous,
                    reminders: offset === "none" ? [] : [{ offset }],
                  }))
                }
              >
                <DropdownMenuRadioItem value="none">None</DropdownMenuRadioItem>
                {result.due &&
                  reminderChoices({ due: result.due.date, allDay: result.due.allDay }).map(
                    ({ offset, label }) => (
                      <DropdownMenuRadioItem key={offset} value={offset}>
                        {label}
                      </DropdownMenuRadioItem>
                    ),
                  )}
              </DropdownMenuRadioGroup>
              <p className="tsk-compose-reminder-note">{reminderPromise()}</p>
            </DropdownMenuContent>
          </DropdownMenu>
          {dictation.available && (
            <button
              type="button"
              className="tsk-chip-button tsk-compose-chip"
              title={dictation.listening ? "Finish dictation" : "Dictate task"}
              data-set={dictation.listening ? "" : undefined}
              disabled={busy || Boolean(batch)}
              onClick={dictation.toggle}
            >
              {dictation.listening ? (
                <Square size={16} aria-hidden="true" />
              ) : (
                <Mic size={16} aria-hidden="true" />
              )}
              <span className="tsk-sr-only">
                {dictation.listening ? "Finish dictation" : "Dictate task"}
              </span>
            </button>
          )}
        </fieldset>
        <span className="tsk-sr-only" role="status" aria-live="polite" aria-atomic="true">
          {result.chips
            .map((chip) => `${chip.label}${chip.invalid ? " — requires a due date" : ""}`)
            .join(", ")}
        </span>
        {parseError && (
          <p id={`${id}-error`} role="alert" className="tsk-composer-note">
            {parseFailure}
          </p>
        )}
        {(dictation.available || dictation.message) && (
          <span role="status" className="tsk-composer-note">
            {dictation.listening ? "Listening…" : dictation.message}
          </span>
        )}
        {result.chips.some((chip) => chip.invalid) && (
          <p className="tsk-composer-note">Reminders require a due date.</p>
        )}
        {pasteFailed && batch && (
          <div role="alert">
            <p>
              Added {batch.index} of {batch.entries.length} tasks.
            </p>
            <Button type="button" onClick={() => void addPaste(batch)}>
              Retry remaining tasks
            </Button>
          </div>
        )}
        <div className="tsk-composer-actions">
          {!parent && (
            <span className="tsk-composer-project">
              <Select
                value={projectValue}
                onValueChange={(url) => {
                  // Radix's native form bridge can emit an empty change while its
                  // options update after parsing. It is not a project selection.
                  if (!url) return;
                  editControls((previous) => {
                    const next = { ...previous };
                    if (url === "__create__") delete next.projectUrl;
                    else next.projectUrl = url;
                    return next;
                  });
                }}
              >
                <SelectTrigger aria-label="Project" size="sm">
                  <SelectValue placeholder="Project" />
                </SelectTrigger>
                <SelectContent>
                  {ctx.projects.map((item) => (
                    <SelectItem key={item.url} value={item.url}>
                      {item.title}
                    </SelectItem>
                  ))}
                  {newProject && (
                    <SelectItem value="__create__">
                      <FolderPlus size={16} aria-hidden="true" />
                      Create project '{newProject}'
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
              {projectChip && removeButton(projectChip)}
            </span>
          )}
          <span role="status" className="tsk-composer-status">
            {busy ? "Saving…" : added ? `Added '${added}'` : ""}
          </span>
          <Button type="button" variant="ghost" onClick={requestClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            // Moving focus to the button would close a phone's keyboard between tasks.
            onMouseDown={(event) => event.preventDefault()}
            disabled={parseError || !result.canSubmit || busy || Boolean(batch)}
          >
            {add}
          </Button>
        </div>
      </form>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Discard task?</AlertDialogTitle>
            <AlertDialogDescription>Your task draft will be discarded.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                writeDraft(storageKey, {});
                onClose();
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={confirmPaste}
        onOpenChange={(open) => {
          setConfirmPaste(open);
          if (!open && !busyRef.current) setBatch(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add {batch?.entries.length} tasks?</AlertDialogTitle>
            <AlertDialogDescription>
              Indented lines will be added as sub-tasks.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={focus}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (batch) void addPaste(batch);
              }}
            >
              Add tasks
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
  if (mobile)
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) requestCloseRef.current();
        }}
      >
        <SheetContent
          side="bottom"
          className="tsk-composer-sheet"
          showCloseButton={false}
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            // Escape first closes the title's suggestions, which the field handles itself.
            if (!document.querySelector("[data-suggesting]")) requestCloseRef.current();
          }}
        >
          <SheetTitle className="sr-only">Add task</SheetTitle>
          {field}
        </SheetContent>
      </Sheet>
    );
  if (modal)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestCloseRef.current();
        }}
      >
        <DialogContent
          className="tsk-composer-dialog"
          showCloseButton={false}
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            // Escape first closes the title's suggestions, which the field handles itself.
            if (!document.querySelector("[data-suggesting]")) requestCloseRef.current();
          }}
        >
          <DialogTitle className="sr-only">Add task</DialogTitle>
          {field}
        </DialogContent>
      </Dialog>
    );
  return field;
}
