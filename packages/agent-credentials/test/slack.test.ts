// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, it } from "vitest";
import { createSlackTokenProvider } from "../src/slack.js";
import { CredentialStore } from "../src/store.js";

it("pins Slack history, send and Socket Mode grants without falling back between installs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "slack-grants-"));
  try {
    const store = new CredentialStore(join(dir, "store"));
    const account = "team-one";
    const socketAccount = "team-one-app";
    const ref = { id: account };
    const tokens = createSlackTokenProvider({ store, account, socketAccount });
    const record = {
      name: "reader",
      account,
      purpose: "read" as const,
      version: 1 as const,
      provider: "slack" as const,
      token: "xoxp-synthetic-history",
      credentialRef: "op://fixture/item/read",
    };
    store.putTokenFile(record);
    expect(await tokens.read(ref)).toEqual({ access: "read", accessToken: record.token });
    await expect(tokens.send(ref)).rejects.toThrow(/exactly one/);
    await expect(tokens.socket(ref)).rejects.toThrow(/exactly one/);
    store.putTokenFile({
      ...record,
      name: "writer",
      purpose: "send",
      token: "xoxp-synthetic-writer",
    });
    store.putTokenFile({
      ...record,
      name: "socket",
      account: socketAccount,
      token: "xapp-synthetic-app",
    });
    expect(await tokens.send(ref)).toEqual({
      access: "send",
      accessToken: "xoxp-synthetic-writer",
    });
    expect(await tokens.socket(ref)).toEqual({ access: "read", accessToken: "xapp-synthetic-app" });
    for (const get of [tokens.read, tokens.send, tokens.socket])
      await expect(get({ id: "team-two" })).rejects.toThrow(/account/);
    store.putTokenFile({ ...record, name: "writer", purpose: "send" });
    expect((await tokens.send(ref)).accessToken).toBe(record.token);
    store.putTokenFile({ ...record, name: "socket", account: socketAccount });
    await expect(tokens.socket(ref)).rejects.toThrow(/token kind/);
    store.putTokenFile({ ...record, token: "xapp-synthetic-app" });
    await expect(tokens.read(ref)).rejects.toThrow(/token kind/);
    expect(() => createSlackTokenProvider({ store, account, socketAccount: account })).toThrow(
      /separate/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
