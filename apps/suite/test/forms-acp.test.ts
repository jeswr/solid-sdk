// AUTHORED-BY Claude Opus 5.6
// Opening a form for answers where access rules are ACP: Forms writes them as WAC through the view.

import { afterEach, expect, it, vi } from "vitest";
import type { Audience } from "../src/apps/forms/lib/data/access";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { answersFolder, formDocument } from "../src/apps/forms/lib/form-url";
import { buildForm } from "../src/apps/forms/lib/templates";
import type { PodSession } from "../src/lib/session/pod-session";
import { BOB, createWacPod, overAcp } from "./forms-pod";

// Whether the forms folder itself is private is proven, and tested, elsewhere.
vi.mock("../src/lib/private-container", () => ({
  ownerOnlyContainers: () => ({ require: async () => {} }),
}));
afterEach(() => vi.unstubAllGlobals());

const anyone: Audience = { kind: "anyone" };
const TTL = { "content-type": "text/turtle" };
const ACP = "http://www.w3.org/ns/solid/acp#";

/** Alice's pod with ACP. `answer` changes what it says; `above` is what a missing name gives. */
async function setup({
  above = 401,
  answer = (_url: string, response: Response) => response,
}: {
  above?: number;
  answer?: (url: string, response: Response) => Response;
} = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: above })),
  );
  const pod = createWacPod();
  await pod.ready;
  const alice = pod.session();
  const over = overAcp(alice.fetch);
  const { store, access } = await openForms({
    ...alice,
    fetch: (async (input, init) => answer(String(input), await over(input, init))) as typeof fetch,
  } as PodSession);
  const { model } = await store.create(
    buildForm("https://x.example/new.ttl#form", { label: "Tea" }, [["text", "Name", {}]]),
  );
  return { access, shape: model.shape, visitor: pod.as() };
}

it("opens a form for answers that only its owner can read, and closes it", async () => {
  const { access, shape, visitor } = await setup();
  const send = () =>
    visitor(answersFolder(shape), { method: "POST", body: "", headers: TTL }).then(
      ({ status }) => status,
    );
  expect(await access.open(shape, anyone)).toEqual({ status: "open", audience: anyone });
  expect((await visitor(formDocument(shape))).status).toBe(200);
  expect((await visitor(answersFolder(shape))).status).toBe(401);
  expect(await send()).toBe(201);
  await access.close(shape);
  expect((await access.read(shape)).status).toBe("closed");
  expect((await visitor(formDocument(shape))).status).toBe(401);
  expect(await send()).toBe(401);
});

it("refuses a pod whose rules it can't show exactly", async () => {
  const { access, shape } = await setup({
    answer: (url, response) =>
      url.endsWith(".acr") && response.ok
        ? new Response(
            `<> a <${ACP}AccessControlResource>; <${ACP}resource> <${url.slice(0, -4)}>; <${ACP}accessControl> <#c>.
             <#c> a <${ACP}AccessControl>; <${ACP}apply> <#p>.
             <#p> a <${ACP}Policy>; <${ACP}deny> <http://www.w3.org/ns/auth/acl#Read>; <${ACP}anyOf> <#m>.
             <#m> a <${ACP}Matcher>; <${ACP}agent> <${BOB}>.`,
            { headers: { ...TTL, etag: '"1"' } },
          )
        : response,
  });
  await expect(access.open(shape, anyone)).rejects.toMatchObject({ problem: "unsupported" });
});

it("refuses a pod that everyone can read from a folder above it", async () => {
  const { access, shape } = await setup({ above: 404 });
  await expect(access.open(shape, anyone)).rejects.toMatchObject({ problem: "unsupported" });
});
