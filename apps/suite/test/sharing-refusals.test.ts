// AUTHORED-BY Claude Opus 5.6
// On a pod with ACP, access is refused for reasons the person can act on. Each app reported them
// as "Can't reach your storage" or "Can't load sharing. Try again.", which no retry could fix.
import { wacViewRefusal } from "@jeswr/pod-access";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DriveSharingAdapter } from "../src/apps/drive/lib/sharing/share-adapter";
import { TasksSharingAdapter } from "../src/apps/tasks/lib/share/adapter";
import { refusalMessage, wacView } from "../src/lib/wac-view";
import type { SharingAdapter } from "../src/shell/share/types";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";

const POD = "https://pod.example/alice/";
const OWNER = `${POD}profile/card#me`;
const FOLDER = `${POD}tasks/shared/`;
const rulesFor = (
  url: string,
) => `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<> a acp:AccessControlResource; acp:resource <${url}>; acp:accessControl <#own>; acp:memberAccessControl <#own>.
<#own> acp:apply [ acp:allow acl:Read, acl:Write, acl:Control; acp:anyOf [ acp:agent <${OWNER}> ] ].`;
const PROJECT = "<#this> a <http://www.w3.org/2005/01/wf/flow#Tracker>.";
const REFUSED = {
  open: "Your storage lets anyone read everything in it, so sharing can't be managed here.",
  unavailable: "The access rules for this couldn't be read. Try again.",
  unsupported: "This has access rules that can't be shown or changed here.",
  inherited: "A folder above this one gives that access. Change that folder's sharing instead.",
};

/** A pod with ACP whose access documents are answered with `status`. */
function pod(status = 200, change = (acr: string) => acr) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const rules = url.endsWith(".acr");
    const headers = {
      "content-type": "text/turtle",
      etag: '"1"',
      ...(rules ? {} : { link: `<${url}.acr>; rel="acl"` }),
    };
    const body = rules ? change(rulesFor(url.slice(0, -".acr".length))) : PROJECT;
    const response = new Response(init?.method === "HEAD" ? null : body, {
      status: rules ? status : 200,
      headers,
    });
    return Object.defineProperty(response, "url", { value: url });
  });
}
const session = (fetch: typeof globalThis.fetch) => ({
  fetch,
  webId: OWNER,
  storageUrl: POD,
  mode: "solid",
});
const adapters: Record<string, (fetch: typeof globalThis.fetch) => SharingAdapter> = {
  Drive: (fetch) => new DriveSharingAdapter({ ...session(wacView(fetch, POD)) }),
  "Notes, Photos, Slides and Whiteboard": (fetch) => new VerifiedWacSharingAdapter(session(fetch)),
  Tasks: (fetch) =>
    new TasksSharingAdapter({
      ...session(fetch),
      trackerUrl: `${POD}tasks/shared.ttl`,
      folderUrl: FOLDER,
      ensurePrivate: async () => true,
      syncMembers: async () => {},
    }),
};
const anyone = (status: number) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status })),
  );
afterEach(() => vi.unstubAllGlobals());

describe.each(Object.entries(adapters))("%s", (name, adapter) => {
  const url = name === "Tasks" ? `${POD}tasks/shared.ttl` : FOLDER;
  const failure = (...answers: Parameters<typeof pod>) =>
    adapter(pod(...answers))
      .load(url, new AbortController().signal)
      .then(
        () => undefined,
        (error: unknown) => error,
      );
  it("keeps the reason a pod's access can't be shown", async () => {
    anyone(404);
    expect(refusalMessage(await failure())).toBe(REFUSED.open);
    anyone(401);
    expect(refusalMessage(await failure(500))).toBe(REFUSED.unavailable);
    const oneApp = (acr: string) => acr.replace("acp:agent", "acp:client <x>; acp:agent");
    expect(refusalMessage(await failure(200, oneApp))).toBe(REFUSED.unsupported);
  });
});

it("finds a refusal behind the errors apps wrap it in, and nothing in any other error", async () => {
  anyone(401);
  const view = wacView(pod(), POD);
  const denied = await view(`${FOLDER}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-match": '"1"' },
    body: "",
  }).catch((error: unknown) => error);
  expect(wacViewRefusal(denied)).toBe("stale");
  // The dialog has its own words for a change made somewhere else.
  expect(refusalMessage(denied)).toBeUndefined();
  expect(refusalMessage(new Error("other", { cause: new TypeError("Failed") }))).toBeUndefined();
  expect(refusalMessage("other")).toBeUndefined();
  const loop = new Error("loop");
  loop.cause = loop;
  expect(refusalMessage(loop)).toBeUndefined();
});
