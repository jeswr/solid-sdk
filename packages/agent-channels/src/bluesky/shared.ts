// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { ChannelParseError } from "../errors.js";
import { check, stringField } from "../provider/chat.js";

export function pdsOrigin(value: unknown): string {
  try {
    check(typeof value === "string");
    const url = new URL(value);
    check(url.protocol === "https:" && url.origin === value);
    return value;
  } catch {
    throw new ChannelParseError("invalid Bluesky PDS origin");
  }
}
export function chatId(value: unknown) {
  return stringField(value, /^[\w-]{1,256}$/);
}
export const CHAT_PROXY = { "atproto-proxy": "did:web:api.bsky.chat#bsky_chat" };
