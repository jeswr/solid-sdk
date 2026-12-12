// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { MediaEntry } from "./model.js";

/** Match the same shelf whether it comes from a connector or a CSV export. */
export function goodreadsStatus(shelf: string | undefined): MediaEntry["status"] {
  if (shelf === "read") return "finished";
  if (shelf === "currently-reading" || shelf === "paused") return "in-progress";
  if (shelf === "did-not-finish" || shelf === "dnf") return "abandoned";
  return "want";
}
