// AUTHORED-BY Claude Opus 5.6

import { Suspense } from "react";
import { SharedListRoute } from "@/apps/music/components/native-routes";
import { LoadingSkeleton } from "@/components/page-skeleton";

// Staging sets this literal to false; the web target retains on-demand routes.
export const dynamicParams = true;
export function generateStaticParams() {
  return process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? [{ ref: "__" }] : [];
}
export default function Page() {
  return (
    <Suspense fallback={<LoadingSkeleton label="Opening the shared list" preset="table" />}>
      <SharedListRoute />
    </Suspense>
  );
}
