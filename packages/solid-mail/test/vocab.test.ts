// AUTHORED-BY Claude Opus 5.5
// Pins the literal IRIs that @jeswr/pod-connectors' mail writer reads and writes through
// this module (its src/mail/vocab.ts accessors), so a change here cannot silently move
// connector output away from what the Mail app reads.
import { expect, it } from "vitest";
import { Classes, Flags, Predicates, SCHEMA, SIOC } from "../src/vocab.js";

it("keeps the namespace IRIs the connector writer depends on", () => {
  expect(SCHEMA).toBe("http://schema.org/");
  expect(SIOC).toBe("http://rdfs.org/sioc/ns#");
});

it("keeps the class IRIs the connector writer depends on", () => {
  expect({
    EmailMessage: Classes.EmailMessage,
    Conversation: Classes.Conversation,
    SiocThread: Classes.SiocThread,
    Folder: Classes.Folder,
  }).toEqual({
    EmailMessage: "http://schema.org/EmailMessage",
    Conversation: "http://schema.org/Conversation",
    SiocThread: "http://rdfs.org/sioc/ns#Thread",
    Folder: "http://schema.org/Collection",
  });
});

it("keeps the predicate IRIs the connector writer depends on", () => {
  expect({
    type: Predicates.type,
    headline: Predicates.headline,
    text: Predicates.text,
    articleBody: Predicates.articleBody,
    sender: Predicates.sender,
    toRecipient: Predicates.toRecipient,
    ccRecipient: Predicates.ccRecipient,
    bccRecipient: Predicates.bccRecipient,
    dateSent: Predicates.dateSent,
    dateReceived: Predicates.dateReceived,
    dateRead: Predicates.dateRead,
    messageAttachment: Predicates.messageAttachment,
    container: Predicates.container,
    encoding: Predicates.encoding,
    identifier: Predicates.identifier,
    partOf: Predicates.partOf,
    hasPart: Predicates.hasPart,
    inReplyTo: Predicates.inReplyTo,
    name: Predicates.name,
    title: Predicates.title,
  }).toEqual({
    type: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
    headline: "http://schema.org/headline",
    text: "http://schema.org/text",
    articleBody: "http://schema.org/articleBody",
    sender: "http://schema.org/sender",
    toRecipient: "http://schema.org/toRecipient",
    ccRecipient: "http://schema.org/ccRecipient",
    bccRecipient: "http://schema.org/bccRecipient",
    dateSent: "http://schema.org/dateSent",
    dateReceived: "http://schema.org/dateReceived",
    dateRead: "http://schema.org/dateRead",
    messageAttachment: "http://schema.org/messageAttachment",
    container: "http://rdfs.org/sioc/ns#has_container",
    encoding: "http://schema.org/encoding",
    identifier: "http://schema.org/identifier",
    partOf: "http://schema.org/isPartOf",
    hasPart: "http://schema.org/hasPart",
    inReplyTo: "http://schema.org/replyToUrl",
    name: "http://schema.org/name",
    title: "http://purl.org/dc/terms/title",
  });
  // The read flag is the dateRead predicate, not a separate boolean.
  expect(Flags.isRead).toBe("http://schema.org/dateRead");
});
