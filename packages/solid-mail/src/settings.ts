// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { entities } from "./generated/model.js";
import { publicWrapper } from "./wrapper.js";

/** Settings for one account, with its settings document IRI as the subject. */
export class MailSettings extends publicWrapper(entities.MailSettings.Wrapper) {}
