// AUTHORED-BY Claude Opus 5.6
// ACP adds the rules of every folder above to a folder's own. Reads of them are shared for a
// moment, so a folder shared from another device while a file is saved could go unnoticed.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

const WORK = `${ROOT}work/`;
const PRIVATE = `${WORK}private/`;
const FILE = `${PRIVATE}salary.txt`;
const rules = (folder: string, ...readers: string[]) => `
  @prefix acl: <http://www.w3.org/ns/auth/acl#>.
  <#o> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${folder}>; acl:default <${folder}>;
    acl:mode acl:Read, acl:Write, acl:Control.
  ${readers.map((who) => `<#r> a acl:Authorization; acl:agent <${who}>; acl:accessTo <${folder}>; acl:default <${folder}>; acl:mode acl:Read.`).join("\n")}`;

beforeEach(() => vi.stubGlobal("fetch", async () => new Response(null, { status: 401 })));
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const { pod, session, ready } = createWacPod();
  await ready;
  const put = (url: string, body: string, type = "text/turtle") =>
    pod.fetch(url, { method: "PUT", headers: { "content-type": type }, body });
  await put(FILE, "last year", "text/plain");
  await put(`${WORK}.acl`, rules(WORK));
  await put(`${PRIVATE}.acl`, rules(PRIVATE));
  const acp = overAcp(session().fetch);
  /** Runs while the pod is taking in the new contents. */
  let meanwhile = async () => {};
  const client = createSolidDriveClient({
    storageUrl: ROOT,
    webId: ALICE,
    fetch: async (input, init) => {
      if (String(input) === FILE && init?.method === "PUT") {
        const run = meanwhile;
        meanwhile = async () => {};
        await run();
      }
      return acp(input, init);
    },
  });
  const save = async (text: string) =>
    client.write(
      FILE,
      text,
      { contentType: "text/plain", ifMatch: (await client.stat(FILE)).etag as string },
      { kind: "protect-ancestors" },
    );
  const share = () => put(`${WORK}.acl`, rules(WORK, BOB)).then(() => {});
  return { save, share, during: (run: () => Promise<void>) => (meanwhile = run) };
}

it("saves a file in a folder with its own rules", async () => {
  const { save } = await setup();
  await expect(save("this year")).resolves.toBeDefined();
});

it("does not report a file saved when a folder above was shared while it was sent", async () => {
  const { save, share, during } = await setup();
  during(share);
  await expect(save("this year")).rejects.toThrow("partial-failure");
});
