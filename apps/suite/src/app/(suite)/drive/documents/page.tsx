// AUTHORED-BY Claude Opus 5.6
"use client";
import { Suspense } from "react";
import { DocumentsView } from "@/apps/drive/components/documents-view";

export default function Page() {
  return (
    <Suspense>
      <DocumentsView />
    </Suspense>
  );
}
