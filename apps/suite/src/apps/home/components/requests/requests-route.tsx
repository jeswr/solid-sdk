// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState } from "@jeswr/suite-ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppHeading } from "@/shell/app-frame";
import { useRequestCaps } from "../../state/requests";
import { RequestsPage } from "./requests-page";

/**
 * Decides on the client whether access requests exist, so the pages behind it stay statically
 * exportable for the native build. Without them there is no inbox or history to show
 * (03-home-permissions §6), and the page says so: an old link must not land somewhere else.
 */
export function AccessRequestsGate({ title, children }: { title: string; children: ReactNode }) {
  const { accessRequests } = useRequestCaps();
  if (accessRequests) return children;
  return (
    <div className="hm-page hm-permissions-page">
      <AppHeading>{title}</AppHeading>
      <EmptyState
        title="This storage can't receive access requests"
        body="You can still share anything in your pod from its own menu."
        primaryAction={
          <Button asChild>
            <Link href="/permissions">See who has access</Link>
          </Button>
        }
      />
    </div>
  );
}

export function RequestsRoute() {
  return (
    <AccessRequestsGate title="Requests">
      <RequestsPage />
    </AccessRequestsGate>
  );
}
