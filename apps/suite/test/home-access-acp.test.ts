// AUTHORED-BY Claude Opus 5.6
// On a pod that uses ACP, most folders have no rules of their own and take those from above. Home
// could not read that, and said "Couldn't check who has access" to everyone with such a pod.
import { afterEach, expect, it, vi } from "vitest";
import { useHomeAccess } from "../src/apps/home/state/use-home-access";
import type { PodSession } from "../src/lib/session/pod-session";
import { h, mount } from "./drive-ui-dom";

const POD = "https://pod.example/alice/";
const OWNER = `${POD}profile/card#me`;
const FOLDER = `${POD}drive/`;
const FILE = `${FOLDER}rota.txt`;
const P = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix ldp: <http://www.w3.org/ns/ldp#>.`;
const rule = (who: string, modes: string) =>
  `[ acp:apply [ acp:allow ${modes}; acp:anyOf [ acp:agent ${who} ] ] ]`;
const all = rule(`<${OWNER}>`, "acl:Read, acl:Write, acl:Control");
const bob = rule("<https://bob.example/#me>", "acl:Read");
const acr = (url: string, own: string[], members: string[] = []) =>
  `${P} <${url}.acr> a acp:AccessControlResource; acp:resource <${url}>; acp:accessControl ${own.join(", ")}${members.length ? `; acp:memberAccessControl ${members.join(", ")}` : ""}.`;

afterEach(() => vi.restoreAllMocks());

it.each([
  ["nobody else", [all], 0],
  ["one other person", [all, bob], 1],
])("counts %s on a pod whose folders take their rules from above", async (_name, rules, people) => {
  const documents = new Map([
    [POD, `${P} <${POD}> a ldp:Container; ldp:contains <${FOLDER}>.`],
    [FOLDER, `${P} <${FOLDER}> a ldp:Container; ldp:contains <${FILE}>.`],
    [FILE, "Bob waters on Monday."],
    [`${POD}.acr`, acr(POD, [all], [all])],
    [`${FILE}.acr`, acr(FILE, rules)],
  ]);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const rdf = url.endsWith(".acr") || url.endsWith("/");
    const headers = new Headers({ "content-type": rdf ? "text/turtle" : "text/plain" });
    if (!url.endsWith(".acr")) headers.set("link", `<${url}.acr>; rel="acl"`);
    const body = documents.get(url);
    const response =
      body === undefined
        ? new Response(null, { status: 404, headers })
        : new Response(init?.method === "HEAD" ? null : body, { headers });
    return Object.defineProperty(response, "url", { value: url });
  };
  // As the public: refused.
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 401 }));
  const session = { mode: "solid", webId: OWNER, storageUrl: POD, fetch } as unknown as PodSession;
  let access: ReturnType<typeof useHomeAccess>;
  function Probe() {
    access = useHomeAccess(session, 0);
    return null;
  }
  const view = await mount(h(Probe));
  await expect.poll(() => access).toEqual({ apps: 0, people, publicItems: 0 });
  await view.unmount();
});
