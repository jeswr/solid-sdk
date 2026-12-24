// AUTHORED-BY Codex GPT-6
import type { Metadata } from "next";
import { Suspense } from "react";
import { ShareScreen } from "@/apps/drive/components/share-screen";

export const metadata: Metadata = { title: "Save to Suite · Solid Suite" };

export default function Page() {
  return (
    <Suspense>
      <ShareScreen />
    </Suspense>
  );
}
