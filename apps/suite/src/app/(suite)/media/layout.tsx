// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { Metadata } from "next";
import { type ReactNode, Suspense } from "react";
import { MediaApp } from "@/apps/media/components/media-app";
import { BootFrame } from "@/shell/boot-frame";
import "@/apps/media/components/media.css";
export const metadata: Metadata = { title: "Media · Solid Suite" };
/** The library stays open while its pages change; the app shows the one that the address names. */
export default function MediaLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<BootFrame />}>
      <MediaApp />
      {children}
    </Suspense>
  );
}
