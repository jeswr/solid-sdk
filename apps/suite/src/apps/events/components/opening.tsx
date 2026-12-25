// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ReactNode } from "react";
import { AppFrame, AppHeading } from "@/shell/app-frame";

/** Events before there is anything to list, or when it can't be opened. The rest of the suite, and
 * search, stay within reach. */
export function Opening({ children }: { children: ReactNode }) {
  return (
    <AppFrame app="events" sidebar={<div />}>
      <div className="ev-page">
        <AppHeading>Events</AppHeading>
        {children}
      </div>
    </AppFrame>
  );
}
