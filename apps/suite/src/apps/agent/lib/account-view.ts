// AUTHORED-BY Claude Opus 5.6
import type { Account, ChannelCapability } from "@jeswr/agent-model";
import { formatRelativeTime } from "./format";

export interface AccountView {
  /** Accounts the agent uses, or was using, come first; the rest are ones it could use. */
  group: "connected" | "available";
  tone: "good" | "warn" | "bad" | "quiet";
  /** The state in a few words: "Connected, last checked 2 minutes ago". */
  state: string;
  /** What to do about it, when there is something to do. */
  next?: string;
}
const DAY = 86_400_000;

export function accountView(
  account: Pick<Account, "bindingState">,
  descriptor: Pick<ChannelCapability, "lastIngest"> | undefined,
  now = Date.now(),
): AccountView {
  switch (account.bindingState) {
    case "connected": {
      const checked = descriptor?.lastIngest;
      if (checked === undefined)
        return { group: "connected", tone: "good", state: "Connected, not checked yet" };
      const ago = formatRelativeTime(checked, now);
      return now - Date.parse(checked) > DAY
        ? {
            group: "connected",
            tone: "warn",
            state: `Connected, but last checked ${ago}`,
            next: "Your agent hasn't looked here for a while. Check that it is running.",
          }
        : { group: "connected", tone: "good", state: `Connected, last checked ${ago}` };
    }
    case "error":
      return {
        group: "connected",
        tone: "bad",
        state: "Your agent can't get in",
        next: "Its sign-in has stopped working. Connect the account again to fix this.",
      };
    case "setup-required":
      return { group: "available", tone: "quiet", state: "Not finished connecting" };
    case "disabled":
      return { group: "available", tone: "quiet", state: "Disconnected" };
    default:
      return { group: "available", tone: "quiet", state: "Not connected" };
  }
}
