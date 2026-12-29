// AUTHORED-BY Claude Opus 5.6
"use client";
/** A project that names a task folder other than its own: say so, and offer to put it back. */
import { Button, EmptyState } from "@jeswr/suite-ui";
import { FolderSymlink } from "lucide-react";
import { useState } from "react";
import { useNeedsConnection } from "../../../../shell/sync/requires-online";
import type { ProjectFolderError } from "../../lib/model/errors";
import { useTasks } from "../../state/tasks-context";
import { ShareProject } from "../share-project";

export function ProjectFolderChanged({ error }: { error: ProjectFolderError }) {
  const tasks = useTasks();
  const connection = useNeedsConnection();
  const [sharing, setSharing] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const { project } = error;
  const own = tasks.cache.isOwnProject(project.url);
  const repairable = tasks.cache.canRepairProject(project.url);
  return (
    <div role="alert">
      <EmptyState
        icon={<FolderSymlink size={24} strokeWidth={1.5} aria-hidden="true" />}
        title="This project's task folder was changed"
        body={
          repairable
            ? `The project now points to a different folder, so Tasks isn't showing or saving anything in it. Repair it to go back to its own folder.${
                tasks.sharingAvailable
                  ? " If you didn't change it, check who can edit the project first."
                  : ""
              }${project.url === tasks.inboxUrl ? "" : " You can also delete it from its menu in the sidebar."}`
            : own
              ? "The project points to a folder that Tasks doesn't use, so its tasks can't be shown here."
              : "The project points to a different folder, so Tasks isn't showing or saving anything in it. Ask the owner to repair it."
        }
        primaryAction={
          repairable && (
            <Button
              disabled={repairing || connection.disabled}
              onClick={() => {
                setRepairing(true);
                void tasks.cache.repairProject(project).finally(() => setRepairing(false));
              }}
            >
              Repair project
            </Button>
          )
        }
        secondaryAction={
          own &&
          tasks.sharingAvailable && (
            <Button
              variant="outline"
              disabled={connection.disabled}
              onClick={() => setSharing(true)}
            >
              Check who can edit
            </Button>
          )
        }
      />
      {sharing && <ShareProject project={project} onClose={() => setSharing(false)} />}
    </div>
  );
}
