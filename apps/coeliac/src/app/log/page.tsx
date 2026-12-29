// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Claude Opus 5.5
import { ManualMeal } from "@/components/manual-meal";
import { ReChallengePrompts } from "@/components/rechallenge-prompts";
import { ScanLog } from "@/components/scan-log";

export default function LogPage() {
  return (
    <div className="log-page">
      <h1>Log food</h1>
      {/* `/log` is the app's landing page since the home screen went (sst-8taf). */}
      <ReChallengePrompts />
      <ScanLog />
      <details className="log-page__manual">
        <summary>Log a meal by hand instead</summary>
        <ManualMeal />
      </details>
    </div>
  );
}
