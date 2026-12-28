// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";

/** Say what an Excel file held that isn't in the spreadsheet; nothing else would. */
export function tellLeftOut(items: readonly string[]): void {
  if (items.length === 0) return;
  toast.info("Some of this Excel file was left out", {
    description: (
      <ul className="list-disc pl-4">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    ),
    // Until it is closed: nothing else says what is missing.
    duration: Number.POSITIVE_INFINITY,
  });
}
