// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
} from "@jeswr/suite-ui";
import { Ellipsis, Filter } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { trackKeyboard } from "@/shell/phone/keyboard";
import { ModelError } from "../lib/model/errors";
import {
  type AnyFilter,
  type FilterDue,
  type FilterQuery,
  filterTasks,
  type SavedFilter,
  savedFilters,
  unwritten,
  writeFilter,
  writtenMatches,
} from "../lib/views/filter-query";
import { projectLabels } from "../lib/views/label-colours";
import { addExample, parseQuery } from "../lib/views/query";
import { queryProjects } from "../lib/views/query-projects";
import type { PriorityLevel, TaskView } from "../lib/views/types";
import { useMemberNames } from "../lib/views/use-member-names";
import { useNow } from "../state/clock";
import { deleteFilter } from "../state/delete-with-undo";
import type { FilterSubmission } from "../state/tasks-cache";
import { useTasks } from "../state/tasks-context";
import "./filters.css";

export const filterHref = (iri: string) => `/tasks/filters/${iri.split("#view-")[1]}`;

const EXAMPLES = [
  ["(today | overdue) & p1", "urgent and due now"],
  ["7 days & !@waiting", "due in the next 7 days without the waiting label"],
  ["#Work & no date", "one project's undated tasks"],
  ["assigned to me & due before: friday", "yours, due before Friday"],
] as const;

/** Everything else the text understands, for people to pick from. */
const WORDS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  [
    "Dates",
    [
      ["overdue", "due before today"],
      ["today", "or tomorrow, yesterday"],
      ["next 7 days", "today and the six days after it"],
      ["no date", "without a due date"],
      ["no time", "all-day tasks and tasks without a date"],
      ["recurring", "tasks that repeat"],
      ["date: next Monday", "due on that day"],
      ["date before: 3 Apr", "due earlier than that day"],
      ["date after: +2 weeks", "due later than that day"],
      ["created: today", "added on that day"],
      ["created before: -30 days", "added over 30 days ago"],
      ["created after: Monday", "added after the most recent Monday"],
    ],
  ],
  [
    "Places and labels",
    [
      ["#Work", "in that project"],
      ["##Work", "in that project or a project inside it"],
      ["/Up next", "in a section with that name"],
      ["no section", "outside every section"],
      ["@home", "with that label"],
      ["@home*", "with a label that starts with home"],
      ["no labels", "without a label"],
    ],
  ],
  [
    "People and the rest",
    [
      ["assigned to: me", "yours"],
      ["assigned to: others", "someone else's"],
      ["assigned to: Mira", "use a first or full name"],
      ["assigned", "given to someone"],
      ["unassigned", "given to nobody yet"],
      ["p1", "highest priority, then p2 and p3"],
      ["p4", "no priority"],
      ["subtask", "tasks inside another task"],
      ["search: milk", "with these words in them"],
      ["all", "every open task"],
    ],
  ],
];

/** Preview and saved list use the same query. Only a name search needs to ask people's
 * servers for their profiles. */
export function useFilterResults(views: readonly TaskView[], query?: AnyFilter) {
  const { projects, webId } = useTasks();
  const now = useNow();
  const text = query?.v === 2 ? query.text : undefined;
  const parsed = useMemo(() => (text === undefined ? undefined : parseQuery(text)), [text]);
  const people = parsed?.usesNames
    ? [
        ...new Set(
          views.flatMap((task) => (task.state === "open" && task.assignee ? [task.assignee] : [])),
        ),
      ]
    : [];
  const nameOf = useMemberNames(people);
  const names = queryProjects(projects);
  const rows = parsed
    ? writtenMatches(views, parsed, { projects: names, now, webId, nameOf })
    : query
      ? filterTasks(views, query, names, now, webId)
      : [];
  return { rows, error: parsed?.error };
}

/** The filter as text, with what it finds as it is typed. */
function WrittenQuery({
  id,
  text,
  leftOut,
  onChange,
}: {
  id: string;
  text: string;
  /** Choices made before that text can't say. */
  leftOut: readonly string[];
  onChange: (text: string) => void;
}) {
  const { views } = useTasks();
  const { rows, error } = useFilterResults(views, { v: 2, text });
  const count = rows.length;
  const field = useRef<HTMLInputElement>(null);
  const insert = (word: string) => {
    const next = addExample(text, word);
    onChange(next);
    field.current?.focus();
    field.current?.setSelectionRange(next.length, next.length);
  };
  return (
    <div className="tsk-filter-written">
      <label htmlFor={`${id}-query`}>
        Show tasks that match
        <Input
          ref={field}
          id={`${id}-query`}
          name="query"
          autoFocus
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          placeholder="today & p1"
          value={text}
          aria-invalid={Boolean(text.trim() && error) || undefined}
          aria-describedby={`${id}-found`}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <p id={`${id}-found`} role="status" data-error={Boolean(text.trim() && error) || undefined}>
        {error ?? `${count} ${count === 1 ? "task matches" : "tasks match"} now`}
      </p>
      {leftOut.length > 0 && <p role="note">Left out of the text: {leftOut.join(" and ")}.</p>}
      <p>
        Use <code>&amp;</code> for and, <code>|</code> for or, <code>!</code> for not, and brackets
        to group. <code>#</code> is a project, <code>@</code> a label and <code>/</code> a section.
        Only open tasks are shown.
      </p>
      <ul aria-label="Examples">
        {EXAMPLES.map(([example, meaning]) => (
          <li key={example}>
            <button type="button" onClick={() => insert(example)}>
              <code>{example}</code>
            </button>{" "}
            {meaning}
          </li>
        ))}
      </ul>
      <details>
        <summary>All the words you can use</summary>
        <p>Choose a word to add it to your filter. Change the names and dates to suit you.</p>
        {WORDS.map(([heading, words]) => (
          <section key={heading} aria-label={heading}>
            <h3>{heading}</h3>
            <ul>
              {words.map(([word, meaning]) => (
                <li key={word}>
                  <button type="button" onClick={() => insert(word)}>
                    <code>{word}</code>
                  </button>{" "}
                  {meaning}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </details>
    </div>
  );
}

/** Uncontrolled form values remain editable drafts until a validated conditional write. */
function FilterDialog({
  filter: initialFilter,
  renameOnly = false,
  onClose,
  returnFocus,
}: {
  filter?: SavedFilter;
  renameOnly?: boolean;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const tasks = useTasks();
  const [filter] = useState(initialFilter);
  const [original] = useState(() =>
    tasks.projects
      .find((project) => project.url === tasks.inboxUrl)
      ?.tracker.savedViews.find((view) => view.iri === filter?.iri),
  );
  const router = useRouter();
  const id = useId();
  /** What was ticked when the text was written from it, to go back to. */
  const [ticked, setTicked] = useState<{ query: FilterQuery; text: string }>();
  const query: FilterQuery = ticked?.query ?? (filter?.query.v === 1 ? filter.query : { v: 1 });
  const [written, setWritten] = useState(filter?.query.v === 2 ? filter.query.text : undefined);
  const form = useRef<HTMLFormElement>(null);
  // PhoneChrome already runs this in the native app. Web dialogs need the
  // same visual viewport inset while the keyboard covers the Save row.
  useEffect(() => {
    if (
      process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" &&
      window.matchMedia("(pointer: coarse)").matches
    )
      return trackKeyboard();
  }, []);
  // The dialog's portal can mount after its parent. Observe it when the form arrives.
  const attachForm = useCallback((element: HTMLFormElement | null) => {
    form.current = element;
    const dialog = element?.closest('[data-slot="dialog-content"]');
    if (!dialog || typeof ResizeObserver === "undefined") return;
    // The keyboard can shrink the dialog after the browser has focused the field.
    const observer = new ResizeObserver(() => {
      const field = document.activeElement;
      if (
        document.documentElement.hasAttribute("data-phone-keyboard") &&
        (window.visualViewport?.scale ?? 1) <= 1.01 &&
        field &&
        form.current?.contains(field)
      )
        field.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(dialog);
    return () => {
      observer.disconnect();
      form.current = null;
    };
  }, []);
  const labels = new Map(
    [...projectLabels(tasks.projects)].map(([key, categories]) => [
      key,
      categories[0]?.name ?? key,
    ]),
  );
  for (const name of query.labels ?? []) labels.set(name.toLowerCase(), name);
  const [busy, setBusy] = useState(false);
  const [submission] = useState<FilterSubmission>({});
  const [copy, setCopy] = useState<FilterSubmission>();
  const [error, setError] = useState("");
  const chosen = (data: FormData): FilterQuery => ({
    v: 1,
    projects: data.getAll("projects").map(String),
    labels: data.getAll("labels").map(String),
    priorities: data.getAll("priorities").map(Number) as PriorityLevel[],
    due: String(data.get("due")) as FilterDue,
    text: String(data.get("text")),
    assignedToMe: data.has("assignedToMe"),
    includeCompleted: data.has("includeCompleted"),
  });
  const title = renameOnly ? "Rename filter" : filter ? "Edit filter" : "New filter";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="tsk-filter-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Save a filter to use it again.</DialogDescription>
        </DialogHeader>
        <form
          ref={attachForm}
          className="tsk-filter-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            const data = new FormData(event.currentTarget);
            const name = String(data.get("name")).trim();
            if (!name) {
              setError("Give your filter a name.");
              form.current?.querySelector<HTMLElement>('[name="name"]')?.focus();
              return;
            }
            const next: AnyFilter =
              renameOnly && filter
                ? filter.query
                : written === undefined
                  ? chosen(data)
                  : { v: 2, text: written.trim() };
            if (next.v === 2 && parseQuery(next.text).error) {
              form.current?.querySelector<HTMLElement>('[name="query"]')?.focus();
              return;
            }
            setBusy(true);
            setError("");
            const saveCopy =
              (event.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "copy"
                ? copy
                : undefined;
            const attempt = saveCopy ?? submission;
            void tasks.cache
              .saveFilter(
                name,
                next,
                saveCopy ? undefined : filter?.iri,
                saveCopy ? undefined : original,
                attempt,
              )
              .then((saved) => {
                if (!saved) {
                  const status = attempt.error instanceof ModelError ? attempt.error.status : 0;
                  if (filter && !saveCopy && status === 412) {
                    setCopy((previous) => previous ?? {});
                    setError("Couldn't save your changes. This filter changed elsewhere.");
                  } else
                    setError(
                      status === 403
                        ? "You don't have access."
                        : "Couldn't save your changes. Try again.",
                    );
                  return;
                }
                onClose();
                if (!renameOnly || saveCopy) router.push(filterHref(saved.iri));
              })
              .finally(() => setBusy(false));
          }}
        >
          <fieldset disabled={busy}>
            <label htmlFor={`${id}-name`}>
              Filter name
              <Input id={`${id}-name`} name="name" required defaultValue={filter?.name ?? ""} />
            </label>
            {!renameOnly && written !== undefined && (
              <>
                <WrittenQuery
                  id={id}
                  text={written}
                  leftOut={ticked ? unwritten(ticked.query, queryProjects(tasks.projects)) : []}
                  onChange={setWritten}
                />
                {written === ticked?.text && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="tsk-filter-switch"
                    onClick={() => setWritten(undefined)}
                  >
                    Back to the lists
                  </Button>
                )}
              </>
            )}
            {!renameOnly && written === undefined && (
              <>
                <fieldset className="tsk-filter-projects">
                  <legend>Projects</legend>
                  <p>Leave all projects unticked to search every project.</p>
                  {tasks.projects.map((project) => (
                    <label key={project.url}>
                      <input
                        type="checkbox"
                        name="projects"
                        value={project.url}
                        defaultChecked={query.projects?.includes(project.url)}
                      />
                      {project.tracker.title ?? "Project"}
                    </label>
                  ))}
                  {query.projects
                    ?.filter((url) => !tasks.projects.some((project) => project.url === url))
                    .map((url) => (
                      <label key={url}>
                        <input type="checkbox" name="projects" value={url} defaultChecked />
                        {url}
                      </label>
                    ))}
                </fieldset>
                <fieldset className="tsk-filter-projects">
                  <legend>Labels</legend>
                  {[...labels].map(([key, name]) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        name="labels"
                        value={name}
                        defaultChecked={query.labels?.some((label) => label.toLowerCase() === key)}
                      />
                      {name}
                    </label>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>Priorities</legend>
                  <div className="tsk-filter-priorities">
                    {[1, 2, 3, 4].map((priority) => (
                      <label key={priority}>
                        <input
                          type="checkbox"
                          name="priorities"
                          value={priority}
                          defaultChecked={query.priorities?.some((value) => value === priority)}
                        />
                        P{priority}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label>
                  Due
                  <select name="due" defaultValue={query.due ?? "any"}>
                    <option value="any">Any due date</option>
                    <option value="overdue">Overdue</option>
                    <option value="today">Today</option>
                    <option value="next7">Next 7 days</option>
                    <option value="none">No due date</option>
                  </select>
                </label>
                <label htmlFor={`${id}-text`}>
                  Text contains
                  <Input id={`${id}-text`} name="text" defaultValue={query.text ?? ""} />
                </label>
                <label className="tsk-filter-check">
                  <input type="checkbox" name="assignedToMe" defaultChecked={query.assignedToMe} />
                  Assigned to me
                </label>
                <label className="tsk-filter-check">
                  <input
                    type="checkbox"
                    name="includeCompleted"
                    defaultChecked={query.includeCompleted}
                  />
                  Include completed
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  className="tsk-filter-switch"
                  onClick={() => {
                    if (!form.current) return;
                    const query = chosen(new FormData(form.current));
                    const text = writeFilter(query, queryProjects(tasks.projects));
                    setTicked({ query, text });
                    setWritten(text);
                  }}
                >
                  Write it as text, with and, or and not
                </Button>
              </>
            )}
          </fieldset>
          <DialogFooter data-form-actions="">
            {error && <p role="alert">{error}</p>}
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
            {copy && (
              <Button type="submit" name="copy" variant="outline" disabled={busy}>
                Save as new
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewFilterButton() {
  const tasks = useTasks();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const inbox = tasks.projects.find((project) => project.url === tasks.inboxUrl);
  return (
    <>
      <button
        ref={button}
        data-new-filter=""
        type="button"
        className="tsk-ghost"
        disabled={!inbox?.etag}
        onClick={() => setOpen(true)}
      >
        <Filter size={16} aria-hidden="true" />
        New filter
      </button>
      {open && (
        <FilterDialog onClose={() => setOpen(false)} returnFocus={() => button.current?.focus()} />
      )}
    </>
  );
}

interface FilterEdit {
  filter: SavedFilter;
  renameOnly: boolean;
  trigger: HTMLButtonElement | null;
}

function FilterRow({
  filter,
  onEdit,
}: {
  filter: SavedFilter;
  onEdit: (edit: FilterEdit) => void;
}) {
  const tasks = useTasks();
  const path = useRoutePathname();
  const router = useRouter();
  const button = useRef<HTMLButtonElement>(null);
  const edit = (renameOnly: boolean) => onEdit({ filter, renameOnly, trigger: button.current });
  const href = filterHref(filter.iri);
  const writable = Boolean(tasks.projects.find((project) => project.url === tasks.inboxUrl)?.etag);
  return (
    <li className="tsk-project-row">
      <Link href={href} aria-current={path === href ? "page" : undefined}>
        <Filter size={18} aria-hidden="true" />
        <span>{filter.name}</span>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            ref={button}
            className="tsk-project-actions"
            label={`Filter actions for ${filter.name}`}
            variant="ghost"
          >
            <Ellipsis size={16} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem disabled={!writable} onSelect={() => edit(true)}>
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!writable} onSelect={() => edit(false)}>
            Edit filter
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!writable}
            onSelect={() => {
              void deleteFilter(filter, tasks).then((deleted) => {
                if (deleted && path === href) router.push("/tasks/inbox");
              });
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export function FiltersSection() {
  const tasks = useTasks();
  // A refresh can remove the row being edited. Keep its draft until the editor is closed.
  const [editing, setEditing] = useState<FilterEdit>();
  const filters = savedFilters(
    tasks.projects.find((project) => project.url === tasks.inboxUrl)?.tracker.savedViews ?? [],
  );
  return (
    <>
      {filters.length > 0 && (
        <section aria-label="Filters">
          <h2 className="tsk-nav-heading">Filters</h2>
          <ul className="tsk-nav-list">
            {filters.map((filter) => (
              <FilterRow key={filter.iri} filter={filter} onEdit={setEditing} />
            ))}
          </ul>
        </section>
      )}
      {editing && (
        <FilterDialog
          filter={editing.filter}
          renameOnly={editing.renameOnly}
          onClose={() => setEditing(undefined)}
          returnFocus={() => {
            if (editing.trigger?.isConnected) editing.trigger.focus();
            else document.querySelector<HTMLButtonElement>("[data-new-filter]")?.focus();
          }}
        />
      )}
    </>
  );
}
