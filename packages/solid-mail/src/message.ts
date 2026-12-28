// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { entities } from "./generated/model.js";
import { guardIriFields, isAddressIri, isHttpIri } from "./iri.js";
import { publicWrapper } from "./wrapper.js";

/** Generated live fields; the facade keeps read-state policy and the original name. */
export class Message extends publicWrapper(entities.Message.Wrapper) {
  markMessage(): void {
    this.mark();
  }
  get isRead(): boolean {
    return this.dateRead !== undefined;
  }
  setRead(read: boolean, at: Date = new Date()): void {
    this.dateRead = read ? at : undefined;
  }
}

// Untrusted pod data: addresses must be mailto: or http(s), every other link http(s).
guardIriFields(Message.prototype, entities.Message.Wrapper.prototype, {
  sender: isAddressIri,
  to: isAddressIri,
  replyTo: isAddressIri,
  cc: isAddressIri,
  bcc: isAddressIri,
  attachments: isHttpIri,
  encoding: isHttpIri,
  partOfThread: isHttpIri,
  inReplyTo: isHttpIri,
  folderIris: isHttpIri,
});
