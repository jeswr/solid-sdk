// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * 06-tasks §6 `accessRequests`: a 403 on a project offers the Request access form, which writes
 * a real request into the owner's inbox (pod-access `request()`). Without the capability the copy
 * asks the user to contact the owner instead.
 */
import { useSuiteEnvironment } from "@/shell/environment";
import { AskForAccess } from "../../../../shell/share/ask-for-access";
import { requestCaps } from "../../../home/lib/requests/caps";
import { useTasks } from "../../state/tasks-context";

export function ProjectForbidden({ url, title }: { url: string; title: string }) {
  const session = useTasks().groupSession;
  const overrides = useSuiteEnvironment().SUITE_TEST_CAPS;
  const enabled = requestCaps(overrides, process.env.NEXT_PUBLIC_SUITE_CAPS).accessRequests;
  return (
    <>
      <p>
        {/* Without its name, this project has never opened here. */}
        {title === "Project"
          ? "You don't have access to this project"
          : `You no longer have access to ${title}`}
      </p>
      {enabled && session && session.mode !== "demo" ? (
        <AskForAccess session={session} url={url} />
      ) : (
        <p>Ask the owner to share this project</p>
      )}
    </>
  );
}
