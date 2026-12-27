// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { accessControl } from "../src/apps/drive/lib/client/access";
import { commitHttp } from "../src/apps/drive/lib/client/commit";
import { aclBody } from "./drive-wac-pod";

const POD = "https://pod.example/";
const error = (status: number, url: string) => new Error(`${status} ${url}`);
const verifyHeaders = () => undefined;
const guarded = (url: string) => ({ url: `${POD}${url}`, etag: '"1"', verifyHeaders });

function server(tags: Record<string, string> = {}) {
  const calls: string[] = [];
  let open = 0;
  const http: typeof fetch = async (input, init) => {
    const name = String(input).slice(POD.length);
    open += 1;
    calls.push(`${init?.method} ${name}`);
    await new Promise((resolve) => setTimeout(resolve, name === "slow" ? 20 : 1));
    open -= 1;
    calls.push(`end ${name}`);
    return new Response(null, { headers: { etag: tags[name] ?? '"1"' } });
  };
  const commit = () =>
    commitHttp({
      http,
      url: `${POD}target`,
      init: { method: "DELETE", headers: { "if-match": '"1"' } },
      verifyHeaders,
      error,
      policyGuards: [guarded("policy"), guarded("slow")],
      finalIdentities: [{ ...guarded("parent"), http, error }],
      resourceGuards: [guarded("after")],
      response: async () => "sent",
    });
  return { calls, commit, open: () => open };
}

it("asks for the target after everything else has answered, and what follows it after that", async () => {
  const { calls, commit } = server();
  await expect(commit()).resolves.toBe("sent");
  expect(calls.slice(0, 3)).toEqual(["HEAD policy", "HEAD slow", "HEAD parent"]);
  expect(calls.slice(6)).toEqual([
    "HEAD target",
    "end target",
    "HEAD after",
    "end after",
    "DELETE target",
    "end target",
  ]);
});

it("sends nothing after a failed check, and leaves no other check running", async () => {
  const { calls, commit, open } = server({ policy: '"2"' });
  await expect(commit()).rejects.toThrow(`412 ${POD}policy`);
  expect(open()).toBe(0);
  expect(calls.some((call) => call.endsWith("target"))).toBe(false);
});

it("bounds speculative item and policy reads on a deep path and drains them on refusal", async () => {
  const item = `${POD}${"folder/".repeat(48)}file`;
  const policy = await aclBody(POD);
  let open = 0;
  let peak = 0;
  let refuse = false;
  const access = accessControl(async (input) => {
    const url = String(input);
    peak = Math.max(peak, ++open);
    await Promise.resolve();
    --open;
    if (refuse && item === url) return new Response(null, { status: 403 });
    if (!url.endsWith(".acl"))
      return new Response(null, { headers: { etag: '"1"', link: `<${url}.acl>; rel="acl"` } });
    if (url === `${POD}.acl`)
      return new Response(policy, { headers: { etag: '"acl"', "content-type": "text/turtle" } });
    return new Response(null, { status: 404 });
  }, POD);
  const check = () => access.effective(item, false, false, access.looks.fresh());
  expect((await check()).status).toBe("known");
  expect((await check()).status).toBe("known");
  refuse = true;
  expect((await check()).status).toBe("unknown");
  expect(open).toBe(0);
  expect(peak).toBeLessThanOrEqual(8);
});

it("finds an access document that appeared where the last look found none", async () => {
  // What the last look found only says what to begin reading, never what the answer is.
  const own = new Set([".acl"]);
  const rules = (item: string) =>
    `[] a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#accessTo> <${item}>; <http://www.w3.org/ns/auth/acl#default> <${item}>; <http://www.w3.org/ns/auth/acl#agent> <${POD}me>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.`;
  const access = accessControl(async (input) => {
    const url = String(input);
    const name = url.slice(POD.length);
    if (!name.endsWith(".acl"))
      return new Response(null, { headers: { etag: '"i"', link: `<${url}.acl>; rel="acl"` } });
    return own.has(name)
      ? new Response(rules(url.slice(0, -4)), {
          headers: { etag: `"${name}"`, "content-type": "text/turtle" },
        })
      : new Response(null, { status: 404 });
  }, POD);
  const governing = async () => {
    const state = await access.effective(`${POD}folder/file`, false, false, access.looks.fresh());
    return state.status === "known" ? state.policy.url : state;
  };
  await expect(governing()).resolves.toBe(`${POD}.acl`);
  await expect(governing()).resolves.toBe(`${POD}.acl`);
  own.add("folder/.acl");
  await expect(governing()).resolves.toBe(`${POD}folder/.acl`);
  own.delete("folder/.acl");
  await expect(governing()).resolves.toBe(`${POD}.acl`);
});
