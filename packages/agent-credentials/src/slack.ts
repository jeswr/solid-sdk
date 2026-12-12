// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type CredentialStore, HelperError } from "./store.js";
import { StoreTokenProvider } from "./token-provider.js";

/** One workspace. The app-level Socket Mode grant lives under a distinct read-only
 * store key. Even a single user installation needs two explicit purpose records. */
export function createSlackTokenProvider({
  store,
  account,
  socketAccount,
}: {
  readonly store: CredentialStore;
  readonly account: string;
  readonly socketAccount: string;
}) {
  if (socketAccount === account)
    throw new HelperError("account", "Slack requires separate app and user records");
  const tokens = new StoreTokenProvider("slack", { store });
  type Ref = { readonly id: string };
  async function grant<P extends "read" | "send">(ref: Ref, purpose: P, app = false) {
    if (ref.id !== account) throw new HelperError("account", "Slack account mismatch");
    const accessToken = await tokens[purpose](app ? socketAccount : account);
    if (!(app ? /^xapp-[\w-]+$/ : /^xoxp-[\w-]+$/).test(accessToken))
      throw new HelperError("refused", "Unexpected Slack token kind");
    return { access: purpose, accessToken };
  }
  return {
    read: (ref: Ref) => grant(ref, "read"),
    send: (ref: Ref) => grant(ref, "send"),
    socket: (ref: Ref) => grant(ref, "read", true),
  };
}
