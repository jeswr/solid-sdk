// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import type { Metadata } from "next";
import { Suspense } from "react";
import { ShareScreen } from "@/apps/drive/components/share-screen";
import { LoadingSkeleton } from "@/components/page-skeleton";

export const metadata: Metadata = { title: "Save to Suite · Solid Suite" };

export default function Page() {
  return (
    <Suspense
      fallback={
        <main id="main-content" tabIndex={-1}>
          <LoadingSkeleton />
        </main>
      }
    >
      <ShareScreen />
    </Suspense>
  );
}
