// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// The literal IRIs themselves are pinned in @jeswr/solid-mail (test/vocab.test.ts); this
// checks only the connector's own names and the two IRIs it adds.
import { expect, it } from "vitest";
import { MAIL_CLASSES, MAIL_PREDICATES, MAIL_SCHEMA } from "./constants.js";

it("keeps the connector's mail names on the expected IRIs", () => {
  expect(MAIL_SCHEMA).toBe("http://schema.org/");
  expect(MAIL_CLASSES).toEqual({
    EmailMessage: "http://schema.org/EmailMessage",
    Conversation: "http://schema.org/Conversation",
    SiocThread: "http://rdfs.org/sioc/ns#Thread",
    Folder: "http://schema.org/Collection",
    MediaObject: "http://schema.org/MediaObject",
  });
  expect(MAIL_PREDICATES).toMatchObject({
    headline: "http://schema.org/headline",
    sender: "http://schema.org/sender",
    container: "http://rdfs.org/sioc/ns#has_container",
    encodingFormat: "http://schema.org/encodingFormat",
  });
});
