// AUTHORED-BY Claude Opus 5.6
"use client";
import { Plus, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { StoredProject, StoredTask } from "../lib/model/store";
import { labelColour } from "../lib/views/label-colours";
import type { TaskView } from "../lib/views/types";
import { useTasks } from "../state/tasks-context";
import { LabelDot } from "./label-chip";
import "./labels-field.css";

const keyOf = (name: string) => name.trim().toLowerCase();

/**
 * A task's labels as chips, with one field that finds a label from any project or makes a new
 * one. The list appears while typing, on a click, or on the down arrow.
 */
export function LabelsField({
  stored,
  project,
  view,
}: {
  stored: StoredTask;
  project: StoredProject;
  view: TaskView;
}) {
  const tasks = useTasks();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [announcement, setAnnouncement] = useState("");
  const names = new Map(
    tasks.projects.flatMap((item) =>
      item.tracker.labels.map((label) => [keyOf(label.name), label.name] as const),
    ),
  );
  for (const label of project.tracker.labels) names.set(keyOf(label.name), label.name);
  const selected = project.tracker.labels.filter((label) => view.labelIds.includes(label.id));
  const chosen = new Set(selected.map((label) => keyOf(label.name)));
  const typed = keyOf(query);
  const options = [...names]
    .filter(([key]) => !chosen.has(key) && key.includes(typed))
    .sort(
      ([a], [b]) => Number(b.startsWith(typed)) - Number(a.startsWith(typed)) || a.localeCompare(b),
    )
    .map(([key, name]) => ({ key, name, create: false }));
  if (typed && !names.has(typed)) options.push({ key: typed, name: query.trim(), create: true });
  // Typing marks the first match, so Enter takes it; opening the list alone marks nothing.
  const current = active >= 0 ? Math.min(active, options.length - 1) : typed ? 0 : -1;
  const shown = open && options.length > 0;
  useEffect(() => {
    if (shown && current >= 0)
      document.getElementById(`${id}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [shown, current, id]);

  /** Each change touches one label, so quick successive picks cannot undo one another. */
  const change = async (key: string, name: string, on: boolean, submitted?: string) => {
    // Either failed write must retry the entire intent, including assignment.
    const retry = () => {
      void change(key, name, on, submitted);
    };
    const own = (labels: StoredProject["tracker"]["labels"]) =>
      labels.filter((label) => keyOf(label.name) === key);
    const updated =
      on && !own(project.tracker.labels).length
        ? await tasks.updateProject(
            project,
            (tracker) => {
              if (own(tracker.labels).length) return;
              const original = tasks.projects.flatMap((item) => own(item.tracker.labels))[0];
              tracker.defineCategory("Label", name, undefined, original?.color);
            },
            retry,
          )
        : project;
    if (!updated) return;
    const ids = own(updated.tracker.labels).map((label) => label.id);
    const saved = await tasks.updateTask(
      stored,
      (task) => {
        for (const id of ids)
          if (on) task.types.add(id);
          else task.types.delete(id);
      },
      retry,
    );
    if (!saved) return;
    setAnnouncement(`${name} ${on ? "added" : "removed"}`);
    if (submitted !== undefined) setQuery((current) => (current === submitted ? "" : current));
  };
  const pick = (index: number) => {
    const option = options[index];
    if (!option) return;
    void change(option.key, option.name, true, query);
    // A label being created stays in the field until it is saved, so a failure loses nothing.
    if (!option.create) setQuery("");
    setOpen(false);
    setActive(-1);
    field.current?.focus();
  };
  const remove = (key: string, name: string) => {
    void change(key, name, false);
    field.current?.focus();
  };
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const keydown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setAnnouncement("");
      if (options.length) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive(
          shown && current >= 0
            ? (current + step + options.length) % options.length
            : step > 0
              ? 0
              : options.length - 1,
        );
      }
      setOpen(true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (typed || shown) pick(current);
    } else if (event.key === "Escape" && shown) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Backspace" && !query) {
      const last = selected.at(-1);
      if (last) remove(keyOf(last.name), last.name);
    }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: closes the list when focus leaves the whole field.
    <div
      className="tsk-labels-field"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      {selected.map((label) => (
        <span className="tsk-label-tag" key={label.id}>
          <LabelDot colour={labelColour(label.name, tasks.projects)} />
          <span dir="auto">{label.name}</span>
          <button
            type="button"
            aria-label={`Remove ${label.name}`}
            onClick={() => remove(keyOf(label.name), label.name)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </span>
      ))}
      <input
        ref={field}
        role="combobox"
        aria-label="Labels"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? `${id}-list` : undefined}
        aria-activedescendant={shown && current >= 0 ? `${id}-${current}` : undefined}
        autoComplete="off"
        enterKeyHint="done"
        placeholder={selected.length ? "Add another" : "Add a label"}
        value={query}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(-1);
          setAnnouncement("");
          setOpen(true);
        }}
        onKeyDown={keydown}
      />
      {shown && (
        <div id={`${id}-list`} role="listbox" aria-label="Label suggestions">
          {options.map((option, index) => (
            // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field, which names the active option.
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field handles the arrows and Enter.
            <div
              key={option.key}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === current}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(index)}
            >
              {option.create ? (
                <Plus size={14} aria-hidden="true" />
              ) : (
                <LabelDot colour={labelColour(option.key, tasks.projects)} />
              )}
              {option.create ? `Create ‘${option.name}’` : option.name}
            </div>
          ))}
        </div>
      )}
      <span className="tsk-sr-only" role="status">
        {announcement || (shown ? `${options.length} suggestions` : "")}
      </span>
    </div>
  );
}
