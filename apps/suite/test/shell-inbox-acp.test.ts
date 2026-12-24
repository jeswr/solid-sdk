// AUTHORED-BY Claude Opus 5.6
// The same inbox on a server with ACP. That the new folder is private first is tested elsewhere.
import { afterEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { ensureInbox, hasInbox } from "../src/shell/share/inbox";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

const seal = vi.hoisted(() => vi.fn<(url: string) => Promise<void>>());
vi.mock("../src/lib/private-container", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  privateContainerCheck: () => seal,
}));
afterEach(() => vi.unstubAllGlobals());

it("opens the inbox for adding only, through the server's ACP rules", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  const made = createWacPod();
  await made.ready;
  await made.pod.fetch(`${ROOT}profile/card`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<${ALICE}> a <http://xmlns.com/foaf/0.1/Person>.`,
  });
  seal.mockImplementation(async (url) => {
    await made.pod.fetch(`${url}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${url}>; acl:default <${url}>;
  acl:mode acl:Read, acl:Write, acl:Control.`,
    });
  });
  const alice = made.session();
  const session = { ...alice, fetch: overAcp(alice.fetch) } as PodSession;
  expect(await ensureInbox(session)).toBe(true);
  expect(await hasInbox(session)).toBe(true);
  const inbox = `${ROOT}inbox/`;
  const bob = made.as(BOB);
  const post = { method: "POST", headers: { "content-type": "text/turtle" }, body: "" };
  const sent = await bob(inbox, post);
  expect(sent.status).toBe(201);
  expect((await bob(inbox)).status).toBe(403);
  expect((await bob(new URL(sent.headers.get("location") as string, inbox).href)).status).toBe(403);
  // Rules went through the server's own documents, not a WAC file beside them.
  expect(
    made.requests.some(({ url, method }) => method === "PUT" && url.endsWith("inbox/.acl")),
  ).toBe(true);
});
