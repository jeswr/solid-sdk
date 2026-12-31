// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import { Bell, Flag, FolderPlus, Mic, Repeat2, Square, Tag, User, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import {
  applyControls,
  type ComposeOverrides,
  preferTyped,
  rebaseKeepText,
  takenAsWritten,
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
import { useMemberNames, useMemberNamesRead } from "../../lib/views/use-member-names";
import { failureMessage } from "../../state/offline";
import { offerNotificationPermission, reminderPromise } from "../../state/reminders";
import {
  addReturned,
  draftKey,
  dropReturned,
  dropSentDraft,
  readDraft,
  readReturned,
  suggestionKey,
  temporaryDraft,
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
  text: string;
  entries: PasteEntry[];
  index: number;
  discarded?: boolean;
  created: Map<number, { task: StoredTask; project: StoredProject }>;
  notices: Promise<{ assignee: string; destination: StoredProject } | undefined>[];
  save?: TaskSave | undefined;
}
/** Choices made with buttons, kept beside the words; dates come back as dates. */
function readChoices(choices: string | undefined): ComposeOverrides | undefined {
  if (!choices) return undefined;
  try {
    return JSON.parse(choices, (key, value) =>
      (key === "date" || key === "time") && typeof value === "string" ? new Date(value) : value,
    ) as ComposeOverrides;
  } catch {
    return undefined;
  }
}
/** "+44 20" is a number and "1 + 2" a sum. */
const mentionsPerson = (text: string) => /(?:^|\s)\+(?![\s\d])/.test(text);
const hasWords = (draft: Record<string, string>) =>
  Boolean(draft.title?.trim() || draft.description?.trim());
/** A task that starts with words from elsewhere. */
export interface GivenTask {
  title: string;
  description: string;
}
interface DraftSave {
  revision: number;
  /** Everything needed to put the form back as it was. */
  kept: Record<string, string>;
  /** The words as typed, which name the draft this save makes unnecessary. */
  typed: { title: string; description: string };
  controls: ComposeOverrides;
  draft: ComposeResult;
  /** The form was closed during this save: its words are not a draft unless it fails. */
  closed?: "sent" | "returned";
  /** The words were given back once: failing again must not offer them again. */
  returned?: true;
  save?: TaskSave | undefined;
}
const parseFailure = "Couldn't interpret this task. Edit the text and try again.";

export function Composer({
  project,
  sectionId,
  due,
  onClose,
  modal = false,
  given,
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
  /**
   * Words from elsewhere, such as an email's subject, to start with. They are taken as they are:
   * a date or label is read only from what the person then types.
   */
  given?: GivenTask | undefined;
  /** Adds sub-tasks of this task, which stay in its project. */
  parent?: StoredTask | undefined;
}) {
  const tasks = useTasks();
  const { cache, projects, webId, offlineAddNotice } = tasks;
  const active = () => tasks.groupSession?.active?.() !== false;
  const mobile = usePhone();
  const [now, setNow] = useState(() => new Date());
  const [first] = useState<NonNullable<ComposeContext["defaults"]>>(() => ({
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
  // A project that was new when this opened has its own address by now.
  const defaults = { ...first, projectUrl: cache.addressOf(first.projectUrl as string) };
  // Each place to add from keeps its own words, so a reload gives them back where they were typed.
  const [day] = useState(due?.allDay ?? "");
  const placeKey = (projectUrl: string) =>
    draftKey(
      webId,
      modal
        ? "quick-add"
        : parent
          ? `${parent.url} sub-task`
          : `${projectUrl} ${sectionId ?? ""} ${day}`.trim(),
    );
  const place = placeKey(project.url);
  // Words from saves that failed after their form had moved on wait here for the next form.
  const unsavedKey = `${place} unsaved`;
  const [opened] = useState<{ fields: Record<string, string>; key?: string | undefined }>(() => {
    if (given) return { fields: { ...given }, key: suggestionKey(place, true, cache) };
    // Typed while this project was new, before it had an address of its own.
    const early = placeKey(cache.firstAddressOf(project.url));
    if (early !== place) {
      const words = readDraft(early, cache);
      if (hasWords(words) && !hasWords(readDraft(place, cache))) {
        if (!writeDraft(place, words)) return { fields: words, key: early };
        writeDraft(early, {}, cache);
      }
      for (const draft of readReturned(`${early} unsaved`, cache)) {
        if (!addReturned(unsavedKey, draft, cache)) break;
        dropReturned(`${early} unsaved`, draft, cache);
      }
    }
    const own = readDraft(place, cache);
    if (hasWords(own)) return { fields: own };
    const [returned] = readReturned(unsavedKey, cache);
    if (returned) return { fields: returned };
    // Mail opens its suggestions over the Inbox, so what was typed there is found from both.
    const inInbox = project.url === cache.inboxUrl && !parent && !sectionId && !day;
    const key = (modal || inInbox) && suggestionKey(draftKey(webId, "quick-add"), false, cache);
    return key ? { key, fields: readDraft(key, cache) } : { fields: {} };
  });
  const restored = opened.fields;
  const storageKey = opened.key ?? place;
  // A save outlives this drawing of the form: it writes to the place the form has by then.
  const latestKey = useRef({ storageKey, unsavedKey });
  latestKey.current = { storageKey, unsavedKey };
  const [text, setText] = useState(restored.title ?? "");
  const [description, setDescription] = useState(restored.description ?? "");
  const [added, setAdded] = useState("");
  const [keepText, setKeepText] = useState(
    () => new Set((restored.literal?.split(" ") ?? []) as ChipId[]),
  );
  const [initial] = useState<ComposeOverrides>(() => (labels?.length ? { labels } : {}));
  const [chosen, setControls] = useState<ComposeOverrides>(() => {
    const choices = readChoices(restored.choices);
    if (!choices) return initial;
    const { projectUrl, ...rest } = choices;
    // The project may have gone since.
    return projects.some((item) => item.url === projectUrl) ? choices : rest;
  });
  const chosenUrl = chosen.projectUrl && cache.addressOf(chosen.projectUrl);
  const controls = useMemo(
    () =>
      chosenUrl && chosenUrl !== chosen.projectUrl ? { ...chosen, projectUrl: chosenUrl } : chosen,
    [chosen, chosenUrl],
  );
  const [discard, setDiscard] = useState<"all" | "paste">();
  const pasteKey = `${place} paste`;
  const [review, setReview] = useState(() => {
    const { text, note } = readDraft(pasteKey, cache);
    return text ? { text, note: note ?? "Check these lines before adding them." } : undefined;
  });
  const [batch, setBatch] = useState<PasteBatch>();
  const [confirmPaste, setConfirmPaste] = useState(false);
  const [pasteFailed, setPasteFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const revision = useRef(0);
  const preparedSave = useRef<DraftSave | undefined>(undefined);
  /** The save on its way, which may be an earlier task's, tried again from its message. */
  const sending = useRef<DraftSave | undefined>(undefined);
  /** The revision Enter was pressed on, while something it needs is still on its way. */
  const enteredAhead = useRef<number | undefined>(undefined);
  const requestCloseRef = useRef<() => void>(() => {});
  const id = useId();
  const [labelName, setLabelName] = useState("");
  // Reading a name asks that person's server, so only this task's project is read, and only once
  // someone is about to be named.
  const [peopleOf, setPeopleOf] = useState(project.url);
  const [assigning, setAssigning] = useState(Boolean(controls.assignee));
  const naming = assigning || mentionsPerson(text);
  /** Pasted lines that name someone, until the names in the projects they go to are read. */
  const [heldPaste, setHeldPaste] = useState<{ text: string; projects: string[] }>();
  const named = [
    ...new Set(
      projects
        .filter(
          ({ url }) => (naming && url === peopleOf) || heldPaste?.projects.includes(url) === true,
        )
        .map(({ tracker }) => tracker.groupMembers)
        .filter((members) => members.some((member) => member !== webId))
        .flat(),
    ),
  ];
  const nameOf = useMemberNames(named);
  const nameOfRef = useRef(nameOf);
  nameOfRef.current = nameOf;
  const namesRead = useMemberNamesRead(named);
  const [waiting, setWaiting] = useState(false);
  const ctx = composeContext(
    projects,
    defaults,
    now,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    inputLocale(),
    nameOf,
    webId,
  );
  ctx.subtask = Boolean(parent);
  if (controls.projectUrl) ctx.projectUrl = controls.projectUrl;
  // Words that came from elsewhere stay as they are; what is typed into them is read as usual.
  const literal = given && text === given.title ? takenAsWritten(text, ctx) : keepText;
  ctx.keepText = literal;
  const kept: Record<string, string> = {
    title: text,
    description,
    ...(controls !== initial && hasWords({ title: text, description })
      ? { choices: JSON.stringify(controls) }
      : {}),
    ...(literal.size && text.trim() ? { literal: [...literal].join(" ") } : {}),
  };
  // Replaying the mount effect must not turn a one-use Mail suggestion into a
  // draft that reappears in Quick add. Keep every edit, including button choices.
  const draftKept = useKeepDraft(storageKey, given && revision.current === 0 ? {} : kept, cache);
  // Reloads never start a second save. Leave the original indentation for review, even if
  // a name lookup or a write was interrupted before we knew which lines were accepted.
  const collecting = batch?.text ?? heldPaste?.text;
  const pasteKept = useKeepDraft(
    pasteKey,
    collecting
      ? {
          text: [collecting, review?.text].filter(Boolean).join("\n"),
          note: "Check which tasks were saved before adding these lines.",
        }
      : review?.text.trim()
        ? review
        : {},
    cache,
  );
  useSentDraft(pasteKey, () => setReview(undefined));
  // This device is full: only the form has these words.
  useEffect(
    () => (draftKept && pasteKept ? undefined : warnBeforeLeaving()),
    [draftKept, pasteKept],
  );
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
    parsed = parseQuickAdd(text, ctx);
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
    const sent = sending.current === preparedSave.current ? sending.current : undefined;
    if (sent?.typed.title === text) {
      // The words on their way are replaced by the next task, which starts with nothing of theirs.
      const fresh = { ...ctx, keepText: new Set<ChipId>() };
      delete fresh.projectUrl;
      setKeepText(fresh.keepText);
      if (description === sent.typed.description) setDescription("");
      if (controls === sent.controls)
        try {
          setControls(preferTyped(initial, parseQuickAdd("", fresh), parseQuickAdd(next, fresh)));
        } catch {
          setControls(initial);
        }
      setAdded("");
      setNow(new Date());
      setText(next);
      return;
    }
    try {
      setKeepText(rebaseKeepText(text, next, literal, ctx));
      // What was typed last wins over a choice made earlier with a button.
      const typed = parseQuickAdd(next, ctx);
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
      ? cache.addressOf(result.project.url)
      : result.project?.kind === "create"
        ? "__create__"
        : project.url;
  const candidates = ctx.people?.(projectValue) ?? [];
  const people = [...new Map(candidates.map((person) => [person.webId, person.label]))];
  useEffect(() => setPeopleOf(projectValue), [projectValue]);
  const namesPending = naming && people.length > 0 && (peopleOf !== projectValue || !namesRead);
  const focus = () => requestAnimationFrame(() => input.current?.focus());
  /** After a save: never away from where the next task is being written or its date chosen. */
  const returnFocus = () =>
    requestAnimationFrame(() => {
      const title = input.current;
      const active = document.activeElement;
      if (
        !active ||
        active.contains(title) ||
        (title?.form?.contains(active) && !active.matches("input, textarea"))
      )
        title?.focus();
    });
  const dictation = useDictation((transcript) => {
    editText([text.trimEnd(), transcript].filter(Boolean).join(" "));
    focus();
  });
  useEffect(() => {
    // They are shown by the next form that opens empty, not by one that came filled in.
    if (given) return;
    const [returned] = readReturned(unsavedKey, cache);
    if (
      returned &&
      !hasWords(readDraft(storageKey, cache)) &&
      (writeDraft(storageKey, returned, cache) || temporaryDraft(unsavedKey, cache))
    ) {
      dropReturned(unsavedKey, returned, cache);
    }
  }, [given, storageKey, unsavedKey, cache]);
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
    if (waiting) {
      enteredAhead.current = undefined;
      setWaiting(false);
    }
    // What is on its way to the pod needs no question; if it fails, the words come back as a draft.
    if (sending.current?.revision === revision.current && !review && !collecting) {
      sending.current.closed = "sent";
      writeDraft(storageKey, {}, cache);
      onClose();
    } else if (text.trim() || description.trim() || collecting || review?.text.trim())
      setDiscard("all");
    else onClose();
  };
  requestCloseRef.current = requestClose;
  // The owning Dialog sees Escape before the input. Both paths use the same discard guard.
  const remove = (chip: Chip) => {
    revision.current++;
    const removed = removeChip(text, chip, literal);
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
    paste?: PasteBatch,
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
          const targetUrl = cache.addressOf(
            draft.project?.kind === "existing" ? draft.project.url : defaults.projectUrl,
          );
          target =
            snapshot.projects.find((item) => item.url === targetUrl) ??
            (targetUrl === project.url ? project : undefined);
          target &&= await cache.savedProject(target);
        }
        if (!target || !active()) return undefined;
        target = await cache.ensureLabels(
          target,
          draft.labels.map((label) => label.name),
          onRetry,
        );
        if (!target || !active()) return undefined;
        await cache.settleTasks(target, cache.getSnapshot().tasks[target.url]?.status === "error");
        if (!active()) return undefined;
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
      if (!task || !destination || !active()) return undefined;
      const { assignee } = task.task;
      if (!announced && assignee && assignee !== webId) {
        const assignment = { assignee, destination };
        const told = tellAssignee(tasks, destination, task).catch(() => false);
        if (paste) paste.notices.push(told.then((sent) => (sent ? undefined : assignment)));
        else
          void told.then((sent) => {
            if (!sent && active()) missedNotice(assignment, false);
          });
      }
      if (!announced && !paste && destination.url !== project.url)
        toast.success(`Added to ${destination.tracker.title}`);
      announced = true;
      return { task, project: destination };
    };
  }
  function missedNotice(
    { assignee, destination }: { assignee: string; destination: StoredProject },
    many: boolean,
  ) {
    const what = many ? "these tasks" : "this";
    toast.success(
      `${nameOfRef.current(assignee)} will see ${what} when they open ${destination.tracker.title ?? "the project"}`,
    );
  }
  // Delivery remains per task. Summarise the results once, off the save
  // path, even when a retry completed the batch or the replies came late.
  async function reportPaste(pending: PasteBatch) {
    const missed = (await Promise.all(pending.notices)).filter((item) => item !== undefined);
    if (!active()) return;
    const [first] = missed;
    if (first) {
      if (
        missed.every(
          ({ assignee, destination }) =>
            assignee === first.assignee && destination.url === first.destination.url,
        )
      )
        missedNotice(first, missed.length > 1);
      else toast.success("Tasks saved. Not everyone was notified.");
      return;
    }
    const places = new Map(
      [...pending.created.values()].map(({ project }) => [project.url, project.tracker.title]),
    );
    if (places.size > 1)
      toast.success(`Added ${pending.index} tasks across ${places.size} projects`);
    else if (!places.has(project.url))
      toast.success(`Added to ${places.values().next().value ?? "the project"}`);
  }
  async function submit() {
    if (offlineAddNotice || parseError || !result.canSubmit || batch) return;
    if (namesPending || heldPaste) {
      // "+Ben" can't be read until the names are here; the effect below submits then.
      enteredAhead.current = revision.current;
      setWaiting(true);
      return;
    }
    setWaiting(false);
    if (busyRef.current) {
      // The next task, typed and entered while this one is still being saved.
      if (sending.current?.revision !== revision.current) enteredAhead.current = revision.current;
      return;
    }
    if (preparedSave.current?.revision !== revision.current) {
      // Capture a fresh interpretation once; retries keep this submission and its reservations.
      const current = { ...ctx, now: new Date() };
      try {
        const draft = applyControls(parseQuickAdd(text, current), controls, current, text);
        if (!draft.canSubmit) return;
        preparedSave.current = {
          revision: revision.current,
          typed: { title: text, description },
          controls,
          kept,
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
    if (enteredAhead.current === undefined) return;
    // Typing on after Enter takes it back: a half-written title must not be saved.
    const changed = enteredAhead.current !== revision.current;
    if (!changed && (busy || namesPending || heldPaste || batch)) return;
    enteredAhead.current = undefined;
    setWaiting(false);
    if (!changed) void submit();
  });
  useEffect(() => {
    // While the question about discarding is open, the lines wait for its answer.
    if (!heldPaste || !namesRead || discard || busy) return;
    setHeldPaste(undefined);
    takePaste(heldPaste.text);
  });
  function reset() {
    revision.current++;
    preparedSave.current = undefined;
    setText("");
    setDescription("");
    setKeepText(new Set());
    setControls(initial);
    setLabelName("");
    setDiscard((current) => (current === "paste" || review || collecting ? current : undefined));
    setNow(new Date());
  }
  /**
   * The form was closed, or holds the next task, and the save failed: the next form opened there
   * starts with the words.
   */
  function returnWords(prepared: DraftSave) {
    // After signing out nothing more is written for the account.
    if (!active()) return;
    if (!prepared.closed && revision.current === prepared.revision) return;
    if (!prepared.returned && addReturned(latestKey.current.unsavedKey, prepared.kept, cache))
      prepared.returned = true;
    if (prepared.closed) prepared.closed = "returned";
  }
  async function saveDraft(prepared: DraftSave) {
    if (busyRef.current || !active()) return;
    dictation.cancel();
    busyRef.current = true;
    sending.current = prepared;
    setBusy(true);
    try {
      prepared.save ??= prepareSave(
        prepared.draft,
        parent && { task: parent, project },
        () => void saveDraft(prepared),
      );
      const saved = await prepared.save?.();
      if (!active()) return;
      if (saved && prepared.draft.reminders.length) offerNotificationPermission();
      // At once, or an Escape before the next draw still finds the saved words and asks to discard.
      if (saved && revision.current === prepared.revision)
        flushSync(() => {
          reset();
          setAdded(prepared.draft.title);
        });
      if (!saved) returnWords(prepared);
      else if (prepared.closed !== "sent") {
        // Tried again from its message, after the words were given back.
        dropReturned(latestKey.current.unsavedKey, prepared.typed, cache);
        if (!mounted.current) dropSentDraft(latestKey.current.storageKey, prepared.typed, cache);
      }
    } catch (error) {
      if (!active()) return;
      returnWords(prepared);
      toast.error(failureMessage(error));
    } finally {
      sending.current = undefined;
      busyRef.current = false;
      if (active()) {
        setBusy(false);
        returnFocus();
      }
    }
  }
  async function addPaste(pending: PasteBatch) {
    if (
      pending.discarded ||
      busyRef.current ||
      !active() ||
      pending.index === pending.entries.length
    )
      return;
    busyRef.current = true;
    setBusy(true);
    setConfirmPaste(false);
    setPasteFailed(false);
    try {
      while (!pending.discarded && pending.index < pending.entries.length) {
        const entry = pending.entries[pending.index] as PasteEntry;
        const under =
          entry.parentIndex === undefined
            ? parent && { task: parent, project }
            : pending.created.get(entry.parentIndex);
        pending.save ??= prepareSave(entry.result, under, () => void addPaste(pending), pending);
        const saved = await pending.save?.();
        if (!active()) return;
        if (!saved) {
          setPasteFailed(true);
          return;
        }
        pending.created.set(pending.index, saved);
        pending.index++;
        pending.save = undefined;
      }
      setBatch(undefined);
      if (!mounted.current) dropSentDraft(pasteKey, { text: pending.text }, cache);
      setNow(new Date());
      void reportPaste(pending);
      if (pending.entries.some((entry) => entry.result.reminders.length))
        offerNotificationPermission();
    } catch (error) {
      if (!active()) return;
      toast.error(failureMessage(error));
      setPasteFailed(true);
    } finally {
      busyRef.current = false;
      if (active()) {
        setBusy(false);
        returnFocus();
      }
    }
  }
  function plan(pasted: string) {
    // Each line can still name its own project, so the chosen one is only where they start.
    const { projectUrl, ...rest } = ctx;
    return planPaste(pasted, {
      ...rest,
      now: new Date(),
      keepText: new Set(),
      ...(projectUrl && projectUrl !== defaults?.projectUrl
        ? { defaults: { projectUrl, ...(defaults?.due ? { due: defaults.due } : {}) } }
        : {}),
    });
  }
  function startPaste(pasted: string) {
    if (!pasted.trim()) return;
    dictation.cancel();
    if (!mentionsPerson(pasted)) {
      takePaste(pasted);
      return;
    }
    let targets: string[] = [];
    try {
      targets = plan(pasted).flatMap(({ result }) =>
        result.project?.kind === "existing" ? [result.project.url] : [],
      );
    } catch {
      // Report a bad line when the names are ready.
    }
    setHeldPaste({ text: pasted, projects: targets });
  }
  function reviewLines(pasted: string, note: string) {
    setReview((next) => ({ text: [pasted, next?.text].filter(Boolean).join("\n"), note }));
  }
  function takePaste(pasted: string) {
    if (offlineAddNotice) {
      reviewLines(pasted, "Check these lines before adding them.");
      return;
    }
    let entries: PasteEntry[];
    try {
      entries = plan(pasted);
    } catch {
      if (text || description || review || controls !== initial) reviewLines(pasted, parseFailure);
      else editText(pasted.replace(/[\r\n]+/g, " "));
      return;
    }
    if (!entries.length) return;
    if (entries.some((entry) => !entry.result.canSubmit)) {
      reviewLines(pasted, "Every task needs a title. Check each line.");
      return;
    }
    const pending: PasteBatch = {
      text: pasted,
      entries,
      index: 0,
      created: new Map(),
      notices: [],
    };
    setBatch(pending);
    if (needsConfirm(entries.length)) setConfirmPaste(true);
    else void addPaste(pending);
  }
  const canAddLines = review?.text.trim() && !busy && !collecting && !offlineAddNotice;
  function addLines() {
    if (!review || !canAddLines) return;
    setReview(undefined);
    startPaste(review.text);
  }
  const noun = parent ? "sub-task" : "task";
  const add = `Add ${noun}`;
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
        {offlineAddNotice && (
          <p className="tsk-composer-note" role="status" id={`${id}-offline`}>
            {offlineAddNotice}
          </p>
        )}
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
            // Until the names are read, a pick sets the person beside the title: the label it
            // would write is about to change.
            people: namesPending
              ? candidates.map(({ webId, label }) => ({ webId, label }))
              : candidates,
          }}
          invalid={parseError}
          describedBy={
            [offlineAddNotice && `${id}-offline`, parseError && `${id}-error`]
              .filter(Boolean)
              .join(" ") || undefined
          }
          onChange={editText}
          onPick={(suggestion) => {
            if (suggestion.assignee) setAssigning(true);
            editControls((previous) =>
              suggestion.assignee
                ? { ...previous, assignee: suggestion.assignee }
                : suggestion.projectUrl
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
            );
          }}
          onSubmit={() => void submit()}
          onEscape={requestClose}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text/plain");
            if (!/[\r\n]/.test(pasted)) return;
            event.preventDefault();
            if (!pasted.trim()) return;
            if (busyRef.current || collecting || review || offlineAddNotice) {
              setReview((previous) => ({
                text: [previous?.text, pasted].filter(Boolean).join("\n"),
                note: "Check these lines before adding them.",
              }));
            } else {
              startPaste(pasted);
            }
          }}
        />
        <div className="tsk-composer-description">
          <span aria-hidden="true">
            {description || "Description"}
            {"\u200b"}
          </span>
          <textarea
            dir="auto"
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
                  let kept = literal;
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
                dir="auto"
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
              <DropdownMenu onOpenChange={(open) => open && setAssigning(true)}>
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
        {(!draftKept || !pasteKept) && (
          <p role="alert" className="tsk-composer-note">
            {pasteKept
              ? "This tab can’t keep your draft. Add the task before leaving."
              : "This tab can’t keep your pasted lines. Copy them before leaving."}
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
            <Button
              type="button"
              disabled={Boolean(offlineAddNotice)}
              onClick={() => void addPaste(batch)}
            >
              Retry remaining tasks
            </Button>
          </div>
        )}
        {review && (
          <div className="tsk-paste-review">
            <p className="tsk-composer-note" id={`${id}-paste`} role="alert">
              {review.note}
            </p>
            <Textarea
              aria-label="Pasted tasks"
              aria-describedby={`${id}-paste`}
              dir="auto"
              rows={3}
              value={review.text}
              onChange={(event) => setReview({ ...review, text: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  if (!event.nativeEvent.isComposing) addLines();
                }
              }}
            />
            <Button type="button" variant="ghost" onClick={() => setDiscard("paste")}>
              Discard pasted tasks
            </Button>
            <Button type="button" disabled={!canAddLines} onClick={addLines}>
              Add pasted tasks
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
            {busy
              ? "Saving…"
              : waiting || heldPaste
                ? "Reading names…"
                : added
                  ? `Added '${added}'`
                  : ""}
          </span>
          <Button type="button" variant="ghost" onClick={requestClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            // Moving focus to the button would close a phone's keyboard between tasks.
            onMouseDown={(event) => event.preventDefault()}
            disabled={
              parseError ||
              !result.canSubmit ||
              busy ||
              Boolean(batch || heldPaste || offlineAddNotice)
            }
          >
            {add}
          </Button>
        </div>
      </form>
      <AlertDialog
        open={Boolean(discard)}
        onOpenChange={(open) => {
          if (!open) setDiscard(undefined);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {discard === "paste" ? "Discard pasted tasks?" : `Discard ${noun}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {discard === "paste"
                ? "Only these pasted lines will be discarded."
                : batch && busy
                  ? "The task being saved may still be added. Your draft and the remaining lines will be discarded."
                  : review || collecting
                    ? "Your draft and any unsaved pasted lines will be discarded."
                    : `Your ${noun} draft will be discarded.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (discard === "paste") {
                  setReview(undefined);
                  return;
                }
                // A write in flight can still succeed. Never start the next line
                // or let an earlier Retry message restart a discarded list.
                if (batch) batch.discarded = true;
                writeDraft(pasteKey, {}, cache);
                writeDraft(storageKey, {}, cache);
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
          if (!open && !busyRef.current && batch) {
            reviewLines(batch.text, "Check these lines before adding them.");
            setBatch(undefined);
          }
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
          <SheetTitle className="sr-only">{add}</SheetTitle>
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
          <DialogTitle className="sr-only">{add}</DialogTitle>
          {field}
        </DialogContent>
      </Dialog>
    );
  return field;
}
