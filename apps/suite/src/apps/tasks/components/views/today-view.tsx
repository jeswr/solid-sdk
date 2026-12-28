// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button } from "@jeswr/suite-ui";
import { Sun } from "lucide-react";
import { useRef } from "react";
import { readerLocale } from "../../lib/format/locale";
import { dateFromDayKey, localDayKey } from "../../lib/views/days";
import { todayGroups } from "../../lib/views/today";
import { openAddTask } from "../../state/add-focus";
import { useNow } from "../../state/clock";
import { useTasks } from "../../state/tasks-context";
import { useSearchedViews } from "../../state/view-search";
import { AddTaskRow } from "../add-task-row";
import { CrossProjectView } from "./cross-project-view";
import { GroupedTasks } from "./grouped-tasks";
import { OverdueGroup } from "./overdue-group";
import { ViewGroup } from "./view-group";

export function TodayView() {
  const tasks = useTasks();
  const now = useNow();
  const groups = todayGroups(useSearchedViews(), now);
  const heading = useRef<HTMLHeadingElement>(null);
  const inbox = tasks.projects.find((project) => project.url === tasks.inboxUrl);
  const todayKey = localDayKey(now);
  const rows = [...groups.overdue, ...groups.today];
  return (
    <CrossProjectView
      title="Today"
      headingRef={heading}
      rows={rows}
      subtitle={now.toLocaleDateString(readerLocale(), {
        weekday: "long",
        day: "numeric",
        month: "long",
      })}
      emptyTitle="Nothing due today"
      emptyBody="Enjoy the quiet, or add a task for today"
      emptyIcon={<Sun size={24} strokeWidth={1.5} aria-hidden="true" />}
      emptyAction={
        <Button className="tsk-empty-add" onClick={() => openAddTask()}>
          Add task
        </Button>
      }
    >
      <GroupedTasks rows={rows}>
        <OverdueGroup rows={groups.overdue} heading={heading} />
        {rows.length > 0 && (
          <ViewGroup
            title="Today"
            rows={groups.today}
            container={{ kind: "day", dayKey: todayKey }}
          >
            {inbox && (
              <AddTaskRow
                project={inbox}
                due={{ date: dateFromDayKey(todayKey), allDay: todayKey }}
              />
            )}
          </ViewGroup>
        )}
      </GroupedTasks>
    </CrossProjectView>
  );
}
