// AUTHORED-BY Claude Opus 5.5
// sst-677e (sst-y39x F10): the archive repair end to end through the built `solid-capture`
// binary, against a loopback pod and token endpoint, with DPoP and the default guarded transport.
import { ChatWriter } from "@jeswr/solid-chat-interop";
import { createChatPodPort } from "@jeswr/solid-mcp";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { execFile } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { mkdtemp, rm } from "fs/promises";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { createServer, type Server } from "http";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import type { AddressInfo } from "net";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCaptureTestTransport } from "./testing.js";

const TOKEN = "ghp_fixtureCliRepairToken123";
const PLACEHOLDER = "XXPLACEHOLDERXX";
const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

let server: Server;
let home: string;
let origin: string;
let transport: ReturnType<typeof createCaptureTestTransport>;

/** The fixture transport, plus LDP containment listings and the token endpoint on loopback. */
async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/token")
    return transport.fetch("https://issuer.example/token", { method: "POST" });
  const response = await transport.fetch(request);
  if (request.method !== "GET" || !url.pathname.endsWith("/") || !response.ok) return response;
  const children = [...transport.resources.keys()].filter((child) => {
    const rest = child.startsWith(url.href) ? child.slice(url.href.length) : "";
    return rest !== "" && !rest.endsWith(".acl") && !rest.replace(/\/$/, "").includes("/");
  });
  // Test fixture: containment triples for the listing, as an LDP server adds them.
  const listing = children
    .map((child) => `<${url.href}> <http://www.w3.org/ns/ldp#contains> <${child}>.`)
    .join("\n");
  return new Response(`${await response.text()}\n${listing}\n`, {
    headers: response.headers,
  });
}

beforeEach(async () => {
  transport = createCaptureTestTransport();
  home = await mkdtemp(join(tmpdir(), "capture-cli-repair-"));
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const request = new Request(`${origin}${req.url}`, {
      method: req.method,
      headers: Object.entries(req.headers).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, Array.isArray(value) ? value.join(", ") : value]],
      ) as [string, string][],
      ...(body.length > 0 ? { body } : {}),
    });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(home, { recursive: true, force: true });
});

function cli(args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      {
        env: {
          PATH: process.env.PATH ?? "",
          HOME: home,
          SOLID_MCP_POD_ROOT: `${origin}/alice/`,
          SOLID_MCP_WEBID: `${origin}/alice/profile/card#me`,
          SOLID_MCP_READONLY: "false",
          SOLID_MCP_CLIENT_ID: "fixture-id",
          SOLID_MCP_CLIENT_SECRET: "fixture-secret",
          SOLID_MCP_TOKEN_URL: `${origin}/token`,
        },
      },
      (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr }),
    );
  });
}

type PortFetch = NonNullable<Parameters<typeof createChatPodPort>[0]["fetch"]>;

/** A chat saved before redaction: a message holding a token, stored as an older writer did. */
async function seedLegacyChat(): Promise<string> {
  const podRoot = `${origin}/alice/`;
  const send = (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init));
  const writer = new ChatWriter(
    createChatPodPort({
      podRoot,
      webId: `${podRoot}profile/card#me`,
      readOnly: false,
      fetch: send as PortFetch,
    }),
  );
  const saved = await writer.save({
    provider: "claude",
    conversationId: "thread-1",
    title: "Plain title",
    channel: "mcp",
    messages: [
      { id: "msg-1", role: "user", text: PLACEHOLDER, createdAt: "2026-10-24T12:00:00.000Z" },
    ],
  });
  const message = `${saved.url}m-msg-1.ttl`;
  const body = transport.resources.get(message);
  expect(body).toContain(PLACEHOLDER);
  // Swap the raw text back into the unique literal, as the pre-redaction writer stored it.
  transport.resources.set(message, body?.replace(PLACEHOLDER, `Use ${TOKEN} now`) ?? "");
  return message;
}

// Each step starts the real binary, which takes seconds on a busy runner.
describe("solid-capture redact-archive through the CLI (sst-677e)", { timeout: 30_000 }, () => {
  it("counts on a dry run, repairs on a real run and is clean on the next", async () => {
    const message = await seedLegacyChat();
    const before = transport.resources.get(message);

    const dry = await cli(["redact-archive", "--dry-run", "--verbose"]);
    expect(dry).toMatchObject({
      code: 0,
      stderr: `${JSON.stringify({ progress: { conversation: 1, of: 1 } })}\n`,
    });
    expect(JSON.parse(dry.stdout)).toMatchObject({
      dryRun: true,
      conversations: 1,
      messagesRewritten: 1,
      failed: 0,
      conflicts: 0,
    });
    expect(transport.resources.get(message)).toBe(before);

    const real = await cli(["redact-archive"]);
    expect(real).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(real.stdout)).toMatchObject({
      dryRun: false,
      conversations: 1,
      messagesRewritten: 1,
      failed: 0,
    });
    expect(real.stdout).not.toContain(TOKEN);
    const after = transport.resources.get(message) ?? "";
    expect(after).not.toContain(TOKEN);
    expect(after).toContain("[REDACTED TOKEN]");
    // Every pod request was authenticated with DPoP; every rewrite was conditional.
    const pod = transport.requests.filter((r) => r.url.startsWith(`${origin}/alice/`));
    const cliRequests = pod.filter((r) => r.headers.has("dpop"));
    expect(cliRequests.length).toBeGreaterThan(0);
    expect(
      cliRequests.filter((r) => r.method === "PUT" && r.url === message).map((r) => r.headers),
    ).toEqual([expect.any(Headers)]);
    expect(
      cliRequests.find((r) => r.method === "PUT" && r.url === message)?.headers.get("if-match"),
    ).toMatch(/^"capture-\d+"$/);

    const again = await cli(["redact-archive"]);
    expect(again.code).toBe(0);
    expect(JSON.parse(again.stdout)).toMatchObject({ messagesRewritten: 0, failed: 0 });
  });

  it("exits 1 with the fixed warning and, with --verbose, names the resource it could not read", async () => {
    const message = await seedLegacyChat();
    // A stored message that is not RDF: the MCP port's bounded parser refuses the read.
    transport.resources.set(message, "@prefix broken");
    const result = await cli(["redact-archive", "--verbose"]);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ failed: 1 });
    const lines = result.stderr.trim().split("\n");
    expect(lines.slice(0, -1).map((line) => JSON.parse(line))).toEqual([
      { progress: { conversation: 1, of: 1 } },
      { issue: "unreadable", url: message },
    ]);
    expect(lines.at(-1)).toMatch(/NOT fully redacted/);
    expect(result.stderr).not.toContain("Check the owner MCP configuration");
  });
});
