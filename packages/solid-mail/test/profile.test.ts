// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it } from "vitest";
import { entities } from "../src/generated/model.js";
import { MailProfile, Predicates, parseMailbox, serialiseToTurtle } from "../src/index.js";

const DOCUMENT = "https://pod.example/mail/work/messages/1.ttl";
const MESSAGE = `${DOCUMENT}#it`;
const SETTINGS = "https://pod.example/mail/work/settings.ttl";
const UNTIL = new Date("2026-06-01T12:34:56.789Z");
const REPLY = "mailto:desk@example.org";
const CONTACT = "https://alice.example/profile#me";
const LIMIT = "😀".repeat(2000);
const PREFIXES = `
  @prefix mail: <https://jeswr.org/ns/profiles/mail#> .
  @prefix schema: <http://schema.org/> .
  @prefix sioc: <http://rdfs.org/sioc/ns#> .
  @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;

it("projects the new message fields and bounded account signature from the released shapes", async () => {
  const message = { replyTo: [REPLY, CONTACT], snoozedUntil: UNTIL };
  const { Message, MailSettings } = entities;
  expect(Message.parse(MESSAGE, Message.build(MESSAGE, message))).toEqual(message);
  expect(MailSettings.subject(SETTINGS)).toBe(SETTINGS);
  const text = await MailSettings.serialize(SETTINGS, { signature: LIMIT });
  expect(await MailSettings.parseDocument(SETTINGS, text)).toEqual({ signature: LIMIT });
  const tooLong = MailSettings.build(SETTINGS, { signature: `${LIMIT}!` });
  expect(MailSettings.parse(SETTINGS, tooLong)).toEqual({});
});

describe("Mailbox 1.1 message fields", () => {
  it("keeps reply addresses separate from both existing reply predicates", async () => {
    expect(Predicates.inReplyTo).toBe("http://schema.org/replyToUrl");
    expect(Predicates.replyTo).toBe("http://rdfs.org/sioc/ns#reply_of");
    expect(MailProfile.replyTo).toBe("https://jeswr.org/ns/profiles/mail#replyTo");
    const mailbox = await parseMailbox(
      `${PREFIXES}
        <#it> a schema:EmailMessage ;
          schema:replyToUrl <#parent> ; sioc:reply_of <#other> ;
          schema:toRecipient <${CONTACT}> .`,
      DOCUMENT,
    );
    const original = serialiseToTurtle(mailbox);
    const message = mailbox.message(MESSAGE);
    expect(message.snoozedUntil).toBeUndefined();
    const replies = message.replyTo;
    expect(replies.size).toBe(0);
    expect(serialiseToTurtle(mailbox)).toBe(original);
    message.replyTo.add(REPLY).add(REPLY).add(CONTACT);
    expect([...replies].sort()).toEqual([REPLY, CONTACT].sort());
    const parsed = await parseMailbox(serialiseToTurtle(mailbox), DOCUMENT);
    const back = parsed.message(MESSAGE);
    expect([...back.replyTo].sort()).toEqual([REPLY, CONTACT].sort());
    expect([...back.to]).toEqual([CONTACT]);
    expect(back.inReplyTo).toBe(`${DOCUMENT}#parent`);
    replies.delete(CONTACT);
    expect([...message.replyTo]).toEqual([REPLY]);
    replies.clear();
    expect(serialiseToTurtle(mailbox)).toBe(original);
  });

  it("applies the To address policy when reading and writing reply addresses", async () => {
    const mailbox = await parseMailbox(
      `${PREFIXES}
        <#it> a schema:EmailMessage ;
          mail:replyTo <${REPLY}>, <http://bob.example/>, <javascript:alert(1)>,
            <https://user@pod.example/>, "literal" .`,
      DOCUMENT,
    );
    const { replyTo } = mailbox.message(MESSAGE);
    expect([...replyTo].sort()).toEqual(["http://bob.example/", REPLY]);
    expect(replyTo.has("javascript:alert(1)")).toBe(false);
    for (const bad of [
      "javascript:alert(1)",
      "data:,x",
      "file:///tmp/a",
      "urn:x",
      "https://u@p/",
    ]) {
      expect(() => replyTo.add(bad)).toThrow(TypeError);
    }
    replyTo.add("relative");
    expect(replyTo.size).toBe(2);
    expect(serialiseToTurtle(mailbox)).toContain("javascript:alert(1)");
    expect(replyTo.delete("javascript:alert(1)")).toBe(true);
    replyTo.clear();
    expect(mailbox.size).toBe(1);
  });

  it("round-trips a snooze time and clears it independently of read state", async () => {
    expect(MailProfile.snoozedUntil).toBe("https://jeswr.org/ns/profiles/mail#snoozedUntil");
    const mailbox = await parseMailbox(
      `${PREFIXES} <#it> a schema:EmailMessage ;
        mail:snoozedUntil "2026-06-01T14:34:56.789+02:00"^^xsd:dateTime .`,
      DOCUMENT,
    );
    const message = mailbox.message(MESSAGE);
    expect(message.snoozedUntil).toEqual(UNTIL);
    expect(message.isRead).toBe(false);
    message.setRead(true, UNTIL);
    const later = new Date(UNTIL.getTime() + 1000);
    message.snoozedUntil = later;
    const parsed = await parseMailbox(serialiseToTurtle(mailbox), DOCUMENT);
    const back = parsed.message(MESSAGE);
    expect(back.snoozedUntil).toEqual(later);
    back.snoozedUntil = undefined;
    expect(back.snoozedUntil).toBeUndefined();
    expect(back.dateRead).toEqual(UNTIL);
    expect(serialiseToTurtle(parsed)).not.toContain("snoozedUntil");
    message.snoozedUntil = new Date(Number.NaN);
    expect(message.snoozedUntil).toBeUndefined();
  });

  it.each([
    '"2026-06-01"^^xsd:date',
    '"2026-06-01T12:34:56Z"',
    '"invalid"^^xsd:dateTime',
    '"2026-06-01T12:34:56Z"^^xsd:dateTime, "2026-06-02T12:34:56Z"^^xsd:dateTime',
  ])("ignores an invalid or ambiguous snooze time %s", async (value) => {
    const mailbox = await parseMailbox(
      `${PREFIXES} <#it> a schema:EmailMessage ; mail:snoozedUntil ${value} .`,
      DOCUMENT,
    );
    expect(mailbox.message(MESSAGE).snoozedUntil).toBeUndefined();
  });
});
