// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * 06-tasks §6 `accessRequests`: a 403 on a project offers the Request access form, which writes
 * a real request into the owner's inbox (pod-access `request()`). The redirect-refusing session
 * fetch is used only on the project's own origin; anything elsewhere goes through the
 * credential-free `publicFetch`. Without the capability the copy asks the user to contact the
 * owner instead.
 */
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { useMemo } from "react";
import { useSuiteEnvironment } from "@/shell/environment";
import { createAccessRequestSender } from "../../../../shell/share/access-request";
import { RequestAccess } from "../../../../shell/share/request-access";
import { requestCaps } from "../../../home/lib/requests/caps";
import { useTasks } from "../../state/tasks-context";

const CAPS = { accessRequests: true, grantPurpose: false, managerRole: false } as const;

export function ProjectForbidden({ url, title }: { url: string; title: string }) {
  const session = useTasks().groupSession;
  const overrides = useSuiteEnvironment().SUITE_TEST_CAPS;
  const enabled = requestCaps(overrides, process.env.NEXT_PUBLIC_SUITE_CAPS).accessRequests;
  const adapter = useMemo(
    () =>
      session && session.mode !== "demo"
        ? {
            supportsCommenter: false,
            requestAccess: createAccessRequestSender({
              fetch: refuseRedirects(session.fetch),
              webId: session.webId,
              publicFetch: session.publicFetch,
            }),
          }
        : undefined,
    [session],
  );
  return (
    <>
      <p>You no longer have access to {title}</p>
      {enabled && adapter ? (
        <RequestAccess url={url} adapter={adapter} caps={CAPS} />
      ) : (
        <p>Ask the owner to share this project</p>
      )}
    </>
  );
}
