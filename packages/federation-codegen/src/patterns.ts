// AUTHORED-BY Claude Opus 5.6
import type { ManifestFieldGuards } from "@jeswr/model-runtime";

/** Closed patterns whose semantics have a reviewed runtime projection. */
export function iriSchemeForPattern(pattern: string | undefined): ManifestFieldGuards["iriScheme"] {
  if (pattern === "^https?://") return "http-https";
  if (pattern === "^https://") return "https";
  return undefined;
}
