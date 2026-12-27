// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
"use client";
import Link from "next/link";
import { useRoutePathname } from "@/lib/route-params";
import { labelColour, projectLabels } from "../lib/views/label-colours";
import { useTasks } from "../state/tasks-context";
import { LabelDot } from "./label-chip";

/** Label routes provide the existing cross-project filter, preserving browser navigation. */
export function LabelFilterBar({ projectUrl }: { projectUrl?: string | undefined }) {
  const tasks = useTasks();
  const path = useRoutePathname();
  const labels = projectLabels(
    tasks.projects.filter((project) => !projectUrl || project.url === projectUrl),
  );
  if (!labels.size) return null;
  return (
    <nav className="tsk-label-filter" aria-label="Filter by label">
      <ul>
        {[...labels]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, categories]) => {
            const name = categories[0]?.name ?? key;
            const href = `/tasks/l/${encodeURIComponent(key)}`;
            return (
              <li key={key}>
                <Link
                  className="tsk-chip tsk-label-chip"
                  dir="auto"
                  href={href}
                  aria-current={path === href ? "page" : undefined}
                >
                  <LabelDot colour={labelColour(key, tasks.projects)} />@{name}
                </Link>
              </li>
            );
          })}
      </ul>
    </nav>
  );
}
