// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { Metadata } from "next";
import { Suspense } from "react";
import { FillView } from "@/apps/forms/components/fill-view";

/**
 * What a chat shows for a form's link. The form's own title isn't here: the form is in its
 * author's storage, and only the browser of whoever opens the link asks for it.
 */
const about = {
  title: "You're invited to answer a form",
  description: "Open the link to see the questions. Your answers go straight to whoever sent it.",
};
export const metadata: Metadata = {
  ...about,
  openGraph: { ...about, type: "website" },
  twitter: { ...about, card: "summary" },
  robots: { index: false, follow: false },
};
export default function FillPage() {
  return (
    <Suspense fallback={<p role="status">Opening form…</p>}>
      <FillView />
    </Suspense>
  );
}
