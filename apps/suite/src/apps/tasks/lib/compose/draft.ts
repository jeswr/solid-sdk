// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "@/lib/dates";
import type { Reminder } from "../model/reminders";
import { fitReminders, reminderLabel } from "../reminders/choices";
import {
  type Chip,
  type ChipId,
  type ChipKind,
  type ComposeContext,
  type ComposeDue,
  type ComposeResult,
  DEFAULT_SECTION,
  parseQuickAdd,
} from "./quick-add";

export interface ComposeOverrides {
  due?: ComposeDue | null;
  priority?: 1 | 2 | 3 | 4;
  projectUrl?: string;
  labels?: string[];
  assignee?: string | null;
  reminders?: Reminder[];
}

/** Controls replace interpretations, while token spans and the parsed title remain intact. */
export function applyControls(
  parsed: ComposeResult,
  controls: ComposeOverrides,
  ctx: ComposeContext,
  text = "",
): ComposeResult {
  const result = { ...parsed, chips: [...parsed.chips] };
  const replace = (kind: ChipKind, labels: string[]) => {
    const original = parsed.chips.filter((chip) => chip.kind === kind);
    result.chips = result.chips.filter((chip) => chip.kind !== kind);
    result.chips.push(
      ...labels.map(
        (label, index): Chip => ({
          id: original[index]?.id ?? `${kind}:${-1 - index}`,
          kind,
          label,
          span: original[index]?.span ?? { start: 0, end: 0 },
        }),
      ),
    );
  };
  if (controls.due !== undefined) {
    if (controls.due) result.due = controls.due;
    else delete result.due;
    // Reuse the parser's relative date copy and time-zone handling.
    const dueChip =
      controls.due &&
      parseQuickAdd("", {
        ...ctx,
        defaults: { due: controls.due },
        keepText: new Set(),
      }).chips.find((chip) => chip.kind === "due");
    replace("due", dueChip ? [dueChip.label] : []);
    // The parser drops reminders without a deadline. A manual date makes those
    // tokens valid again, while previously removed date text stays literal.
    if (controls.due && !parsed.due && controls.reminders === undefined) {
      const scheduled = parseQuickAdd(text, {
        ...ctx,
        defaults: { ...ctx.defaults, due: controls.due },
        keepText: new Set([...(ctx.keepText ?? [])].filter((id) => !id.startsWith("due:"))),
      });
      result.reminders = scheduled.reminders;
      result.chips = result.chips.map((chip) =>
        chip.kind === "reminder" ? { ...chip, invalid: false } : chip,
      );
    }
  }
  if (controls.priority !== undefined) {
    result.priority = controls.priority;
    replace("priority", [`P${controls.priority}`]);
  }
  if (controls.projectUrl !== undefined) {
    result.project = { kind: "existing", url: controls.projectUrl };
    const typed = ctx.sections?.find((section) => section.id === parsed.sectionId);
    if (typed?.projectUrl === controls.projectUrl) {
      // The section named in the title is one of the chosen project's.
    } else if (controls.projectUrl !== ctx.defaults?.projectUrl) {
      delete result.sectionId;
      replace("section", []);
    } else if (ctx.defaults?.sectionId && !ctx.keepText?.has(`section:${DEFAULT_SECTION}`)) {
      result.sectionId = ctx.defaults.sectionId;
      replace("section", [ctx.defaults.sectionName ?? "Section"]);
    }
    replace("project", [
      `#${ctx.projects.find((project) => project.url === controls.projectUrl)?.title ?? "Project"}`,
    ]);
  }
  if (controls.labels !== undefined) {
    result.labels = controls.labels.map((name) => ({ name, existing: ctx.labels.includes(name) }));
    replace(
      "label",
      controls.labels.map((name) => `@${name}`),
    );
  }
  if (controls.assignee !== undefined) {
    delete result.assignee;
    if (controls.assignee) result.assignee = controls.assignee;
  }
  if (controls.assignee !== undefined || controls.projectUrl !== undefined) {
    // Only someone the task's project is shared with can be given it.
    const url = result.project?.kind === "existing" ? result.project.url : undefined;
    const person = url && ctx.people?.(url).find((person) => person.webId === result.assignee);
    if (!person) delete result.assignee;
    replace("assignee", person ? [`+${person.label}`] : []);
  }
  const { due } = result;
  const allDay = due?.allDay;
  const remind = (reminder: Reminder) =>
    `Remind ${
      reminder.time
        ? reminder.time.toLocaleString(dateLocale())
        : reminderLabel(reminder, { allDay }).replace(/^(At|On|The)\b/, (word) =>
            word.toLowerCase(),
          )
    }`;
  if (controls.reminders !== undefined) {
    // Chosen from the menu before the date gained or lost its time.
    result.reminders = fitReminders(controls.reminders, Boolean(allDay));
    replace("reminder", result.reminders.map(remind));
  } else if (allDay) {
    // "1 hour before" has no meaning without a time: it would land at 23:00 the night before.
    const typed = result.reminders;
    let index = 0;
    result.chips = result.chips.map((chip) => {
      if (chip.kind !== "reminder") return chip;
      const reminder = typed[index++];
      return reminder?.offset
        ? { ...chip, label: remind(fitReminders([reminder], true)[0] as Reminder) }
        : chip;
    });
    result.reminders = fitReminders(typed, true);
  }
  if (!result.due) {
    result.reminders = [];
    result.chips = result.chips.map((chip) =>
      chip.kind === "reminder" ? { ...chip, invalid: true } : chip,
    );
  }
  return result;
}

/** Everything the title could be read as, also where one reading hides another. */
function everyChip(text: string, ctx: ComposeContext): Chip[] {
  const found = new Map<ChipId, Chip>();
  for (;;) {
    const chips = parseQuickAdd(text, { ...ctx, keepText: new Set(found.keys()) }).chips.filter(
      (chip) => !found.has(chip.id),
    );
    if (!chips.length) return [...found.values()];
    for (const chip of chips) found.set(chip.id, chip);
  }
}

/** What to leave unread so that the title is taken exactly as it is. */
export function takenAsWritten(text: string, ctx: ComposeContext): Set<ChipId> {
  try {
    // A date that comes from the view, not from the words, still counts.
    const read = everyChip(text, ctx).filter(({ span }) => span.start !== span.end);
    return new Set(read.map(({ id }) => id));
  } catch {
    return new Set();
  }
}

/** Keep removed tokens literal when an edit moves, but does not alter, their spans. */
export function rebaseKeepText(
  before: string,
  after: string,
  kept: Set<ChipId>,
  ctx: ComposeContext,
): Set<ChipId> {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix])
    prefix++;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before.at(-1 - suffix) === after.at(-1 - suffix)
  )
    suffix++;
  const result = new Set<ChipId>();
  const chips = kept.size ? everyChip(before, ctx) : [];
  for (const id of kept) {
    const chip = chips.find((chip) => chip.id === id);
    if (!chip || chip.span.start === chip.span.end) {
      result.add(id);
      continue;
    }
    if (chip.span.end <= prefix) result.add(id);
    else if (chip.span.start >= before.length - suffix)
      result.add(`${chip.kind}:${chip.span.start + after.length - before.length}`);
  }
  return result;
}

/**
 * After an edit, drop a button's choice when the title now says something new of the same kind,
 * and carry label words added to or taken from the title into a chosen set of labels.
 */
export function preferTyped(
  controls: ComposeOverrides,
  before: ComposeResult,
  after: ComposeResult,
): ComposeOverrides {
  const typed = (result: ComposeResult, kind: ChipKind) =>
    result.chips
      .filter((chip) => chip.kind === kind && chip.span.start !== chip.span.end)
      .map((chip) => chip.label);
  const said = (kind: ChipKind) => {
    const now = typed(after, kind);
    return now.length > 0 && now.join("\n") !== typed(before, kind).join("\n");
  };
  const next = { ...controls };
  if (said("due")) delete next.due;
  if (said("priority")) delete next.priority;
  if (said("assignee")) delete next.assignee;
  if (said("project")) delete next.projectUrl;
  if (said("reminder")) delete next.reminders;
  if (next.labels) {
    const old = typed(before, "label");
    const now = typed(after, "label");
    const kept = next.labels.filter(
      (name) => !old.includes(`@${name}`) || now.includes(`@${name}`),
    );
    const added = now.filter((label) => !old.includes(label)).map((label) => label.slice(1));
    next.labels = [...new Set([...kept, ...added])];
  }
  return next;
}
