// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { draftHandoff } from "@/lib/draft-handoff";
import type { ContactData } from "../lib/model";

/** The contact read from a code, for the New contact form that opens next. */
export interface ScannedDraft {
  data: ContactData;
  labels?: readonly string[];
  picture?: Blob;
  unreadablePhoto?: boolean;
}
export const {
  give: handScanned,
  read: scanned,
  clear: clearScanned,
} = draftHandoff<ScannedDraft>();
