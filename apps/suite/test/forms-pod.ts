// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { readWac } from "@jeswr/pod-access";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

export const HOST = "https://pod.example/";
export const ALICE = `${HOST}alice/profile/card#me`;
export const BOB = "https://bob.example/profile/card#me";
export const ROOT = `${HOST}alice/`;

export interface Sent {
  who: string | undefined;
  method: string;
  url: string;
  init: RequestInit;
}
/**
 * The demo pod with Web Access Control enforced the way the Community Solid Server does: the
 * nearest access document decides, a new document needs Append on its folder and Write on itself
 * (or a POST, which needs only Append on the folder), and access documents need Control.
 */
export function createWacPod() {
  const pod = createDemoPod({ root: ROOT });
  const requests: Sent[] = [];
  const policy = async (url: string) => {
    for (let at = url; ; at = new URL(at.endsWith("/") ? ".." : ".", at).href) {
      const acl = await pod.fetch(`${at}.acl`);
      if (acl.ok) {
        const dataset = await parseRdf(await acl.text(), "text/turtle", { baseIRI: `${at}.acl` });
        const { grants } = readWac(dataset, at, `${at}.acl`);
        const scope = at === url ? "members" : "resource";
        return grants.filter((grant) => grant.appliesTo !== scope);
      }
      if (at === ROOT || !at.startsWith(ROOT)) return [];
    }
  };
  const modes = async (who: string | undefined, url: string) =>
    new Set(
      (await policy(url))
        .filter((grant) =>
          grant.who.some(([subject]) =>
            subject?.kind === "agent"
              ? subject.webId === who
              : subject?.kind === "public" || (subject?.kind === "authenticated" && !!who),
          ),
        )
        .flatMap((grant) => [...grant.modes]),
    );
  const as =
    (who?: string): typeof fetch =>
    async (input, init = {}) => {
      const url = String(input).split("#")[0] as string;
      const method = (init.method ?? "GET").toUpperCase();
      requests.push({ who, method, url, init });
      const target = url.replace(/\.acl$/, "");
      const held = await modes(who, target);
      const can = (mode: "read" | "append" | "write" | "control") =>
        held.has(mode) || (mode === "append" && held.has("write"));
      let allowed: boolean;
      if (url.includes("/.well-known/")) allowed = true;
      else if (url.endsWith(".acl")) allowed = can("control");
      else if (method === "GET" || method === "HEAD") allowed = can("read");
      else if (method === "POST") allowed = can("append");
      else if (method === "PUT" && !pod.has(url)) {
        const parent = await modes(who, new URL(url.endsWith("/") ? ".." : ".", url).href);
        allowed = can("write") && (parent.has("append") || parent.has("write"));
      } else allowed = can("write");
      if (!allowed) return new Response(null, { status: who ? 403 : 401 });
      const response = await pod.fetch(input, init);
      const headers = new Headers(response.headers);
      headers.delete("x-solid-demo-access-control");
      const all = await modes(undefined, target);
      headers.set("wac-allow", `user="${[...held].join(" ")}",public="${[...all].join(" ")}"`);
      // Community Solid Server does not send an ETag for a write.
      if (method === "PUT") headers.delete("etag");
      const status =
        method === "PUT" && url.endsWith("/") && response.status === 412 ? 409 : response.status;
      return new Response([204, 205, 304].includes(status) ? null : response.body, {
        status,
        headers,
      });
    };
  const acl = (body: string) =>
    `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>. ${body}`;
  const ready = (async () => {
    // The server's own root names nobody; the pod's root is public itself, but not its contents.
    await pod.fetch(`${ROOT}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: acl(
        `<#owner> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${ROOT}>; acl:default <${ROOT}>; acl:mode acl:Read, acl:Write, acl:Control.
         <#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${ROOT}>; acl:mode acl:Read.`,
      ),
    });
  })();
  const session = (webId = ALICE, storageUrl = ROOT) =>
    ({
      mode: "solid",
      webId,
      displayName: "Robin",
      storageUrl,
      fetch: as(webId),
      publicFetch: as(),
      subscribe: () => () => {},
    }) as PodSession;
  return { pod, as, requests, ready, session };
}
