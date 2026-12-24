// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import Link from "next/link";
import { hasCoeliacDisease } from "../lib/data/diary-insights";
import { useRecords } from "../state/health-context";
import { RecordSheet } from "./record-sheet";

const LIST = "hlt-coeliac-listed";
/**
 * Whether somebody has coeliac disease, which decides if advice meant for before a diagnosis is
 * for them. It is one of their conditions, so Health keeps the answer there and nowhere else.
 */
export function useCoeliacDiagnosis(): "yes" | "no" | "loading" | "unknown" {
  const conditions = useRecords("conditions");
  if (conditions.status === "loading") return "loading";
  if (conditions.status === "error") return "unknown";
  return hasCoeliacDisease(conditions.data) ? "yes" : "no";
}
export function CoeliacDiagnosis({ onAdd }: { onAdd(): void }) {
  const diagnosis = useCoeliacDiagnosis();
  if (diagnosis === "loading" || diagnosis === "unknown") return null;
  return (
    <div className="hlt-diagnosis">
      {diagnosis === "yes" ? (
        <p className="hlt-muted hlt-small">
          Coeliac disease is in{" "}
          <Link id={LIST} href="/health/conditions">
            your conditions
          </Link>
          , so advice for before a diagnosis is left out.
        </p>
      ) : (
        <>
          <p className="hlt-muted hlt-small">
            Already diagnosed with coeliac disease? Add it to your conditions, and advice for before
            a diagnosis is left out.
          </p>
          <Button size="sm" variant="outline" onClick={onAdd}>
            Add coeliac disease
          </Button>
        </>
      )}
    </div>
  );
}
/**
 * The form that adds it. The page draws it apart from `CoeliacDiagnosis`, which has nothing to show
 * when a read fails: what somebody typed stays, with the form's own message.
 */
export function CoeliacForm({ onClose }: { onClose(): void }) {
  return <RecordSheet kind="conditions" name="Coeliac disease" returnTo={LIST} onClose={onClose} />;
}
