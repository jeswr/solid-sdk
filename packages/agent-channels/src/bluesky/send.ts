// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { canonicalJson } from "@jeswr/agent-model";
import type { OriginFetchOptions } from "../origins.js";
import { exactKeys, previewText } from "../preview.js";
import { BLUESKY_FOOTER } from "../profiles.js";
import { chatHttp, check, object } from "../provider/chat.js";
import { CARD, type ChatSendOptions, cardOffset, createChatSend } from "../provider/chat-plan.js";
import { CHAT_PROXY, chatId, pdsOrigin } from "./shared.js";

export interface BlueskySendOptions extends ChatSendOptions {
  readonly pds: string;
  readonly recipients: ReadonlyMap<string, string>;
  readonly transport: OriginFetchOptions;
}
function facets(text: string) {
  const byteStart = Buffer.byteLength(text.slice(0, cardOffset(text)));
  return [
    {
      index: { byteStart, byteEnd: byteStart + Buffer.byteLength(CARD) },
      // biome-ignore lint/style/useNamingConvention: AT Protocol union discriminant
      features: [{ $type: "app.bsky.richtext.facet#link", uri: CARD }],
    },
  ];
}
export function createBlueskySend(options: BlueskySendOptions) {
  const pds = pdsOrigin(options.pds);
  const recipients = new Map(options.recipients);
  return createChatSend(options, {
    id: "bluesky",
    profile: BLUESKY_FOOTER,
    build(actor, text) {
      return {
        route: { pds },
        request: {
          convoId: chatId(recipients.get(actor)),
          message: { text, facets: facets(text) },
        },
      };
    },
    inspect({ route, request }) {
      exactKeys(route, ["pds"], "Bluesky route");
      exactKeys(request, ["convoId", "message"], "Bluesky request");
      const message = object(request.message);
      exactKeys(message, ["text", "facets"], "Bluesky message");
      const text = previewText(message.text);
      check(canonicalJson(message.facets) === canonicalJson(facets(text)));
      return {
        text,
        destinations: [
          ["Bluesky PDS", pdsOrigin(route.pds)],
          ["Bluesky conversation", chatId(request.convoId)],
        ],
      };
    },
    delivery: {
      http: chatHttp(pds, options.transport),
      target(grant) {
        return {
          path: "/xrpc/chat.bsky.convo.sendMessage",
          headers: { authorization: `Bearer ${grant}`, ...CHAT_PROXY },
        };
      },
      receipt(reply) {
        return chatId(reply.id);
      },
    },
  });
}
