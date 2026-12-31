// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5

import { ChatRepairPendingError } from "@jeswr/solid-chat-interop";
import { describe, expect, it } from "vitest";
import {
  CHAT_ACP_UNVERIFIED,
  CHAT_REPAIR_REQUIRED,
  CHAT_RESET_REQUIRED,
  CLIENT_IRI_REQUIRED,
  POLICY_MISSING,
  podOutputError,
} from "../src/output.js";

describe("podOutputError", () => {
  it.each([
    "Audit protection unavailable",
    "Memory protection unavailable",
    "Chat protection unavailable",
  ])("gives the owner a next step for %s", (message) => {
    expect(podOutputError(new Error(message)).message).toBe(
      `${message}. Ask the pod owner to check that the folder and its contents are private and the server can read the access rules, then try again.`,
    );
  });
  it("explains why the owner needs separate rules for a chat item", () => {
    expect(podOutputError(new Error("Shared chat ACL documents cannot be replaced")).message).toBe(
      "Chat protection unavailable. Ask the pod owner to give this chat item its own private access rules without changing access to other items, then try again.",
    );
  });
  it.each([
    CHAT_ACP_UNVERIFIED,
    CLIENT_IRI_REQUIRED,
    POLICY_MISSING,
  ])("passes the fixed %s refusal through", (message) => {
    expect(podOutputError(new Error(message)).message).toBe(message);
  });

  it.each([
    new Error("Chat protection unavailable: https://pod.example/private/chats/.acl"),
    new Error("Shared chat ACL documents cannot be replaced: https://pod.example/.acl"),
    new Error("chat protection unavailable"),
    "Chat protection unavailable ",
    new Error(`${CHAT_ACP_UNVERIFIED}: https://pod.example/private/chats/.acr`),
    new Error(`${CLIENT_IRI_REQUIRED} not-an-iri`),
  ])("keeps near-miss and value-bearing messages generic", (error) => {
    expect(podOutputError(error).message).toBe("Pod operation failed");
  });

  // sst-7427: the typed pending reasons reach the owner instead of a generic failure.
  it("maps ChatRepairPendingError by code and reason, also from another package instance", () => {
    expect(podOutputError(new ChatRepairPendingError()).message).toBe(CHAT_REPAIR_REQUIRED);
    expect(podOutputError(new ChatRepairPendingError("reset-required")).message).toBe(
      CHAT_RESET_REQUIRED,
    );
    const foreign = Object.assign(new Error("x https://pod.example/"), {
      code: "CHAT_REPAIR_PENDING",
      reason: "reset-required",
    });
    expect(podOutputError(foreign).message).toBe(CHAT_RESET_REQUIRED);
    // An unknown reason falls back to the non-destructive repair step, never to a reset.
    expect(
      podOutputError(Object.assign(new Error("x"), { code: "CHAT_REPAIR_PENDING", reason: "?" }))
        .message,
    ).toBe(CHAT_REPAIR_REQUIRED);
    expect(podOutputError({ code: "CHAT_REPAIR_PENDING" }).message).toBe("Pod operation failed");
  });
});
