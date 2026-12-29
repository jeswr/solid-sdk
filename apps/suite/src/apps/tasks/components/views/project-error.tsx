// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { Button, ErrorState } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { classifyError, ProjectFolderError } from "../../lib/model/errors";
import { ProjectFolderChanged } from "./project-folder-changed";

/** A project read can be retried even when the shared error category has no Retry action. */
export function ProjectError({
  error,
  retry,
  children,
}: {
  error: unknown;
  retry: () => void;
  children?: ReactNode;
}) {
  if (error instanceof ProjectFolderError) return <ProjectFolderChanged error={error} />;
  return (
    <ErrorState error={classifyError(error)}>
      {children}
      <Button onClick={retry}>Retry</Button>
    </ErrorState>
  );
}
