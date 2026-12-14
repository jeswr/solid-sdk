// AUTHORED-BY GPT 6.2 Sol (OpenAI Codex)
import { digestOf } from "../core/canonical.js";

export type GateSubject = (
  | { readonly messageId: string; readonly messageDigest: string }
  | { readonly actionId: string; readonly actionDigest: string }
) & { readonly configuration?: string };

export function messageSubject(
  messageDigest: string,
  messageId = `urn:awp:message:${messageDigest}`,
) {
  return { messageId, messageDigest };
}

/** Action intents have no separate identifier. Use the address of the exact intent. */
export function actionSubject(actionDigest: string, actionId = `urn:awp:action:${actionDigest}`) {
  return { actionId, actionDigest };
}

/** A gate can stop an attempt before an action intent exists. Bind its available inputs. */
export function attemptSubject(action: string, target: string, conversation?: string) {
  return actionSubject(digestOf({ action, target, conversation }));
}
