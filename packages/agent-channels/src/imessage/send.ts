// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { exactKeys } from "../preview.js";
import { check, stringField } from "../provider/chat.js";
import { type ChatSendOptions, createChatSend } from "../provider/chat-plan.js";
import { handleHash, type MessagesHost, messagesHost } from "./shared.js";

export interface MessagesDispatch {
  readonly service: MessagesHost["service"];
  readonly handleHash: string;
  readonly text: string;
}
export interface IMessageSendOptions extends ChatSendOptions, MessagesHost {
  readonly recipients: ReadonlyMap<string, string>;
  /** Trusted local Messages effect. Resolve only the pinned hash. Invoke synchronously
   * on entry with separate arguments and no shell. No host transport is provided. */
  readonly dispatch: (message: MessagesDispatch) => Promise<string>;
}
export function createIMessageSend(options: IMessageSendOptions) {
  const { service, profile } = messagesHost(options);
  const { dispatch } = options;
  check(typeof dispatch === "function");
  const recipients = new Map(options.recipients);
  return createChatSend(options, {
    id: "imessage",
    profile,
    build(actor, text) {
      return {
        route: {},
        request: { service, handleHash: handleHash(recipients.get(actor)), text },
      };
    },
    inspect({ route, request }) {
      exactKeys(route, [], "Messages route");
      exactKeys(request, ["service", "handleHash", "text"], "Messages dispatch");
      check(request.service === "iMessage" || request.service === "SMS");
      return {
        text: request.text,
        destinations: [
          ["Messages service", request.service],
          ["Recipient handle hash", handleHash(request.handleHash)],
        ],
      };
    },
    delivery: {
      async dispatch(request) {
        try {
          const receipt = await dispatch({
            service,
            handleHash: request.handleHash as string,
            text: request.text as string,
          });
          return stringField(receipt, /^[\w-]{1,128}$/);
        } catch {
          throw new Error("Messages dispatch uncertain");
        }
      },
    },
  });
}
