// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it } from "vitest";
import { canonicalJson, digestBytes, digestOf } from "./canonical.js";
import { MAX_PROSE_REPLY_BYTES, proseText, validateMessage } from "./schema.js";
import { MESSAGE_KINDS } from "./types.js";

const operation = { id: "urn:example:operation", version: "1" };
const bodies = {
  description: { description: {} },
  propose: { operation, terms: {}, termsDigest: "test-digest", round: 1 },
  accept: {
    proposal: "urn:example:proposal",
    termsDigest: "test-digest",
    agreement: "urn:example:agreement",
    selection: {},
  },
  invoke: { operation, basis: { kind: "public" }, input: {} },
  deliver: { ref: "urn:example:invocation", operation, basis: { kind: "public" }, output: {} },
  receipt: {
    ref: "urn:example:agreement",
    activity: "urn:example:activity",
    outcome: "completed",
    observed: {},
  },
};
const fields = {
  description: "description",
  propose: "terms",
  accept: "selection",
  invoke: "input",
  deliver: "output",
  receipt: "observed",
} as const;
const message = (kind: keyof typeof bodies, value: unknown) => ({
  profile: "urn:example:profile",
  configuration: "urn:example:configuration",
  id: "urn:example:message",
  conversation: "urn:example:conversation",
  kind,
  from: {},
  createdAt: "2026-10-26T10:30:00Z",
  expiresAt: "2026-10-26T11:30:00Z",
  body: { ...bodies[kind], [fields[kind]]: value },
});

describe("opaque message JSON", () => {
  it.each(
    Object.keys(bodies) as (keyof typeof bodies)[],
  )("preserves %s content and digest", (kind) => {
    const opaque = JSON.parse(
      '{"__proto__":{"retained":true},"nested":{"__proto__":null},"items":[{"__proto__":"retained"}],"constructor":{"prototype":"opaque"},"toJSON":"data"}',
    );
    const input = message(kind, opaque);
    if (kind === "propose") Object.assign(input.body, { termsDigest: digestOf(opaque) });
    const result = validateMessage(input);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.detail);
    const content = (result.message.body as unknown as Record<string, unknown>)[fields[kind]];
    expect(content).toBe(opaque);
    expect(Object.hasOwn(content as object, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(content)).toBe(Object.prototype);
    expect(canonicalJson(result.message)).toBe(canonicalJson(input));
    expect(digestOf(content)).toBe(digestOf(opaque));
  });

  it("refuses non-JSON content and non-object opaque fields", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const kind of Object.keys(bodies) as (keyof typeof bodies)[]) {
      for (const value of [
        null,
        [],
        "text",
        1,
        true,
        cyclic,
        { value: undefined },
        { value: NaN },
        { value: Infinity },
        { value: 1n },
        { value: () => null },
        { value: Symbol("invalid") },
      ]) {
        expect(validateMessage(message(kind, value))).toMatchObject({
          ok: false,
          reason: "malformed",
        });
      }
    }
  });
});

describe("prose reply", () => {
  const party = "https://owner.example/#id";
  const part = (bytes: string) => ({
    id: "urn:example:part",
    mediaType: "text/plain",
    digest: digestBytes(bytes),
    bytes,
  });
  const prose = (patch: Record<string, unknown> = {}, text = "Tuesday works.") => ({
    ...message("deliver", { reply: "urn:example:part" }),
    from: { actor: "https://agent.example/#id", onBehalfOf: party },
    inReplyTo: "urn:example:invocation",
    content: [part(text)],
    authorship: { method: "model-output", onBehalfOf: party },
    ...patch,
  });

  it("keeps the exact text and attribution, up to the byte bound", () => {
    const longest = "é".repeat(MAX_PROSE_REPLY_BYTES / 2);
    for (const input of [prose(), prose({}, longest)]) {
      const result = validateMessage(input);
      if (!result.ok) throw new Error(result.detail);
      expect(result.message).toEqual(input);
      expect(proseText(result.message)).toBe(input.content[0]?.bytes);
    }
    const structured = validateMessage(message("deliver", {}));
    expect(structured.ok && proseText(structured.message)).toBeUndefined();
  });

  it("refuses every other form of content or attribution", () => {
    const text = part("Tuesday works.");
    for (const patch of [
      { authorship: undefined },
      { inReplyTo: undefined },
      { from: { actor: "https://agent.example/#id" } },
      { authorship: { method: "model-output", onBehalfOf: "https://other.example/#id" } },
      { authorship: { method: "human", onBehalfOf: party } },
      { authorship: { method: "model-output", onBehalfOf: party, extra: true } },
      { content: [] },
      { content: [text, text] },
      { content: [{ ...text, digest: digestBytes("Other") }] },
      { content: [{ ...text, mediaType: "text/html" }] },
      { content: [{ ...text, id: "urn:example:other" }] },
      { content: [{ ...text, extra: true }] },
      { content: [part("")] },
      { content: [part("\ud800")] },
      { content: [part("é".repeat(MAX_PROSE_REPLY_BYTES / 2 + 1))] },
      { body: { ...prose().body, output: { reply: "urn:example:part", slot: "10:00" } } },
      { kind: "receipt", body: bodies.receipt },
    ])
      expect(validateMessage(prose(patch))).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/^(malformed|unsupported-term)$/),
      });
  });
});

describe("structured model authorship", () => {
  const party = "https://owner.example/#id";
  const otherBodies = {
    describe: {},
    refuse: { ref: "urn:example:request", reason: "not-authorised", detail: "I cannot do that." },
    unsupported: { ref: "urn:example:request", reason: "unsupported-operation" },
    indeterminate: { ref: "urn:example:request", reason: "capacity" },
  };

  it.each(
    MESSAGE_KINDS,
  )("accepts a matching mark on %s and refuses other parties or content", (kind) => {
    const input = {
      ...message("deliver", {}),
      kind,
      body: { ...bodies, ...otherBodies }[kind],
      from: { actor: "https://agent.example/#id", onBehalfOf: party },
      authorship: { method: "model-output", onBehalfOf: party },
    };
    expect(validateMessage(input)).toEqual({ ok: true, message: input });
    for (const patch of [
      { from: { actor: input.from.actor } },
      { authorship: { method: "model-output", onBehalfOf: "https://other.example/#id" } },
      { authorship: { method: "model-output" } },
      {
        content: [
          {
            id: "urn:example:part",
            mediaType: "text/plain",
            bytes: "Text",
            digest: digestBytes("Text"),
          },
        ],
      },
    ]) {
      expect(validateMessage({ ...input, ...patch })).toMatchObject({
        ok: false,
        detail: expect.stringMatching(/authorship|content/),
      });
    }
  });
});
