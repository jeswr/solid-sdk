// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { IMESSAGE_FOOTER, SMS_FOOTER } from "../profiles.js";
import { check, stringField } from "../provider/chat.js";

export interface MessagesHost {
  readonly service: "iMessage" | "SMS";
  /** Inject only in tests. Importing either subpath is safe on every platform. */
  readonly platform?: string;
}
export function messagesHost({ platform = process.platform, service }: MessagesHost) {
  if (platform !== "darwin") throw new Error("Messages requires macOS");
  check(service === "iMessage" || service === "SMS");
  return { service, profile: service === "SMS" ? SMS_FOOTER : IMESSAGE_FOOTER };
}
export function handleHash(value: unknown) {
  return stringField(value, /^[0-9a-f]{64}$/);
}
