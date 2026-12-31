// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { useConnectionState } from "../../../shell/sync/connection-state";
import { focusAddTask } from "../state/add-focus";
import { useTasks } from "../state/tasks-context";

/** The pod could not be reached and this device has no copy, so an empty list proves nothing. */
export function useUnreadTasks(): boolean {
  const { cache } = useTasks();
  return useConnectionState() !== "online" && cache.store.unread;
}

const TITLE = "Can't reach your tasks";
const retry = (
  <Button variant="outline" onClick={() => location.reload()}>
    Retry
  </Button>
);

/** In place of "Your Inbox is empty", or above the tasks added here meanwhile. */
export function UnreadTasks({ empty, add = focusAddTask }: { empty: boolean; add?: () => void }) {
  const { offlineAddNotice } = useTasks();
  if (empty)
    return (
      <EmptyState
        title={TITLE}
        body={
          offlineAddNotice ??
          "They aren't saved on this device yet. You can still add a task, and it is sent to your pod later."
        }
        primaryAction={
          <Button className="tsk-empty-add" onClick={() => add()}>
            Add task
          </Button>
        }
        secondaryAction={retry}
      />
    );
  return (
    <div className="tsk-unread" role="status">
      <p>{TITLE}. These are only the ones added on this device.</p>
      {retry}
    </div>
  );
}
