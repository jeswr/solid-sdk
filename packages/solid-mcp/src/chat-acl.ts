// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import {
  confirmWacProtection,
  discoverPrivateAccess,
  removePrivateCopy,
  validateDedicatedWacAcl,
  writeWithWac,
} from "@jeswr/pkg-memory";
import { ownerOnlyChatAcl } from "@jeswr/solid-chat-interop";
import { isAmbiguousResourceTarget, parseWacAllow } from "@jeswr/storage-capabilities";
import type { Store } from "n3";
import { requirePodScopedWriteUrl } from "./auth.js";
import { parseBoundedRdf } from "./bounded-rdf.js";
import { advertisesAcp } from "./context-access.js";
import { requireDataMutationPath, strongWriteEtag } from "./generic-mutation.js";
import { CHAT_ACP_UNVERIFIED, PodOutput } from "./output.js";
import { beginPrivateWrite, withPodReadLimits } from "./pod-operation.js";
import type { PodConditions, PodHeadResult, PodPort } from "./pod-port.js";

const unavailable = () => new Error("Chat protection unavailable");
const privateWacAllow = (header: string) => parseWacAllow(header)?.public.length === 0;
type Binding = { model: "wac"; acl: string } | { model: "acp" };

/** @internal A per-ChatWriter capability for its fixed owner-only writes. */
export function chatAclAccess(pod: PodPort, owner = pod.webId) {
  const base = new URL("private/chats/", pod.root).href;
  const bindings = new Map<string, string>();
  const protectedTargets = new Map<string, Binding>();
  const output = new PodOutput(pod);

  function scoped(url: string): string {
    const target = requirePodScopedWriteUrl({ podRoot: pod.root }, url);
    if (target !== url || !target.startsWith(base) || isAmbiguousResourceTarget(url))
      throw unavailable();
    return target;
  }

  async function association(target: string, observed?: PodHeadResult) {
    let metadata: PodHeadResult;
    let acp: boolean;
    try {
      metadata = observed ?? (await output.head(target));
      acp = advertisesAcp(metadata);
    } catch (error) {
      if (error === "offline") throw error;
      // Give the client a safe next step. Keep structural HTTP statuses
      // for port callers, without copying server diagnostics or URLs.
      if (error instanceof Error && "status" in error && typeof error.status === "number")
        throw Object.assign(unavailable(), { status: error.status });
      throw unavailable();
    }
    if (!acp && metadata.acl && !metadata.auxiliaryResources?.includes(metadata.acl))
      throw unavailable();
    return withPodReadLimits(() =>
      discoverPrivateAccess(
        { root: pod.root, webId: pod.webId, head: (at) => output.head(at) },
        target,
        {
          privateWacAllow,
          acpAudience: async (at, webId) =>
            webId === owner && pod.webId === owner
              ? ((await pod.audience?.(at, owner)) ?? "unverifiable")
              : "unverifiable",
        },
        { metadata },
      ),
    ).catch(() => {
      throw acp ? new Error(CHAT_ACP_UNVERIFIED) : unavailable();
    });
  }

  async function confirmWac(
    target: string,
    acl: string,
    observed?: PodHeadResult,
    read?: { wacAllow?: string },
  ) {
    if (!owner || pod.webId !== owner) throw unavailable();
    await confirmWacProtection(
      {
        root: pod.root,
        async head(url) {
          const metadata = observed ?? (await output.head(url));
          if (!metadata.auxiliaryResources?.includes(acl)) throw unavailable();
          return metadata;
        },
        read: (url) => output.read(url, { accept: "text/turtle", redirect: "error" }),
      },
      target,
      acl,
      ownerOnlyChatAcl(acl, target, owner),
      { privateWacAllow },
      read,
    ).catch(() => {
      throw unavailable();
    });
  }

  async function discover(url: string): Promise<string | undefined> {
    const target = scoped(url);
    requireDataMutationPath(target);
    const access = await association(target);
    const previous = protectedTargets.get(target);
    if (previous && previous.model !== access.model) throw unavailable();
    if (access.model === "acp") {
      protectedTargets.set(target, { model: "acp" });
      return undefined;
    }
    if (!owner || pod.webId !== owner) throw unavailable();
    const acl = scoped(access.acl);
    // A create conflict bypasses the send guard. Check the rules again on
    // replay, even if the server still advertises exactly the same link.
    if (previous?.model === "wac") {
      if (previous.acl !== acl) throw unavailable();
      await confirmWac(target, acl);
    }
    if (acl === target || /\.(acr|meta)\/*$/iu.test(acl)) throw unavailable();
    if (bindings.has(acl) && bindings.get(acl) !== target) throw unavailable();
    bindings.set(acl, target);
    return acl;
  }

  async function write(
    acl: string,
    body: Uint8Array,
    contentType: string,
    cond: PodConditions,
  ): Promise<{ etag?: string } | undefined> {
    const target = bindings.get(acl);
    if (!target) return undefined;
    scoped(acl);
    if (
      contentType !== "text/turtle" ||
      cond.ifMatch !== undefined ||
      cond.ifNoneMatch !== undefined
    )
      throw unavailable();
    const expected = ownerOnlyChatAcl(acl, target, pod.webId);
    const supplied = await parseBoundedRdf(new TextDecoder().decode(body), contentType, acl);
    const same = (dataset: Store) =>
      dataset.size === expected.size && [...expected].every((quad) => dataset.has(quad));
    if (!same(supplied)) throw unavailable();
    // Recheck the association through the current guarded port immediately before mutation.
    if ((await discover(target)) !== acl) throw unavailable();
    let condition: PodConditions = { ifNoneMatch: "*" };
    try {
      const existing = await output.read(acl, { accept: "text/turtle", redirect: "error" });
      if (existing.url && existing.url !== acl) throw unavailable();
      if (existing.contentType.split(";")[0]?.trim().toLowerCase() !== "text/turtle")
        throw unavailable();
      const dataset = await parseBoundedRdf(
        new TextDecoder().decode(existing.body),
        "text/turtle",
        acl,
      );
      validateDedicatedWacAcl(dataset, target);
      // Identical owner-only ACLs need no replacement, including on idempotent replay.
      if (same(dataset)) {
        protectedTargets.set(target, { model: "wac", acl });
        return { etag: existing.etag };
      }
      if (!existing.etag || !strongWriteEtag(existing.etag)) throw unavailable();
      condition = { ifMatch: existing.etag };
    } catch (error) {
      if (
        !(error instanceof Error) ||
        (!("status" in error && error.status === 404) && !/\bHTTP 404\b/u.test(error.message))
      )
        throw error;
    }
    // This is the sole bypass: URL, association, body and precondition are fixed above.
    // Generic pod_write/solid_write never receive this capability.
    const result = await pod.write(acl, body, contentType, condition);
    protectedTargets.set(target, { model: "wac", acl });
    return result;
  }

  /** Run after generic mutation checks, at the point of the actual content PUT. */
  function guard(target: string, cond: PodConditions) {
    if (!target.startsWith(base)) return undefined;
    return (send: () => Promise<{ etag?: string }>, observed?: PodHeadResult) =>
      withPodReadLimits(async () => {
        const protection = protectedTargets.get(target);
        let confirm: (read?: { wacAllow?: string }) => Promise<void>;
        if (protection?.model === "wac") {
          await confirmWac(target, protection.acl, observed);
          confirm = (read) => confirmWac(target, protection.acl, undefined, read);
        } else {
          const access = await association(target, observed);
          if (access.model === "wac") {
            if (protection) throw unavailable();
            // The owner's redaction repair also rewrites existing WAC
            // resources under If-Match, including ones it reports as shared.
            if (cond.ifMatch !== undefined) return send();
            const acl = scoped(access.acl);
            await confirmWac(target, acl, observed);
            confirm = (read) => confirmWac(target, acl, undefined, read);
          } else confirm = access.confirm;
        }
        let acknowledged = false;
        return writeWithWac(
          async () => {
            const receipt = await send();
            acknowledged = true;
            return receipt;
          },
          async () => {
            // The file GET may contradict both HEAD and the rules. A
            // container listing can be arbitrarily large and has no chat text.
            const read =
              acknowledged && !target.endsWith("/")
                ? await output.read(target, { accept: "text/turtle", redirect: "error" })
                : undefined;
            await confirm(read);
          },
          cond.ifNoneMatch === "*" && !target.endsWith("/")
            ? (ifMatch) => removePrivateCopy(new PodOutput(pod, false, false), target, ifMatch)
            : undefined,
          beginPrivateWrite,
        );
      });
  }
  return { discover, write, guard };
}
