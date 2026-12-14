// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.5 (sst-1ihp)
import { canonicalJson } from "@jeswr/agent-model";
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
import { DISCORD_FOOTER } from "../profiles.js";
import type { Wire } from "../types.js";
import { snowflake } from "./shared.js";

/**
 * Closed world: content plus one footer embed; no components, polls, files or mentions.
 * The channel the request is posted to comes first.
 */
export async function preview(wire: Wire): Promise<string> {
  const outer = previewJson(wire, "application/json", DISCORD_FOOTER.maxBytes);
  exactKeys(outer, ["channel", "request"], "Discord wire");
  const channel = snowflake(outer.channel);
  const plan = previewObject(outer.request);
  exactKeys(plan, ["content", "embeds", "allowed_mentions", "enforce_nonce", "nonce"], "Discord");
  if (
    canonicalJson(plan.allowed_mentions) !== canonicalJson({ parse: [] }) ||
    plan.enforce_nonce !== true ||
    typeof plan.nonce !== "string" ||
    !/^[A-Za-z0-9_-]{1,25}$/.test(plan.nonce)
  )
    throw new ChannelParseError("unsupported Discord preview options");
  if (!Array.isArray(plan.embeds) || plan.embeds.length !== 1)
    throw new ChannelParseError("unsupported Discord preview embeds");
  const embed = previewObject(plan.embeds[0]);
  exactKeys(embed, ["footer"], "Discord embed");
  const footerObject = previewObject(embed.footer);
  exactKeys(footerObject, ["text"], "Discord footer");
  const footer = previewText(footerObject.text);
  const content = previewText(plan.content);
  if (content.length > 2000 || footer.length > 2048)
    throw new ChannelParseError("Discord preview exceeds text limit");
  const text = `${content}\n${footer}`;
  assertNoHeading(text);
  return withDestination([["Discord channel", channel]], bounded(text));
}
