// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCapabilities } from "@jeswr/suite-ui/sync";
import { useMemo } from "react";
import { requestCaps } from "@/apps/home/lib/requests/caps";
import { useSuiteEnvironment } from "../environment";
import { RequestAccess } from "./request-access";
import { accessRequestProps, type RequestingSession } from "./request-props";

/**
 * "Request access" for an app's own page about something the person can't open: one line there.
 * Nothing shows while requests are switched off, or for the demo, whose people are not real.
 */
export function AskForAccess({
  session,
  url,
  viewOnly = false,
}: {
  session: RequestingSession | undefined;
  /** The file or folder that sharing it in its app would share. */
  url: string;
  /** For apps that open other people's items to read only. */
  viewOnly?: boolean;
}) {
  const capabilities = useCapabilities();
  const overrides = useSuiteEnvironment().SUITE_TEST_CAPS;
  const on = requestCaps(overrides, process.env.NEXT_PUBLIC_SUITE_CAPS).accessRequests;
  const props = useMemo(
    () => session && accessRequestProps(session, url, { accessRequests: on, ...capabilities }),
    [session, url, on, capabilities],
  );
  if (!props?.caps.accessRequests || session?.mode === "demo") return null;
  return <RequestAccess {...props} viewOnly={viewOnly} />;
}
