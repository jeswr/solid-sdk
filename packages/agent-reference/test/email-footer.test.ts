// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
import { expect, it } from "vitest";
import { envelopeBytes } from "../src/bindings/bytes.js";
import {
  FOOTER_LINK,
  footerHtml,
  footerText,
  footerVariant,
  splitFooter,
} from "../src/bindings/email-footer.js";
import { readEmail, writeEmail } from "../src/bindings/email-mime.js";
import type { JsonObject, Message } from "../src/core/types.js";
import { CONFIG_ED25519, CONFIG_TRANSPORT_EMAIL } from "../src/profile/configurations.js";
import { BASELINE_REQUIRED_SCENARIOS } from "../src/profile/description.js";

const names = { agent: "Sam's agent", principal: "Sam" };

it("renders the exact four lines of both variants", () => {
  expect(footerText({ ...names, variant: "named" }).split("\n")).toEqual([
    "Sent by Sam's agent, an automated assistant acting for Sam.",
    "It is an Answerable agent: this message is signed, says what the agent is allowed to do, and is recorded.",
    "You can reply as normal. If you use an agent of your own, it can check all of this for you.",
    "Get one that is Answerable too: https://answerableagents.org/#/start",
  ]);
  expect(footerText({ ...names, variant: "neutral" }).split("\n")).toEqual([
    "Sent by Sam's agent, an automated assistant acting for Sam.",
    "I use an agent that supports signed messages: a signed copy of this message is attached.",
    "You can reply as normal. If you use an agent of your own, it can check the signed copy for you.",
    `What this means, and how to get such an agent: ${FOOTER_LINK}`,
  ]);
  const longName = "x".repeat(119);
  expect(
    footerText({
      agent: `Agent\r\n\t\u007f`,
      principal: `${longName}😀extra`,
      variant: "neutral",
    }).split("\n")[0],
  ).toBe(`Sent by Agent    , an automated assistant acting for ${longName}😀.`);
});

it("uses the same HTTPS link across recipients, messages and conversations", () => {
  const link = new URL(FOOTER_LINK);
  expect(link).toMatchObject({
    protocol: "https:",
    pathname: "/",
    search: "",
    username: "",
    password: "",
    hash: "#/start",
  });
  for (let i = 0; i < 20; i++) {
    const to = `recipient-${i}@fictional.example`;
    const messageId = `message-${i}@fictional.example`;
    const conversation = `urn:test:conversation:${i}`;
    const variant = i % 2 === 0 ? "neutral" : "named";
    const sender = { agent: `Agent ${i}`, principal: `Principal ${i}` };
    const body = `Message ${messageId} in ${conversation}`;
    const mime = writeEmail(
      { bytes: envelopeBytes({ messageId, conversation }), mediaType: "application/ld+json" },
      `${body}\n\n${footerText({ ...sender, variant })}`,
      "https://fictional.example/description",
      { to, messageId, from: "sender@fictional.example", date: "Fri, 13 Nov 2026 09:00:00 +0000" },
    );
    const { readable } = readEmail(mime);
    expect(readable.match(/https:\/\/\S+/g)?.map((url) => Buffer.from(url))).toEqual([
      Buffer.from(FOOTER_LINK),
    ]);
    expect(splitFooter(readable, sender)).toEqual({ body, variant });
  }
});

it("escapes names in HTML and keeps only the fixed anchor", () => {
  const html = footerHtml({
    agent: '<Agent & "Helper">',
    principal: '"Sam" & <friend>',
    variant: "neutral",
  });
  expect(html).toContain("&lt;Agent &amp; &quot;Helper&quot;&gt;");
  expect(html).toContain("&quot;Sam&quot; &amp; &lt;friend&gt;");
  expect(html.match(/<a\b[^>]*>[^<]*<\/a>/g)).toEqual([
    `<a href="${FOOTER_LINK}">${FOOTER_LINK}</a>`,
  ]);
  expect(html).not.toMatch(/<img|style|src=/i);
});

it("splits only an exact suffix for the signed sender", () => {
  const footer = footerText({ ...names, variant: "neutral" });
  const body = "Existing readable text";
  const mail = `${body}\n\n${footer}`;
  expect(splitFooter(mail, names)).toEqual({ body, variant: "neutral" });
  for (const readable of [
    mail.replace("as normal", "urgently"),
    mail.replace(FOOTER_LINK, `${FOOTER_LINK}?recipient=Sam`),
    `${body}\n\n${footerText({ ...names, principal: "Lee", variant: "neutral" })}`,
    `${mail}\n\nMore text`,
  ]) {
    expect(splitFooter(readable, names)).toEqual({ body: readable, variant: "none" });
  }
});

it("names Answerable only for the sender's CF-10 claim for the signed configuration", () => {
  const configuration = "baseline/0.1";
  const actor = "urn:test:agent";
  const claim = {
    configuration,
    scenarios: [...BASELINE_REQUIRED_SCENARIOS],
    level: 1,
    commit: "0123456789abcdef",
    evidence: "scenario-runs.json",
  };
  const message = (conformance: JsonObject[], describes = actor): Message<"description"> => ({
    kind: "description",
    id: "urn:test:message",
    conversation: "urn:test:conversation",
    profile: "urn:test:profile",
    createdAt: "2026-11-13T09:00:00.000Z",
    expiresAt: "2026-11-13T10:00:00.000Z",
    configuration,
    from: { actor },
    to: { actor: "urn:test:peer" },
    body: { description: { type: "ImplementationDescription", describes, conformance } },
  });
  expect(footerVariant(message([claim]))).toBe("named");
  expect(footerVariant({ ...message([claim]), configuration: CONFIG_ED25519 })).toBe("named");
  expect(footerVariant(message([{ ...claim, configuration: "email/0.1" }]))).toBe("neutral");
  expect(
    footerVariant(
      message([{ claim: configuration, level: "self-test-real-crypto", evidence: "fixture" }]),
    ),
  ).toBe("neutral");
  expect(footerVariant(message([]))).toBe("neutral");
  expect(footerVariant(message([{ ...claim, level: 0, scenarios: [] }]))).toBe("neutral");
  expect(footerVariant(message([{ ...claim, scenarios: ["mortgage-core"] }]))).toBe("neutral");
  expect(
    footerVariant(message([{ ...claim, scenarios: [...claim.scenarios, "mortgage-core"] }])),
  ).toBe("neutral");
  const email = (scenarios: string[]) => ({
    ...message([{ ...claim, configuration: CONFIG_TRANSPORT_EMAIL, scenarios }]),
    configuration: CONFIG_TRANSPORT_EMAIL,
  });
  expect(footerVariant(email([]))).toBe("neutral");
  expect(footerVariant(email(["mortgage-core"]))).toBe("neutral");
  expect(footerVariant(email(["mortgage-main"]))).toBe("named");
  expect(footerVariant(message([claim], "urn:test:other"))).toBe("neutral");
});
