// AUTHORED-BY Claude Opus 5.5
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { decodeRef } from "@/lib/refs";
import { usePageRouteParams } from "@/lib/route-params";
import { useTasks } from "../state/tasks-context";
import { BoardView } from "./board/board-view";
import { FilterView } from "./views/filter-view";
import { LabelView } from "./views/label-view";
import { ProjectView } from "./views/project-view";

/** Reads the project ref on the client, so the native export's placeholder page works too. */
export function ProjectRoute() {
  const { cache } = useTasks();
  const params = usePageRouteParams<{ ref: string }>("/tasks/p/[ref]");
  // Only the native placeholder page has no params; any other miss is a 404.
  if (!params) return <LoadingSkeleton preset="list" />;
  let url: string;
  try {
    url = decodeRef(params.ref);
  } catch {
    return (
      <div className="tsk-content">
        <h1>Project</h1>
        <ErrorState error="not-found" />
      </div>
    );
  }
  // The same project before and after its first save, and another form for another project.
  return <ProjectView key={cache.firstAddressOf(cache.addressOf(url))} projectUrl={url} />;
}

/** Reads the label on the client, so the native export's placeholder page works too. */
export function LabelRoute() {
  const params = usePageRouteParams<{ label: string }>("/tasks/l/[label]");
  if (!params) return <LoadingSkeleton preset="list" />;
  return <LabelView label={params.label} />;
}

export function FilterRoute() {
  const params = usePageRouteParams<{ slug: string }>("/tasks/filters/[slug]");
  if (!params) return <LoadingSkeleton preset="list" />;
  return <FilterView slug={params.slug} />;
}

/** Reads the project ref on the client, so the native export's placeholder page works too. */
export function BoardRoute() {
  const { cache } = useTasks();
  const params = usePageRouteParams<{ ref: string }>("/tasks/p/[ref]/board");
  if (!params) return <LoadingSkeleton preset="list" />;
  let url: string;
  try {
    url = decodeRef(params.ref);
  } catch {
    return (
      <div className="tsk-content">
        <h1>Project</h1>
        <ErrorState error="not-found" />
      </div>
    );
  }
  return <BoardView key={cache.firstAddressOf(cache.addressOf(url))} projectUrl={url} />;
}
