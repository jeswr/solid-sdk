// AUTHORED-BY Codex GPT-6
// Shared send-only contracts for refusals and wire previews.
export { ProviderRejectedError, SendNotDispatchedError } from "../errors.js";
export {
  HUMAN_TEXT_HEADING,
  MAX_PREVIEW_LENGTH,
  SIGNED_MESSAGE_HEADING,
  signedPayloadJson,
} from "../preview.js";
export type { ProposalContext } from "../types.js";
