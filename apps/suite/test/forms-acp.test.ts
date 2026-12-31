// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Opening a form for answers where access rules are ACP: Forms writes them as WAC through the view.

import { afterEach, expect, it, vi } from "vitest";
import type { Audience } from "../src/apps/forms/lib/data/access";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { eraseForm, trashForm } from "../src/apps/forms/lib/data/remove";
import { writeAnswer } from "../src/apps/forms/lib/data/store";
import { answersFolder, formDocument } from "../src/apps/forms/lib/form-url";
import { score } from "../src/apps/forms/lib/quiz";
import { buildForm } from "../src/apps/forms/lib/templates";
import type { PodSession } from "../src/lib/session/pod-session";
import { ALICE, BOB, createWacPod, overAcp } from "./forms-pod";

// Whether the forms folder itself is private is proven, and tested, elsewhere.
vi.mock("../src/lib/private-container", () => ({
  ownerOnlyContainers: () => ({ require: async () => {} }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
/** Folder rules changed elsewhere are seen two seconds later (see `createWacView`). */
const later = () => {
  const now = Date.now() + 2_000;
  vi.spyOn(Date, "now").mockReturnValue(now);
};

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
  const server = { above, asked: false };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      server.asked = true;
      return new Response(null, { status: server.above });
    }),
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
  return { access, store, pod: pod.pod, shape: model.shape, visitor: pod.as(), server, alice };
}

it("checks the effective policy on private quiz marks through the access view", async () => {
  const { store, access, pod, visitor } = await setup();
  const made = await store.create({
    ...buildForm("https://x.example/quiz.ttl#form", { label: "Review" }, [
      ["multiline", "Why?", { manual: true, marks: 4 }],
    ]),
    quiz: { shown: false },
  });
  const { model } = made;
  const field = model.fields[0];
  if (!field) throw new Error("Expected a question.");
  await access.open(model.shape, anyone);
  const url = `${answersFolder(model.shape)}essay.ttl`;
  const { body } = await writeAnswer(model, `${url}#response`, { [field.key]: "A reason" });
  await pod.fetch(url, { method: "PUT", headers: TTL, body });
  const answer = (await store.answers(model)).answers[0];
  if (!answer) throw new Error("Expected a response.");
  const graded = await store.saveMarks(made, answer, new Map([[field.path, 2]]));
  expect(score(model, graded.values)).toMatchObject({ got: 2, of: 4 });
  expect((await visitor(made.url.replace("/forms/", "/forms/reviews/"))).ok).toBe(false);
});

it("keeps notes added to a closed answers folder after deletion", async () => {
  const library = await setup();
  const { access, store, shape, pod } = library;
  await access.open(shape, anyone);
  const form = await store.read(formDocument(shape));
  const { stored } = await trashForm(library, form);
  const folder = answersFolder(shape);
  const note = `${folder}notes.txt`;
  await pod.fetch(note, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "Notes",
  });
  const kept: string[] = [];
  await eraseForm(library, stored, (urls) => kept.push(...urls));
  expect(pod.has(form.url)).toBe(false);
  expect(await (await pod.fetch(note)).text()).toBe("Notes");
  expect(pod.has(folder)).toBe(true);
  expect(kept).toEqual(expect.arrayContaining([note, folder]));
});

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

it("says a form is still open when the pod's rules can no longer be written", async () => {
  const { access, shape, visitor, server } = await setup();
  server.above = 404;
  // Never opened: there is nothing to close.
  await expect(access.close(shape)).rejects.toMatchObject({ problem: "unsupported" });
  server.above = 401;
  await access.open(shape, anyone);
  server.above = 404;
  await expect(access.close(shape)).rejects.toMatchObject({ problem: "stuck-open" });
  await expect(access.read(shape)).rejects.toMatchObject({ problem: "unknown" });
  expect((await visitor(formDocument(shape))).status).toBe(200);
  server.above = 401;
  await access.close(shape);
  expect((await visitor(formDocument(shape))).status).toBe(401);
});

it("says so when the folder forms are kept in is what is shared", async () => {
  const { access, shape, alice } = await setup();
  await access.open(shape, anyone);
  const folder = new URL("./", shape).href;
  const shared = await alice.fetch(`${folder}.acl`, {
    method: "PUT",
    headers: TTL,
    body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
      <#o> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${folder}>; acl:default <${folder}>;
        acl:mode acl:Read, acl:Write, acl:Control.
      <#b> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <${folder}>; acl:default <${folder}>;
        acl:mode acl:Read.`,
  });
  expect(shared.ok).toBe(true);
  later();
  await expect(access.close(shape)).rejects.toMatchObject({ problem: "folder-shared" });
});

it("takes a form for open when its answers folder can't be looked for either", async () => {
  let gone = () => false;
  const { access, shape, server } = await setup({
    answer: (_url, response) => (gone() ? new Response(null, { status: 500 }) : response),
  });
  await access.open(shape, anyone);
  Object.assign(server, { above: 404, asked: false });
  later();
  // The server stops answering once it has shown that everyone can read the pod.
  gone = () => server.asked;
  await expect(access.read(shape)).rejects.toMatchObject({ problem: "unknown" });
});
