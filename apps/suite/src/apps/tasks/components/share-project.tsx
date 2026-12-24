// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { toast } from "@jeswr/suite-ui";
import { encodeRef } from "@/lib/refs";
import { ShareDialog } from "../../../shell/share";
import { useNeedsConnection } from "../../../shell/sync/requires-online";
import { projectFolder } from "../lib/model/rdf";
import type { StoredProject } from "../lib/model/store";
import { tasksShareCapabilities } from "../lib/share/adapter";
import { canAnnounce } from "../state/assignment-announce";
import { useTasks } from "../state/tasks-context";

export function ShareProject({
  project,
  onClose,
}: {
  project: StoredProject;
  onClose: () => void;
}) {
  const tasks = useTasks();
  const connection = useNeedsConnection();
  const name = project.tracker.title ?? "Project";
  if (connection.disabled) return <p role="status">Sharing needs a connection</p>;
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      groupSession={tasks.groupSession}
      groupTargets={[project.url, projectFolder(project.url)]}
      url={project.url}
      name={name}
      kind="folder"
      adapter={tasks.shareAdapter(project)}
      caps={{ ...tasksShareCapabilities, notifyAgents: canAnnounce(tasks.groupSession) }}
      suiteHref={new URL(`/tasks/p/${encodeRef(project.url)}`, window.location.href).href}
      onPeopleAdded={(count) => toast.success(`Shared ${name} with ${count} people`)}
    />
  );
}
