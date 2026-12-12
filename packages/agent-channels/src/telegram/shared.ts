// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { check, natural, stringField } from "../provider/chat.js";

export const TELEGRAM = "https://api.telegram.org";
export function positive(id: unknown) {
  check(natural(id) > 0);
  return id as number;
}
export function botPath(token: string, operation: "getUpdates" | "sendMessage") {
  return `/bot${stringField(token, /^\d{1,20}:[A-Za-z0-9_-]{1,256}$/)}/${operation}`;
}
