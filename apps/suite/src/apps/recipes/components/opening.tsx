// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ReactNode } from "react";
import { AppFrame } from "@/shell/app-frame";

/** Recipes while the box opens, or when it can't be. The rest of the suite, and search, stay within
 * reach. */
export function Opening({ children }: { children: ReactNode }) {
  return (
    <AppFrame app="recipes" sidebar={<div />}>
      <div className="recipes-app">{children}</div>
    </AppFrame>
  );
}
