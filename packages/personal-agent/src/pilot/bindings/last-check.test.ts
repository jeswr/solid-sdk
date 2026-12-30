// AUTHORED-BY Codex GPT-6.1 Sol
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { AgentHost } from "../host.js";
import type { OutboundMessage } from "../runtime/agent.js";
import { type TransmissionIo, TransmissionLastCheckError } from "../runtime/transmission.js";
import { A2aDispatcher } from "./a2a.js";
import { PublicDispatcher } from "./public-http.js";

it.each([
  "a2a",
  "public",
] as const)("%s passes the runtime fence through to the base fetch", async (binding) => {
  const dir = mkdtempSync(join(tmpdir(), "binding-last-check-"));
  const out = {
    id: "urn:message:last-check",
    conversation: "urn:conversation:last-check",
    kind: "invoke",
    toActor: "urn:agent:peer",
    wire: { format: "awp-unsigned-json/0.1", payload: "{}" },
  } as OutboundMessage;
  const lastCheck = vi.fn(() => {
    throw new TransmissionLastCheckError("expired", "expired during preparation");
  });
  const base = vi.fn<typeof fetch>().mockRejectedValue(new Error("must not dispatch"));
  const host = {
    call: async (work: () => Promise<unknown>) => work(),
    sendFailed: () => undefined,
    undelivered: () => [out],
    agent: {
      dir,
      rt: {
        commitment: () => undefined,
        owedCommitments: () => [],
        transmit: async (_req: unknown, io: TransmissionIo) => {
          await io.send(out, lastCheck);
          return { status: "uncertain", detail: "unused" };
        },
      },
    },
  } as unknown as AgentHost;
  try {
    const dispatcher =
      binding === "a2a"
        ? new A2aDispatcher(
            host,
            [
              {
                actor: out.toActor as string,
                url: "http://127.0.0.1:4319/a2a/jsonrpc",
                token: "synthetic",
              },
            ],
            () => {},
            1000,
            base,
          )
        : new PublicDispatcher(
            host,
            [{ actor: out.toActor as string, url: "http://127.0.0.1:4319/awp/public" }],
            () => {},
            1000,
            undefined,
            base,
          );
    await dispatcher.dispatch();
    expect(lastCheck).toHaveBeenCalledOnce();
    expect(base).not.toHaveBeenCalled();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
