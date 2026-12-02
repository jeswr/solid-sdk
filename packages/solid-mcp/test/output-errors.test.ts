// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import {
  CHAT_ACP_UNSUPPORTED,
  CLIENT_IRI_REQUIRED,
  POLICY_MISSING,
  podOutputError,
} from "../src/output.js";

describe("podOutputError", () => {
  it.each([
    "Audit protection unavailable",
    "Memory protection unavailable",
    "Chat protection unavailable",
    CHAT_ACP_UNSUPPORTED,
    CLIENT_IRI_REQUIRED,
    POLICY_MISSING,
  ])("passes the fixed %s refusal through", (message) => {
    expect(podOutputError(new Error(message)).message).toBe(message);
  });

  it.each([
    new Error("Chat protection unavailable: https://pod.example/private/chats/.acl"),
    new Error("chat protection unavailable"),
    "Chat protection unavailable ",
    new Error(`${CHAT_ACP_UNSUPPORTED}: https://pod.example/private/chats/.acr`),
    new Error(`${CLIENT_IRI_REQUIRED} not-an-iri`),
  ])("keeps near-miss and value-bearing messages generic", (error) => {
    expect(podOutputError(error).message).toBe("Pod operation failed");
  });
});
