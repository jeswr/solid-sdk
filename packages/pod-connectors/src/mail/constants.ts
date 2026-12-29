// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
/**
 * Mail IRIs. The pod-mail vocabulary has one source of truth, `@jeswr/solid-mail/vocab`
 * (sst-yfi.2); this module re-exports it under the connector's historical names.
 */
import { Classes, Predicates, SCHEMA } from "@jeswr/solid-mail/vocab";

export {
  Classes,
  DCT,
  Flags,
  FOAF,
  LDP,
  PIM,
  Predicates,
  RDF,
  RDFS,
  SCHEMA,
  SIOC,
  SOLID,
  XSD,
} from "@jeswr/solid-mail/vocab";

/** Connector names retained for compatibility with the MailWriter. */
export const MAIL_SCHEMA = SCHEMA;
export const MAIL_CLASSES = {
  EmailMessage: Classes.EmailMessage,
  Conversation: Classes.Conversation,
  SiocThread: Classes.SiocThread,
  Folder: Classes.Folder,
  MediaObject: `${SCHEMA}MediaObject`,
} as const;
export const MAIL_PREDICATES = {
  ...Predicates,
  encodingFormat: `${SCHEMA}encodingFormat`,
} as const;
