// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare module specifiers
// AUTHORED-BY Claude Opus 5.6
import { mkdtempSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CredentialStore } from "../src/index.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pod-client-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const record = {
  version: 1,
  provider: "solid",
  webId: "https://alice.example/profile/card#me",
  issuer: "https://alice.example/",
  clientId: "my-agent_id",
  clientSecret: "synthetic-secret",
  addedAt: "2026-12-23T00:00:00Z",
} as const;

it("keeps one private record of the pod's client credentials", () => {
  const store = new CredentialStore(join(dir, "store"));
  expect(store.podClient()).toBeUndefined();
  store.putPodClient(record);
  expect(store.podClient()).toEqual(record);
  store.putPodClient({ ...record, madeBy: "setup" });
  expect(store.podClient()?.madeBy).toBe("setup");
  expect(statSync(join(dir, "store", "clients", "pod.json")).mode & 0o777).toBe(0o600);
});
it.each([
  { issuer: "not a url" },
  { issuer: "ftp://alice.example/" },
  { issuer: "https://user:pass@alice.example/" },
  { webId: "https://alice.example/card?token=1" },
  { clientSecret: "has space" },
  { clientId: "" },
  { extra: true },
  { madeBy: "someone" as "setup" },
])("refuses an invalid record without replacing the stored one: %o", (change) => {
  const store = new CredentialStore(join(dir, "store"));
  store.putPodClient(record);
  expect(() => store.putPodClient({ ...record, ...change })).toThrow("refused to store");
  expect(store.podClient()).toEqual(record);
});
it("accepts a token typed at a private prompt as well as a password-manager reference", () => {
  const store = new CredentialStore(join(dir, "store"));
  const token = {
    version: 1,
    name: "model-key",
    provider: "anthropic",
    account: "model",
    purpose: "read",
    token: "synthetic-key",
    credentialRef: "prompt",
  } as const;
  store.replaceTokenFile(token);
  expect(store.tokenFile("model-key")).toEqual(token);
  expect(() => store.putTokenFile({ ...token, credentialRef: "elsewhere" as "prompt" })).toThrow();
});
