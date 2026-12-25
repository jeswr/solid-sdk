// AUTHORED-BY Claude Opus 5.5
import { z } from "zod";
import { noteRepeats } from "../reminders/repeat";

/** The editable part of a note kept on the device (drafts and queued captures). */
export const noteDraftSchema = z.object({
  title: z.string(),
  body: z.string(),
  labels: z.array(z.string()),
  preserveCurrent: z.boolean().optional(),
  restoredMentions: z.array(z.string()).optional(),
});
const optionalText = z.string().optional();
/** A note as read from the pod, as it is kept in device storage. */
export const storedNoteSchema = noteDraftSchema.extend({
  url: z.url(),
  etag: z.string().nullable(),
  readOnly: z.boolean().optional(),
  location: z.enum(["active", "archived", "trashed"]),
  previous: z.enum(["active", "archived"]).optional(),
  trashedAt: optionalText,
  reminder: optionalText,
  reminderId: optionalText,
  repeat: z.enum(noteRepeats).optional().catch(undefined),
  instanceId: optionalText,
  format: z.string(),
  created: optionalText,
  modified: optionalText,
  creator: optionalText,
  revisions: z.array(
    z.object({
      id: z.string(),
      title: optionalText,
      body: z.string(),
      format: z.string(),
      generatedAt: z.string(),
      label: optionalText,
      attributedTo: optionalText,
      wasRevisionOf: optionalText,
    }),
  ),
});
