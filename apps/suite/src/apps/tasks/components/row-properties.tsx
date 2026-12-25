// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { Button, Popover, PopoverAnchor, PopoverContent } from "@jeswr/suite-ui";
import { RecurrenceEditor } from "@jeswr/suite-ui/date-time";
import { useState } from "react";
import { fromEditorRule, recurrenceAnchor, toEditorRule } from "../lib/detail/recurrence-map";
import { inputLocale } from "../lib/format/locale";
import { localDayKey } from "../lib/views/days";
import { storedTask } from "../lib/views/lookup";
import type { TaskView } from "../lib/views/types";
import { useTasks } from "../state/tasks-context";
import { LabelsField } from "./labels-field";

export function RowProperties({
  task,
  panel,
  onClose,
}: {
  task: TaskView;
  panel: "labels" | "repeat" | undefined;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const focusRow = () =>
    document.querySelector<HTMLElement>(`[data-tsk-row="${CSS.escape(task.url)}"]`)?.focus();
  return (
    <Popover
      open={!!panel}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
          setError("");
        }
      }}
    >
      <PopoverAnchor asChild>
        <span className="tsk-property-anchor" />
      </PopoverAnchor>
      <PopoverContent
        aria-label={panel === "labels" ? "Labels" : "Repeat"}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusRow();
        }}
      >
        <Properties task={task} panel={panel} setError={setError} />
        {error && <p role="alert">{error}</p>}
        <Button type="button" variant="ghost" onClick={onClose}>
          Done
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Read only while the panel is open, so a closed one costs its row nothing. */
function Properties({
  task,
  panel,
  setError,
}: {
  task: TaskView;
  panel: "labels" | "repeat" | undefined;
  setError: (message: string) => void;
}) {
  const tasks = useTasks();
  const stored = storedTask(tasks.tasks[task.projectUrl]?.items, task.url);
  const project = tasks.projects.find((project) => project.url === task.projectUrl);
  return (
    <>
      {panel === "labels" && stored && project && (
        <LabelsField stored={stored} project={project} view={task} />
      )}
      {panel === "repeat" && stored && (
        <RecurrenceEditor
          label="Repeat"
          locale={inputLocale()}
          value={toEditorRule(stored.task.recurrence)}
          startDate={task.allDay ?? localDayKey(task.due ?? new Date())}
          onChange={(rule) => {
            try {
              const due = recurrenceAnchor(task.due ?? new Date(), task.allDay);
              const recurrence = fromEditorRule(rule, due);
              setError("");
              void tasks.updateTask(stored, (task) => {
                if (recurrence && !task.dueDate) task.allDay = localDayKey(due);
                task.recurrence = recurrence;
              });
            } catch (error) {
              setError(error instanceof Error ? error.message : "Couldn't save repeat pattern");
            }
          }}
        />
      )}
    </>
  );
}
