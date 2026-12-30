// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/** The body with which a root or a register gives out what it has signed about a party. */
import { z } from "zod";

const repliesSchema = z.strictObject({ replies: z.array(z.string().max(64 * 1024)).max(8) });

/** The signed statements, not yet verified. Undefined when the body is something else. */
export function readReplies(body: string): readonly string[] | undefined {
  try {
    return repliesSchema.parse(JSON.parse(body)).replies;
  } catch {
    return undefined;
  }
}
