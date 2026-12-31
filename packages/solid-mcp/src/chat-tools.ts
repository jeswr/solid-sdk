// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol

import {
  CHAT_PROVIDERS,
  CHAT_ROLES,
  type ChatPodPort,
  ChatWriter,
  chatConversationId,
  normalizeChatAccount,
  renderTranscript,
} from "@jeswr/solid-chat-interop";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  requirePodScopedUrl,
  requirePodScopedWriteUrl,
  type SolidMcpConfig,
  scopedFetch,
  writesEnabled,
} from "./auth.js";
import { chatAclAccess } from "./chat-acl.js";
import { verifyPrivateAcl } from "./context-access.js";
import { WRITE_CONFLICT, WRITE_ETAG_REQUIRED } from "./generic-mutation.js";
import { offsetDateTime } from "./iso-datetime.js";
import { PodOutput, podOutputError } from "./output.js";
import { PRIVATE_WRITE_NOTICE } from "./personal-data.js";
import { containerCandidates } from "./pod.js";
import { withPodReadLimits } from "./pod-operation.js";
import { createFetchPodPort, type PodPort } from "./pod-port.js";

/** `<archive>/<provider>/<conversation>/m-<message>.ttl`, exactly, with the names ChatWriter emits. */
function isChatMessageUrl(archive: string, target: string): boolean {
  if (!target.startsWith(archive)) return false;
  const [provider, conversation, message, ...rest] = target.slice(archive.length).split("/");
  return (
    rest.length === 0 &&
    CHAT_PROVIDERS.includes(provider as (typeof CHAT_PROVIDERS)[number]) &&
    /^[a-zA-Z0-9_-]{1,200}$/.test(conversation ?? "") &&
    /^m-[a-zA-Z0-9_-]{1,200}\.ttl$/.test(message ?? "")
  );
}

/** Chat storage settings. A PodPort-only server (such as storage-client) has no raw fetch. */
export type ChatPodConfig = Omit<SolidMcpConfig, "fetch"> & { fetch?: typeof fetch };

/**
 * Adapt chat persistence with WAC provisioning or ACP verification through the guarded port.
 * Without `config.fetch`, `pod` is required; chat ACLs are always discovered through the
 * port's `head` (see chat-acl.ts), so a port without `head` refuses chat writes.
 */
export function createChatPodPort(config: ChatPodConfig, pod?: PodPort): ChatPodPort {
  const direct = config.fetch;
  const currentPod = pod ?? (direct ? createFetchPodPort({ ...config, fetch: direct }) : undefined);
  if (!currentPod) throw new TypeError("Chat storage requires a fetch or a PodPort");
  if (!currentPod.head) throw new TypeError("Chat ACL discovery requires PodPort.head");
  const aclAccess = chatAclAccess(currentPod, config.webId ?? "");
  const fetch: typeof globalThis.fetch = direct
    ? scopedFetch({ podRoot: config.podRoot, fetch: direct })
    : () => Promise.reject(new TypeError("Chat listing requires a fetch or a PodPort"));
  async function portOperation<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      // ChatWriter distinguishes absent/create-conflict resources from failures.
      // Keep that structural status when using the shared byte port.
      if (error instanceof Error && !("status" in error)) {
        const status = /\bHTTP (\d{3})\b/.exec(error.message)?.[1];
        if (status) Object.assign(error, { status: Number(status) });
      }
      throw error;
    }
  }
  function requireChatRdf(contentType: string): void {
    const mediaType = contentType.replace(/;.*/, "").trim().toLowerCase();
    if (
      !["text/turtle", "application/n-triples", "application/n-quads", "application/trig"].includes(
        mediaType,
      )
    )
      throw new Error("Unsupported chat RDF content type");
  }
  // Container parsing must not let a foreign JSON-LD context bypass pod scope.
  const rdfFetch: typeof globalThis.fetch = async (input, init) => {
    // Only reached without a PodPort, so the direct fetch exists.
    const response = await scopedFetch({ ...config, fetch: direct as typeof fetch })(input, init);
    if (!response.ok) return response;
    requireChatRdf(response.headers.get("content-type") ?? "text/turtle");
    return response;
  };
  return {
    root: config.podRoot,
    webId: config.webId ?? "",
    verifiesAclFreeWrites: true,
    async discoverAcl(url) {
      return portOperation(() => aclAccess.discover(url));
    },
    async read(url) {
      return portOperation(() =>
        withPodReadLimits(async () => {
          const output = new PodOutput(currentPod);
          const raw = await output.read(url, { accept: "text/turtle" });
          requireChatRdf(raw.contentType || "text/turtle");
          const read = await output.representation(url, raw);
          return { ...read, contentType: read.contentType || "text/turtle" };
        }),
      );
    },
    async list(container) {
      // ChatWriter reads metadata and every message before returning a result.
      // Preserve those read errors instead of silently filtering missing messages.
      if (pod) {
        return portOperation(() =>
          withPodReadLimits(async () => {
            const output = new PodOutput(pod);
            const read = await output.read(container, { accept: "text/turtle" });
            requireChatRdf(read.contentType || "text/turtle");
            const children = [];
            for (const child of await containerCandidates(pod, container)) {
              // Containers are conversation candidates; a denied conversation
              // cannot enter the writer or leave a title/cursor in its results.
              // Message files are read by ChatWriter, preserving read failures.
              const projected = child.isContainer ? await output.resource(child) : child;
              if (projected !== undefined) children.push(projected);
            }
            return children;
          }),
        );
      }
      // The fetch-only listing gets the same read limits as every other pod read.
      return portOperation(() =>
        withPodReadLimits(() => containerCandidates({ ...config, fetch: rdfFetch }, container)),
      );
    },
    async write(url, body, contentType, cond) {
      if (!writesEnabled(config)) throw new Error("write disabled: server is read-only");
      const target = requirePodScopedWriteUrl(config, url);
      return portOperation(async () => {
        const protectedWrite = await aclAccess.write(target, body, contentType, cond);
        if (protectedWrite) return protectedWrite;
        try {
          // ChatWriter owns these create-only conversation/ACL targets; it never accepts a
          // model-supplied resource URL, so the shared-context mutation guard is not needed.
          return await new PodOutput(currentPod, false, false).write(
            url,
            body,
            contentType,
            cond,
            aclAccess.guard(target, cond),
          );
        } catch (error) {
          // Discovery already established that the create-only target exists.
          // Preserve ChatWriter's 412 replay handling without a redundant mutation.
          if (
            cond.ifNoneMatch === "*" &&
            cond.ifMatch === undefined &&
            target.startsWith(new URL("private/chats/", currentPod.root).href) &&
            error instanceof Error &&
            error.message === WRITE_ETAG_REQUIRED
          ) {
            throw Object.assign(new Error(WRITE_CONFLICT), { status: 412 });
          }
          throw error;
        }
      });
    },
    // AUTHORED-BY Claude Opus 5.5
    async verifyOwnerOnly(url) {
      // Read-only: the redaction repair audits who can read what it rewrites (sst-3aca).
      const target = requirePodScopedUrl(config, url);
      return portOperation(() =>
        withPodReadLimits(() => verifyPrivateAcl(currentPod, target, config.webId ?? "")),
      );
    },
    async delete(url, cond) {
      if (!writesEnabled(config)) throw new Error("write disabled: server is read-only");
      // Only the owner-run redaction migration deletes, and always conditionally.
      if (typeof cond?.ifMatch !== "string" || cond.ifMatch === "")
        throw new Error("Chat deletes require If-Match");
      const target = requirePodScopedWriteUrl(config, url);
      // Defence in depth: this public port must not delete anything but a chat message
      // (never an ACL, metadata document, container or any other pod resource).
      if (!isChatMessageUrl(new URL("private/chats/", currentPod.root).href, target))
        throw new Error("Chat deletes are limited to chat message resources");
      return portOperation(() =>
        new PodOutput(currentPod, false, false).delete(target, { ifMatch: cond.ifMatch }),
      );
    },
  };
}

export function registerChatTools(server: McpServer, config: ChatPodConfig, port?: PodPort): void {
  const fetch = config.fetch;
  const pod = port ?? (fetch ? createFetchPodPort({ ...config, fetch }) : undefined);
  if (!pod) throw new TypeError("Chat tools require a fetch or a PodPort");
  const writer = () => new ChatWriter(createChatPodPort(config, pod));
  const result = async (value: unknown) => ({
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(value),
      },
    ],
  });
  const error = (value: unknown) => ({
    isError: true,
    content: [{ type: "text" as const, text: podOutputError(value).message }],
  });
  const provider = z.enum(CHAT_PROVIDERS);
  const id = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
  const account = z
    .string()
    .max(256)
    .refine((value) => {
      try {
        normalizeChatAccount(value);
        return true;
      } catch {
        return false;
      }
    }, "Invalid chat account label")
    .describe(
      "Optional owner-chosen account label (1-64 characters). With an account, conversationId is the SOURCE conversation id; the stored id is derived from both, so never pass an id returned by chat_list here.",
    )
    .optional();
  server.registerTool(
    "chat_save",
    {
      description:
        "Save a redacted AS2 conversation under private/chats with create-only messages. Checks access before and after saving. " +
        PRIVATE_WRITE_NOTICE +
        " Requires readOnly:false. Message IDs are immutable and the first title wins. When `account` is set, conversationId must be the source conversation id (the stored id is derived from account and source id). To append to a stored conversation, resend the same source id and account.",
      inputSchema: {
        provider,
        conversationId: id,
        title: z.string(),
        account,
        messages: z.array(
          z.object({
            id: id.optional(),
            role: z.enum(CHAT_ROLES),
            text: z.string(),
            createdAt: offsetDateTime(),
          }),
        ),
      },
      // On WAC, saving can narrow a dedicated conversation ACL.
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (conversation) => {
      try {
        if (!writesEnabled(config))
          throw new Error(
            "write disabled: server is read-only (set readOnly:false to enable writes)",
          );
        const saved = await writer().save({
          ...conversation,
          conversationId: await chatConversationId(
            conversation.conversationId,
            conversation.account,
          ),
          channel: "mcp",
        });
        return await result((await new PodOutput(pod).resource(saved)) ?? {});
      } catch (e) {
        return error(e);
      }
    },
  );
  server.registerTool(
    "chat_list",
    {
      description:
        "List saved conversations in URL order. since is exclusive (latest message time); cursor is the previous nextCursor.",
      inputSchema: {
        provider: provider.optional(),
        account,
        since: offsetDateTime().optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (options) => {
      try {
        const listed = await writer().list(options);
        const output = new PodOutput(pod);
        const conversations = [];
        for (const conversation of listed.conversations) {
          const permitted = await output.resource(conversation);
          if (permitted) conversations.push(permitted);
        }
        const cursor = listed.nextCursor
          ? await output.resource({ url: listed.nextCursor })
          : undefined;
        return await result({ conversations, ...(cursor ? { nextCursor: cursor.url } : {}) });
      } catch (e) {
        return error(e);
      }
    },
  );
  server.registerTool(
    "chat_get",
    {
      description:
        "Read a saved conversation with canonical message text, roles, IDs and timestamps.",
      inputSchema: { provider, conversationId: id },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ provider, conversationId }) => {
      try {
        const conversation = await writer().get(provider, conversationId);
        return await result((await new PodOutput(pod).resource(conversation)) ?? {});
      } catch (e) {
        return error(e);
      }
    },
  );
  // AUTHORED-BY Claude Opus 5.5
  server.registerTool(
    "chat_export",
    {
      description:
        "Export a saved conversation as a redacted Markdown transcript to continue it in another account.",
      inputSchema: { provider, conversationId: id },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ provider, conversationId }) => {
      try {
        const conversation = await writer().get(provider, conversationId);
        const permitted = await new PodOutput(pod).resource(conversation);
        return await result(
          permitted
            ? {
                url: permitted.url,
                ...(permitted.account === undefined ? {} : { account: permitted.account }),
                ...(permitted.channel === undefined ? {} : { channel: permitted.channel }),
                markdown: renderTranscript(permitted),
              }
            : {},
        );
      } catch (e) {
        return error(e);
      }
    },
  );
}
