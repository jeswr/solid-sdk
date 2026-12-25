// AUTHORED-BY Claude Opus 5.6
/** A real MCP client for one pod, and the suite apps' own libraries for the same pod. */
import { randomBytes } from "node:crypto";
import { createBookmarkRepository } from "@jeswr/solid-bookmark/pod";
import { createPodClient } from "@jeswr/storage-client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect } from "vitest";
import { ContactsModel } from "../../suite/src/apps/contacts/lib/model/book.js";
import { createNotesStore } from "../../suite/src/apps/notes/lib/model/store.js";
import { TaskStore } from "../../suite/src/apps/tasks/lib/model/store.js";
import { appFromEnvironment } from "../src/config.js";
import { type cssAccount, MCP } from "./css.js";

export type Account = Awaited<ReturnType<typeof cssAccount>>;
export type Row = Record<string, unknown>;

export async function assistant(account: Account, writes = true) {
  const bearer = randomBytes(32).toString("base64url");
  const app = await appFromEnvironment({
    MCP_MODE: "single-user",
    MCP_PUBLIC_ORIGIN: MCP,
    MCP_ACCESS_TOKEN: bearer,
    MCP_ALLOW_LOOPBACK: "true",
    MCP_READ_ONLY: String(!writes),
    SOLID_MCP_ISSUER: account.credentials.issuer,
    SOLID_MCP_CLIENT_ID: account.credentials.id,
    SOLID_MCP_CLIENT_SECRET: account.credentials.secret,
    SOLID_MCP_POD_ROOT: account.podRoot,
    SOLID_MCP_WEBID: account.webId,
  });
  const client = new Client({ name: "everyday-e2e", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${MCP}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${bearer}` } },
      fetch: async (input, init) => app(new Request(input, init)),
    }),
  );
  // The SDK checks structuredContent against each tool's published output schema.
  await client.listTools();
  const send = async (name: string, args: Row) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? "";
    return { text, isError: result.isError === true, data: result.structuredContent };
  };
  return {
    client,
    // biome-ignore lint/suspicious/noExplicitAny: each test asserts the shape it expects.
    async call(name: string, args: Row = {}): Promise<any> {
      const result = await send(name, args);
      expect(result.isError, `${name}: ${result.text}`).toBe(false);
      expect(JSON.parse(result.text)).toEqual(result.data);
      return result.data;
    },
    async refuse(name: string, args: Row = {}): Promise<string> {
      const result = await send(name, args);
      expect(result.isError, `${name}: ${result.text}`).toBe(true);
      return result.text;
    },
  };
}
export const calendarAccount = (account: Account) => ({
  webId: account.webId,
  storageUrl: account.podRoot,
  fetch: account.fetcher,
  mode: "solid" as const,
});
export const tasksApp = (account: Account) =>
  new TaskStore({
    storage: account.podRoot,
    webId: account.webId,
    fetch: account.fetcher,
    // The fixture pod is owner-only; anonymous() below checks what was written.
    ensurePrivateTasksAccess: async () => true,
    ensurePrivateIndexAccess: async () => true,
  });
export const notesApp = (account: Account) =>
  createNotesStore({ fetch: account.fetcher, podRoot: account.podRoot, webId: account.webId });
export const bookmarksApp = async (account: Account) => {
  const { storage } = await createPodClient({ fetch: account.fetcher, storage: account.podRoot });
  return createBookmarkRepository({ storage, profile: account.webId, fetch: account.fetcher });
};
/**
 * The Calendar app refuses to make its first folder in a pod whose front page is public, as this
 * server's default pods are, so the folder is made here first. It inherits owner-only access.
 */
export async function calendarFolder(account: Account) {
  const response = await account.fetcher(`${account.podRoot}calendar/`, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-none-match": "*" },
  });
  expect(response.status).toBe(201);
}
export const contactsApp = (account: Account) =>
  new ContactsModel(account.fetcher, account.podRoot);
/** Nobody else may read what was just written. */
export const anonymous = async (account: Account, id: string) =>
  expect([401, 403]).toContain((await fetch(new URL(id, account.podRoot))).status);
