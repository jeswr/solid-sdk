// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { accountId } from "../direct/shared.js";
import { ChannelParseError } from "../errors.js";
import type { OriginFetchOptions } from "../origins.js";
import {
  chatHttp,
  check,
  object,
  responseJson,
  rows,
  stringField,
  token,
} from "../provider/chat.js";
import type { AccountRef, TokenProvider } from "../types.js";

export const SLACK = "https://slack.com";
export interface SlackWorkspace {
  readonly account: AccountRef;
  readonly teamId: string;
  readonly userId: string;
  readonly tokens: Pick<TokenProvider, "read">;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly transport: OriginFetchOptions;
}
export function channelId(value: unknown) {
  return stringField(value, /^[CDG][A-Z0-9]{1,20}$/);
}
export function timestamp(value: unknown) {
  return stringField(value, /^\d{1,10}\.\d{1,6}$/);
}
export function checkpoint(value: unknown) {
  return stringField(value, /^[^\s\p{Cc}]{1,2048}$/u);
}

/** Read-only history for backfill and positive-evidence lookup. Opaque cursors
 * are query values, never URLs. Two retries, at most 30s total per page. */
export function workspace(options: SlackWorkspace) {
  const ref = Object.freeze({ id: accountId(options.account) });
  const teamId = stringField(options.teamId, /^T[A-Z0-9]{1,20}$/);
  const userId = stringField(options.userId, /^[UW][A-Z0-9]{1,20}$/);
  const { tokens, sleep, now = Date.now } = options;
  const http = chatHttp(SLACK, options.transport);
  async function history(channel: string, after?: string, oldest?: string) {
    const query = new URLSearchParams({ channel, include_all_metadata: "true", limit: "50" });
    if (after) query.set("cursor", after);
    if (oldest) query.set("oldest", oldest);
    const start = now();
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      const response = await http(`/api/conversations.history?${query}`, {
        method: "GET",
        headers: { authorization: `Bearer ${token(await tokens.read(ref), "read")}` },
      });
      if (response.status === 429 && attempt < 2) {
        const delay = Number(stringField(response.headers.get("retry-after"), /^\d{1,3}$/)) * 1000;
        waited += delay;
        if (!(waited <= 30000 && now() - start + delay <= 30000))
          throw new ChannelParseError("Slack history retry budget exhausted");
        await sleep(delay);
        continue;
      }
      check(response.ok);
      const page = await responseJson(response);
      check(page.ok === true);
      const messages = rows(page.messages, 50);
      for (const row of messages) {
        // In Slack Connect, team identifies the sender's workspace. The reader
        // and lookup each check it per message within this pinned channel.
        check(row.channel === undefined || row.channel === channel);
        timestamp(row.ts);
      }
      const next = object(page.response_metadata ?? {}).next_cursor;
      const cursor = next === undefined || next === "" ? undefined : checkpoint(next);
      check(cursor ? cursor !== after : page.has_more !== true);
      return { messages, cursor };
    }
  }
  return { teamId, userId, ref, history, http };
}
