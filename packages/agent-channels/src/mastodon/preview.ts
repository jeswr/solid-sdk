// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.5 (sst-1ihp)
import { ChannelParseError } from "../errors.js";
import {
  assertNoHeading,
  bounded,
  exactKeys,
  previewJson,
  previewObject,
  previewText,
  withDestination,
} from "../preview.js";
import type { Wire } from "../types.js";

/**
 * Closed world: a direct status with no spoiler, poll, media or other request fields. The
 * instance it is posted to and the sending account come first; the status itself starts
 * with the pinned recipient mention.
 */
export async function preview(wire: Wire): Promise<string> {
  const plan = previewJson(wire, "application/vnd.jeswr.mastodon-status+json", 96 * 1024);
  exactKeys(plan, ["instance", "account", "compactJws", "request"], "Mastodon");
  const request = previewObject(plan.request);
  exactKeys(request, ["status", "visibility"], "Mastodon request");
  if (request.visibility !== "direct")
    throw new ChannelParseError("unsupported Mastodon preview visibility");
  const status = previewText(request.status);
  assertNoHeading(status);
  return withDestination(
    [
      ["Mastodon instance", plan.instance],
      ["Mastodon account", plan.account],
    ],
    bounded(status),
  );
}
