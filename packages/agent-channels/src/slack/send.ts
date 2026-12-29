// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
import { canonicalJson, digestBytes } from "@jeswr/agent-model";
import { proseBodyText } from "../email/bodies.js";
import { decodeMetadataField, encodeMetadataField } from "../envelope.js";
import { ProviderRejectedError } from "../errors.js";
import { exactKeys, previewText } from "../preview.js";
import { AGENT_FOOTER, SLACK_METADATA } from "../profiles.js";
import { check } from "../provider/chat.js";
import { type ChatSendOptions, createChatSend } from "../provider/chat-plan.js";
import { channelId, type SlackWorkspace, timestamp, workspace } from "./shared.js";

export interface SlackSendOptions extends SlackWorkspace, ChatSendOptions {
  readonly recipients: ReadonlyMap<string, string>;
}

/** Deterministic UUIDv8. It names one exact request, not a permission to resend. */
function clientId(value: unknown) {
  const hex = digestBytes(canonicalJson(value)).slice(8);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
function blocks(text: string) {
  const summary = text.slice(0, -AGENT_FOOTER.length - 1);
  check(summary.length > 0 && summary.length <= 3000);
  return [
    { type: "section", text: { type: "plain_text", text: summary } },
    { type: "context", elements: [{ type: "plain_text", text: AGENT_FOOTER }] },
  ];
}
export function createSlackSend(options: SlackSendOptions) {
  const { ref, teamId, userId, history, http } = workspace(options);
  const recipients = new Map(options.recipients);
  return createChatSend(options, {
    id: "slack",
    profile: SLACK_METADATA,
    carriesProse(text) {
      try {
        blocks(`${proseBodyText(text, "")}\n${AGENT_FOOTER}`);
        return true;
      } catch {
        return false;
      }
    },
    build(actor, text, { compactJws }) {
      const route = { teamId, userId };
      const request = {
        channel: channelId(recipients.get(actor)),
        text,
        blocks: blocks(text),
        mrkdwn: false,
        unfurl_links: false,
        unfurl_media: false,
        metadata: encodeMetadataField(compactJws),
      };
      return { route, request: { ...request, client_msg_id: clientId([ref.id, route, request]) } };
    },
    inspect({ route, request, compactJws }) {
      exactKeys(route, ["teamId", "userId"], "Slack destination");
      exactKeys(
        request,
        [
          "channel",
          "text",
          "blocks",
          "mrkdwn",
          "unfurl_links",
          "unfurl_media",
          "metadata",
          "client_msg_id",
        ],
        "Slack request",
      );
      const text = previewText(request.text);
      check(
        request.mrkdwn === false &&
          request.unfurl_links === false &&
          request.unfurl_media === false &&
          canonicalJson(request.blocks) === canonicalJson(blocks(text)) &&
          decodeMetadataField(request.metadata) === compactJws,
      );
      return {
        text,
        destinations: [
          ["Slack workspace", route.teamId],
          ["Slack user", route.userId],
          ["Slack channel", channelId(request.channel)],
          ["Slack client message ID", request.client_msg_id],
        ],
      };
    },
    delivery: {
      http,
      target(grant) {
        return { path: "/api/chat.postMessage", headers: { authorization: `Bearer ${grant}` } };
      },
      receipt(reply, request) {
        if (
          reply.ok === false &&
          typeof reply.error === "string" &&
          [
            "channel_not_found",
            "not_in_channel",
            "invalid_auth",
            "missing_scope",
            "ratelimited",
          ].includes(reply.error)
        )
          throw new ProviderRejectedError("Slack refused delivery");
        check(reply.ok === true && reply.channel === request.channel);
        return timestamp(reply.ts);
      },
    },
    async lookup({ request }) {
      let after: string | undefined;
      for (let page = 0; page < 5; page++) {
        const result = await history(channelId(request.channel), after);
        for (const row of result.messages) {
          if (
            row.type === "message" &&
            row.subtype === undefined &&
            (row.team === undefined || row.team === teamId) &&
            row.client_msg_id === request.client_msg_id &&
            row.user === userId &&
            row.text === request.text &&
            canonicalJson(row.metadata) === canonicalJson(request.metadata) &&
            canonicalJson(row.blocks) === canonicalJson(request.blocks)
          )
            return { outcome: "found", providerRef: timestamp(row.ts) };
        }
        after = result.cursor;
        if (!after) break;
      }
      return { outcome: "unknown", detail: "no matching Slack history evidence" };
    },
  });
}
