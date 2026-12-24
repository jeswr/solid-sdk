// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import styles from "./search.module.css";

/** Where the header's search looks: this app, or everywhere once the person has said so. */
export function ScopeChip({
  label,
  enabled,
  onToggle,
}: {
  label: string;
  enabled: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={styles.scope}
      // Visible text leads the name (WCAG 2.5.3 label in name).
      aria-label={enabled ? `in ${label}, remove scope` : `Everywhere, search only in ${label}`}
      onClick={onToggle}
    >
      {enabled ? `in ${label} ×` : "Everywhere"}
    </Button>
  );
}
