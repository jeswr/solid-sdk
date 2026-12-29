// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import * as entry0 from "@jeswr/agent-channels";
import * as entry14 from "@jeswr/agent-channels/a2a";
import * as entry29 from "@jeswr/agent-channels/a2a/send";
import * as entry9 from "@jeswr/agent-channels/bluesky";
import * as entry25 from "@jeswr/agent-channels/bluesky/send";
import * as entry17 from "@jeswr/agent-channels/direct";
import * as entry32 from "@jeswr/agent-channels/direct/send";
import * as entry8 from "@jeswr/agent-channels/discord";
import * as entry24 from "@jeswr/agent-channels/discord/send";
import * as entry2 from "@jeswr/agent-channels/email-mime";
import * as entry18 from "@jeswr/agent-channels/email-mime/send";
import * as entry11 from "@jeswr/agent-channels/github";
import * as entry3 from "@jeswr/agent-channels/gmail";
import * as entry19 from "@jeswr/agent-channels/gmail/send";
import * as entry4 from "@jeswr/agent-channels/graph-mail";
import * as entry20 from "@jeswr/agent-channels/graph-mail/send";
import * as entry5 from "@jeswr/agent-channels/graph-teams";
import * as entry21 from "@jeswr/agent-channels/graph-teams/send";
import * as entry13 from "@jeswr/agent-channels/imessage";
import * as entry28 from "@jeswr/agent-channels/imessage/send";
import * as entry10 from "@jeswr/agent-channels/mastodon";
import * as entry26 from "@jeswr/agent-channels/mastodon/send";
import * as entry6 from "@jeswr/agent-channels/matrix";
import * as entry22 from "@jeswr/agent-channels/matrix/send";
import * as entry15 from "@jeswr/agent-channels/mcp";
import * as entry30 from "@jeswr/agent-channels/mcp/send";
import * as providerSend from "@jeswr/agent-channels/provider/send";
import * as entry16 from "@jeswr/agent-channels/public-http";
import * as entry31 from "@jeswr/agent-channels/public-http/send";
import * as entry7 from "@jeswr/agent-channels/slack";
import * as entry23 from "@jeswr/agent-channels/slack/send";
import * as entry12 from "@jeswr/agent-channels/telegram";
import * as entry27 from "@jeswr/agent-channels/telegram/send";
import * as entry1 from "@jeswr/agent-channels/testing";
import * as entry33 from "@jeswr/agent-channels/testing/send";
import * as x from "@jeswr/agent-channels/x";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { existsSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { fileURLToPath } from "url";
import { expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const modules: Record<string, object> = {
  ".": entry0,
  "./testing": entry1,
  "./email-mime": entry2,
  "./gmail": entry3,
  "./x": x,
  "./graph-mail": entry4,
  "./graph-teams": entry5,
  "./matrix": entry6,
  "./slack": entry7,
  "./discord": entry8,
  "./bluesky": entry9,
  "./mastodon": entry10,
  "./github": entry11,
  "./telegram": entry12,
  "./imessage": entry13,
  "./a2a": entry14,
  "./mcp": entry15,
  "./public-http": entry16,
  "./direct": entry17,
  "./email-mime/send": entry18,
  "./gmail/send": entry19,
  "./graph-mail/send": entry20,
  "./graph-teams/send": entry21,
  "./matrix/send": entry22,
  "./slack/send": entry23,
  "./discord/send": entry24,
  "./bluesky/send": entry25,
  "./mastodon/send": entry26,
  "./telegram/send": entry27,
  "./imessage/send": entry28,
  "./a2a/send": entry29,
  "./mcp/send": entry30,
  "./public-http/send": entry31,
  "./direct/send": entry32,
  "./provider/send": providerSend,
  "./testing/send": entry33,
};
const entries = Object.entries(manifest.exports) as [string, { types: string; default: string }][];

it("declares the root and testing entry points on Node >=24", () => {
  expect(Object.keys(modules)).toEqual(Object.keys(manifest.exports));
  expect(manifest.exports).toHaveProperty(".");
  expect(manifest.exports).toHaveProperty("./testing");
  expect(manifest.type).toBe("module");
  expect(manifest.engines.node).toBe(">=24");
});

it.each(entries)("resolves the declared %s surface", (subpath, target) => {
  expect(existsSync(fileURLToPath(new URL(`../${target.types}`, import.meta.url)))).toBe(true);
  const entry = new URL(`../${target.default}`, import.meta.url);
  const specifier = manifest.name + (subpath === "." ? "" : subpath.slice(1));
  expect(import.meta.resolve(specifier)).toBe(entry.href);
  if (
    ![
      ".",
      "./testing",
      "./direct",
      "./direct/send",
      "./email-mime",
      "./email-mime/send",
      "./gmail",
      "./gmail/send",
      "./x",
      "./github",
      "./graph-mail",
      "./graph-mail/send",
      "./graph-teams",
      "./graph-teams/send",
      "./mastodon",
      "./mastodon/send",
      "./discord",
      "./discord/send",
      "./matrix",
      "./matrix/send",
      "./slack",
      "./slack/send",
      "./bluesky",
      "./bluesky/send",
      "./telegram",
      "./telegram/send",
      "./imessage",
      "./imessage/send",
      "./a2a/send",
      "./mcp/send",
      "./provider/send",
    ].includes(subpath)
  )
    expect(Object.getOwnPropertyNames(modules[subpath])).toEqual([]);
});

// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
it.each([
  ["Slack", entry7, entry23],
  ["Bluesky", entry9, entry25],
  ["Telegram", entry12, entry27],
  ["IMessage", entry13, entry28],
] as const)("separates the %s reader from its executor-only sender", (name, reader, sender) => {
  const read = `create${name}Reader`;
  const send = `create${name}Send`;
  expect(reader).toHaveProperty(read, expect.any(Function));
  expect(reader).toHaveProperty("ORIGINS");
  expect(sender).toHaveProperty(send, expect.any(Function));
  expect(sender).not.toHaveProperty(read);
  expect(reader).not.toHaveProperty(send);
  expect(entry0).not.toHaveProperty(send);
  expect(entry0).not.toHaveProperty(read);
});

it("keeps send factories out of root and reader exports", () => {
  expect(providerSend.ProviderRejectedError).toBe(entry0.ProviderRejectedError);
  expect(entry0).toHaveProperty("readEnvelope");
  expect(entry0).not.toHaveProperty("createDirectSend");
  expect(entry0).not.toHaveProperty("createInMemoryDirectBinding");
  expect(entry17).not.toHaveProperty("createDirectSend");
  expect(entry32).toHaveProperty("createDirectSend");
  expect(entry1).toHaveProperty("createInMemoryDirectBinding");
  expect(entry11).toHaveProperty("createGithubReader");
  expect(entry11).not.toHaveProperty("send");
  expect(manifest.exports).not.toHaveProperty("./github/send");
});

it("keeps Gmail send and MIME render factories out of read surfaces", () => {
  expect(entry0).not.toHaveProperty("createGmailSend");
  expect(entry3).not.toHaveProperty("createGmailSend");
  expect(entry2).not.toHaveProperty("createEmailRenderer");
  expect(entry19).toHaveProperty("createGmailSend");
  expect(entry18).toHaveProperty("createEmailRenderer");
  expect(x).toHaveProperty("createXReader");
  expect(x).not.toHaveProperty("send");
  expect(entry0).not.toHaveProperty("createXReader");
  expect(manifest.exports).not.toHaveProperty("./x/send");
});

it("keeps Graph mail sending out of the root and reader surfaces", () => {
  expect(entry0).not.toHaveProperty("createGraphMailSend");
  expect(entry4).toHaveProperty("createGraphMailReader");
  expect(entry4).not.toHaveProperty("createGraphMailSend");
  expect(entry20).toHaveProperty("createGraphMailSend");
});

it("keeps Teams sending on its executor subpath", () => {
  expect(entry0).not.toHaveProperty("createGraphTeamsSend");
  expect(entry5).toHaveProperty("createGraphTeamsReader");
  expect(entry5).not.toHaveProperty("createGraphTeamsSend");
  expect(entry21).toHaveProperty("createGraphTeamsSend");
});

it("keeps Mastodon sending out of root and reader exports", () => {
  expect(entry0).not.toHaveProperty("createMastodonSend");
  expect(entry10).toHaveProperty("createMastodonReader");
  expect(entry10).not.toHaveProperty("createMastodonSend");
  expect(entry26).toHaveProperty("createMastodonSend");
});

it("keeps Discord sending out of the root and reader surfaces", () => {
  expect(entry0).not.toHaveProperty("createDiscordSend");
  expect(entry8).not.toHaveProperty("createDiscordSend");
  expect(entry8).toHaveProperty("createDiscordReader");
  expect(entry24).toHaveProperty("createDiscordSend");
});

it("keeps Matrix sends out of the reader and root surfaces", () => {
  expect(entry0).not.toHaveProperty("createMatrixSend");
  expect(entry6).not.toHaveProperty("createMatrixSend");
  expect(entry6).toHaveProperty("createMatrixReader");
});

it("exposes Matrix sends only on the executor subpath", () => {
  expect(entry22).toHaveProperty("createMatrixSend");
  expect(entry0).not.toHaveProperty("createMatrixSend");
  expect(entry6).not.toHaveProperty("createMatrixSend");
});

// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
it("keeps A2A and MCP sending on their executor subpaths", () => {
  for (const name of ["createA2aSend", "createMcpSend", "createCarriageSend"]) {
    expect(entry0).not.toHaveProperty(name);
    expect(entry14).not.toHaveProperty(name);
    expect(entry15).not.toHaveProperty(name);
  }
  expect(entry29).toHaveProperty("createA2aSend");
  expect(entry29).not.toHaveProperty("createMcpSend");
  expect(entry30).toHaveProperty("createMcpSend");
  expect(entry30).not.toHaveProperty("createA2aSend");
  expect(manifest.exports).not.toHaveProperty("./carriage-http");
});
