// AUTHORED-BY Codex GPT-6.1-Sol
"use client";

import { isIssuesProject } from "../../lib/issues/model";
import { IssuesTaskStore } from "../../lib/issues/store";
import { storedTask } from "../../lib/views/lookup";
import type { TaskView } from "../../lib/views/types";
import { useTaskData } from "../../state/task-data";
import { useTasksNow } from "../../state/tasks-context";

/** Shared rows and cards use the same document permission as issue detail. */
export function useIssueAccess(task: TaskView) {
  const { store } = useTasksNow()().cache;
  return useTaskData((tasks) => {
    const project = tasks.projects.find((project) => project.url === task.projectUrl);
    const issue = Boolean(project && isIssuesProject(project));
    const item = issue ? storedTask(tasks.tasks[task.projectUrl]?.items, task.url) : undefined;
    return {
      issue,
      readOnly: Boolean(
        project && item && store instanceof IssuesTaskStore && !store.canEdit(project, item),
      ),
    };
  });
}
