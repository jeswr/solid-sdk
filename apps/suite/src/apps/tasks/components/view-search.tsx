// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, EmptyState, IconButton, Input } from "@jeswr/suite-ui";
import { ListFilter, SearchX, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTasks } from "../state/tasks-context";
import { useViewSearch } from "../state/view-search";

/** The top-bar filter for the current view (06-tasks §8: `f` focuses it). */
export function ViewSearchField() {
  const search = useViewSearch();
  const count = useMatchCount(search.query);
  if (!search.open)
    return (
      <IconButton label="Filter tasks (f)" variant="ghost" onClick={search.focus}>
        <ListFilter size={18} aria-hidden="true" />
      </IconButton>
    );
  return (
    <search className="tsk-view-search">
      <Input
        ref={search.input}
        type="search"
        aria-label="Filter tasks"
        placeholder="Filter tasks"
        value={search.draft}
        onChange={(event) => search.setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          search.clear();
        }}
        onBlur={() => {
          if (!search.draft.trim()) search.clear();
        }}
      />
      {search.draft && (
        <IconButton label="Clear filter" variant="ghost" size="icon-sm" onClick={search.clear}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      )}
      <span className="tsk-view-search-count" role="status">
        {count ? `${count} ${count === 1 ? "task" : "tasks"}` : ""}
      </span>
    </search>
  );
}

/**
 * How many tasks the filtered view shows, once typing pauses. The view decides which of the matches
 * belong on it, so its rows are counted. No match says so itself.
 */
function useMatchCount(query: string): number {
  const { views } = useTasks();
  const [count, setCount] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: changed tasks can change the matches.
  useEffect(() => {
    if (!query) return setCount(0);
    const timer = setTimeout(
      () => setCount(document.querySelectorAll("main [data-task-url]").length),
      400,
    );
    return () => clearTimeout(timer);
  }, [query, views]);
  return count;
}

/** §3 "Empty (filtered/sorted search)": No tasks match '{q}' + Clear (the Team table says issues). */
export function NoTaskMatches({ noun = "tasks" }: { noun?: string }) {
  const search = useViewSearch();
  return (
    <EmptyState
      icon={<SearchX size={24} strokeWidth={1.5} aria-hidden="true" />}
      title={`No ${noun} match '${search.query}'`}
      primaryAction={
        <Button variant="outline" onClick={search.clear}>
          Clear
        </Button>
      }
    />
  );
}
