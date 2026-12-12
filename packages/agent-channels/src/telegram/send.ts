// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { canonicalJson } from "@jeswr/agent-model";
import { ProviderRejectedError } from "../errors.js";
import type { OriginFetchOptions } from "../origins.js";
import { exactKeys, previewText } from "../preview.js";
import { TELEGRAM_FOOTER } from "../profiles.js";
import { chatHttp, check, object } from "../provider/chat.js";
import { CARD, type ChatSendOptions, cardOffset, createChatSend } from "../provider/chat-plan.js";
import { botPath, positive, TELEGRAM } from "./shared.js";

export interface TelegramSendOptions extends ChatSendOptions {
  readonly ownerChatId: number;
  readonly ownerActor: string;
  readonly transport: OriginFetchOptions;
}
function entities(text: string) {
  return [{ type: "text_link", offset: cardOffset(text), length: CARD.length, url: CARD }];
}
export function createTelegramSend(options: TelegramSendOptions) {
  const owner = positive(options.ownerChatId);
  const actor = options.ownerActor;
  return createChatSend(options, {
    id: "telegram",
    profile: TELEGRAM_FOOTER,
    build(to, text) {
      check(to === actor);
      return {
        route: {},
        request: {
          chat_id: owner,
          text,
          entities: entities(text),
          link_preview_options: { is_disabled: true },
        },
      };
    },
    inspect({ route, request }) {
      exactKeys(route, [], "Telegram route");
      exactKeys(
        request,
        ["chat_id", "text", "entities", "link_preview_options"],
        "Telegram message",
      );
      const text = previewText(request.text);
      check(
        canonicalJson(request.entities) === canonicalJson(entities(text)) &&
          canonicalJson(request.link_preview_options) === '{"is_disabled":true}',
      );
      return { text, destinations: [["Telegram owner chat", String(positive(request.chat_id))]] };
    },
    delivery: {
      http: chatHttp(TELEGRAM, options.transport),
      target(grant) {
        return { path: botPath(grant, "sendMessage"), headers: {} };
      },
      receipt(reply) {
        if (reply.ok === false && reply.error_code === 403)
          throw new ProviderRejectedError("Telegram refused delivery");
        check(reply.ok === true);
        const message = object(reply.result);
        check(object(message.chat).id === owner);
        return `${owner}:${positive(message.message_id)}`;
      },
    },
  });
}
