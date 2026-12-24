// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import {
  type ProjectImportDraft,
  parseGoogleTasksJson,
  type TaskImportDraft,
} from "../google-tasks";
import { parseTodoistCsv, type TodoistProjectDraft } from "../todoist";
import { readDateText } from "./date-text";
import type { ImportWarning } from "./mapping";

/**
 * A template carries fixed dates; an export of someone's own project carries them in words, with
 * their name and date language on every row. Read the dates, and leave out a name or language that
 * says the same on every task, so descriptions arrive as they were written.
 */
function readExport(
  draft: TodoistProjectDraft,
  timeZone: string,
  now: Date,
): ProjectImportDraft<ImportWarning> {
  const authors = new Set(
    draft.tasks.flatMap((task) => [task.author, ...task.comments.map(({ author }) => author)]),
  );
  authors.delete("");
  // An author given as a WebID is kept: it becomes the task's creator.
  const own = authors.size === 1 && !/^https?:/i.test([...authors].join()) ? "" : undefined;
  const read = new Set<number>();
  const warnings: ImportWarning[] = [];
  const tasks = draft.tasks.map((task): TaskImportDraft => {
    const known = {
      ...task,
      author: own ?? task.author,
      comments: task.comments.map((note) => ({ ...note, author: own ?? note.author })),
    };
    const { dueText, ...dated } = known;
    if (dueText === undefined) return { ...known, dateLang: "" };
    const date = readDateText(dueText, task.dateLang, { now, timeZone });
    if (!date) return known;
    read.add(task.line);
    if (date.fromCompletion) warnings.push({ code: "REPEAT_FROM_COMPLETION", line: task.line });
    return {
      ...(date.fromCompletion ? known : dated),
      dateLang: "",
      due: date.due,
      ...(date.recurrence ? { recurrence: date.recurrence } : {}),
    };
  });
  return {
    ...draft,
    tasks,
    warnings: [
      ...draft.warnings.filter(({ code, line }) => code !== "UNPARSED_DATE" || !read.has(line)),
      ...warnings,
    ],
  };
}

/** Content wins over metadata; metadata still routes malformed files to a useful parser error. */
export function parseTaskImport(
  text: string,
  file: { name: string; type: string; timeZone: string; now?: Date },
): {
  kind: "google" | "todoist";
  projects: readonly (ProjectImportDraft<ImportWarning> & { name: string })[];
} {
  const content = text.trimStart();
  const type = file.type.toLowerCase().replace(/;.*/, "").trim();
  const json = /^[{[]/.test(content);
  const csv = !json && /^[^\r\n]*,/.test(content);
  if (json || (!csv && (/\.json$/i.test(file.name) || type === "application/json"))) {
    return { kind: "google", projects: parseGoogleTasksJson(text).projects };
  }
  if (csv || /\.csv$/i.test(file.name) || type === "text/csv") {
    return {
      kind: "todoist",
      projects: [
        {
          ...readExport(
            parseTodoistCsv(text, { defaultTimeZone: file.timeZone, keepUnreadDates: true }),
            file.timeZone,
            file.now ?? new Date(),
          ),
          name: file.name.replace(/\.csv$/i, ""),
        },
      ],
    };
  }
  throw new TypeError("Unsupported task import file");
}
