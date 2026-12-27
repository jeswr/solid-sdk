// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { Metadata } from "next";
import { Suspense } from "react";
import { TripsApp } from "@/apps/trips/components/trips-app";
import { BootFrame } from "@/shell/boot-frame";
export const metadata: Metadata = { title: "Trips · Solid Suite" };
export default function Page() {
  return (
    // The open trip is in the address, which a prerendered page does not have.
    <Suspense fallback={<BootFrame />}>
      <TripsApp />
    </Suspense>
  );
}
