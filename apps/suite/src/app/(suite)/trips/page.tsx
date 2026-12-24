// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { Metadata } from "next";
import { Suspense } from "react";
import { TripsApp } from "@/apps/trips/components/trips-app";
export const metadata: Metadata = { title: "Trips · Solid Suite" };
export default function Page() {
  return (
    // The open trip is in the address, which a prerendered page does not have.
    <Suspense>
      <TripsApp />
    </Suspense>
  );
}
