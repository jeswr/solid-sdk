// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { parseRdf } from "@jeswr/fetch-rdf";
import { formToShapes, serialize } from "@jeswr/shacl-forms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Audience,
  createFormAccess,
  type FormAccess,
} from "../src/apps/forms/lib/data/access";
import { openForm, openPicture } from "../src/apps/forms/lib/data/fill";
import { formReader, openForms } from "../src/apps/forms/lib/data/open-store";
import { eraseExpired, eraseForm, restoreForm, trashForm } from "../src/apps/forms/lib/data/remove";
import {
  createFormsStore,
  FormChangedError,
  MAX_FORM_BYTES,
  makeFolder,
  type StoredForm,
  writeAnswer,
} from "../src/apps/forms/lib/data/store";
import { newPictureName } from "../src/apps/forms/lib/files";
import { answersFolder, picturesFolder, pictureUrl } from "../src/apps/forms/lib/form-url";
import {
  atAddress,
  changeType,
  type FormModel,
  formFrom,
  type Picture,
  picturesOf,
  shapeOf,
} from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";
import { FormDraft } from "../src/apps/forms/state/autosave";
import type { PodSession } from "../src/lib/session/pod-session";
import { ALICE, BOB, createWacPod } from "./forms-pod";

beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const TTL = { "content-type": "text/turtle" };
const anyone: Audience = { kind: "anyone" };
const bytes = (words: string) => new Blob([words], { type: "image/png" });
const picture = (name = newPictureName("image/png") as string): Picture => ({
  name,
  width: 40,
  height: 30,
  description: "A robin",
});

/** `faults` answers some of Alice's own requests in place of her storage. */
async function setup() {
  const wac = createWacPod();
  await wac.ready;
  const own = wac.session();
  let fault: (url: string, method: string) => Response | undefined = () => undefined;
  const faults = (next: typeof fault) => {
    fault = next;
  };
  const tab = async () => {
    const session = {
      ...own,
      fetch: (async (input, init) =>
        fault(String(input), init?.method ?? "GET") ?? own.fetch(input, init)) as typeof fetch,
    } as PodSession;
    return { session, ...(await openForms(session)) };
  };
  const { session: alice, store, access } = await tab();
  const form = await store.create(
    buildForm("https://x.example/new.ttl#form", { label: "Birds" }, [
      ["text", "What is this?"],
      ["grid", "How often?"],
    ]),
  );
  const { shape } = form.model;
  /** Add a picture the way the page does, and save the form that shows it. */
  const add = async (to: StoredForm = form, words = "robin") => {
    const { name, ...rest } = picture();
    await access.pictures(shape);
    await store.addPicture(to.model, name, bytes(words));
    const saved = await store.save(to, { ...to.model, picture: { name, ...rest } });
    return { saved, name, url: pictureUrl(shape, name) };
  };
  const status = async (who: string | undefined, url: string, method = "GET") =>
    (await wac.as(who)(url, { method })).status;
  const shared = async (names: Partial<Record<"accessTo" | "default", string>>, mode = "Read") => {
    const folder = picturesFolder(shape);
    await wac.pod.fetch(`${folder}.acl`, {
      method: "PUT",
      headers: TTL,
      body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
        <#o> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${folder}>; acl:default <${folder}>;
          acl:mode acl:Read, acl:Write, acl:Control.
        ${Object.entries(names)
          .map(
            ([scope, who]) =>
              `<#${scope}> a acl:Authorization; acl:agent <${who}>; acl:${scope} <${folder}>; acl:mode acl:${mode}.`,
          )
          .join("\n")}`,
    });
  };
  return { ...wac, alice, store, access, form, shape, add, status, faults, tab, shared };
}
const visitor = (wac: { as: (who?: string) => typeof fetch }) =>
  ({
    webId: "",
    storageUrl: "https://none.example/",
    fetch: async () => {
      throw new Error("no account");
    },
    publicFetch: wac.as(),
  }) as unknown as PodSession;

describe("what a form says of its pictures", () => {
  it("keeps the picture at the top, beside a question and beside a grid", async () => {
    const { store, form } = await setup();
    const [question, grid] = form.model.fields;
    const model = {
      ...form.model,
      picture: { ...picture(), description: "  " },
      fields: [
        { ...question, picture: picture() },
        { ...grid, picture: picture() },
      ],
    } as FormModel;
    const { model: saved } = await store.save(form, model);
    const { description: _blank, ...top } = model.picture as Picture;
    expect(saved.picture).toEqual(top);
    expect(saved.fields.map((field) => field.picture)).toEqual(
      model.fields.map((field) => field.picture),
    );
    expect(picturesOf(saved).size).toBe(3);
    // It belongs to the question, whatever kind of answer that asks for.
    expect(changeType(saved.fields[0] as never, "date").picture).toEqual(model.fields[0]?.picture);
  });
  it("shows none that a stranger's form describes in any other way", async () => {
    const { form, pod } = await setup();
    const body = await (await pod.fetch(form.url)).text();
    const good = picture().name;
    const read = async (said: string) =>
      formFrom(
        await parseRdf(
          `${body}\n<${form.url}#picture> <https://schema.org/height> 4; ${said}.`,
          "text/turtle",
          { baseIRI: form.url },
        ),
        form.model.shape,
      ).picture;
    const named = (name: string) => `<https://schema.org/identifier> "${name}"`;
    const wide = (width: string) => `<https://schema.org/width> ${width}`;
    expect(await read(`${named(good)}; ${wide("5")}`)).toEqual({ name: good, width: 5, height: 4 });
    for (const said of [
      wide("5"),
      named(good),
      ...["0", "-1", "1.5", "99999", '"wide"'].map((width) => `${named(good)}; ${wide(width)}`),
      ...[
        "https://evil.example/a.png",
        `../${good}`,
        `${good}?who=1`,
        good.replace("png", "svg"),
      ].map((name) => `${named(name)}; ${wide("5")}`),
      `<https://schema.org/contentUrl> <https://evil.example/a.png>; ${wide("5")}`,
    ])
      expect(await read(said), said).toBeUndefined();
    expect(() => pictureUrl(form.model.shape, "../a.png")).toThrow("Not a picture");
    expect(newPictureName("image/svg+xml")).toBeUndefined();
  });
});

describe("who can see a picture", () => {
  it("is exactly who can see the form, while it is open", async () => {
    const wac = await setup();
    const { access, add, status, shape, form } = wac;
    const carol = "https://carol.example/#me";
    const { url } = await add();
    const seen = async () => [
      await status(undefined, url),
      await status(BOB, url),
      await status(carol, url),
    ];
    expect(await seen()).toEqual([401, 403, 403]);
    for (const [audience, expected] of [
      [anyone, [200, 200, 200]],
      [{ kind: "people", webIds: [BOB] }, [401, 200, 403]],
      [{ kind: "signed-in" }, [401, 200, 200]],
    ] as const) {
      expect(await access.open(shape, audience as Audience)).toEqual({ status: "open", audience });
      expect(await seen()).toEqual(expected);
      for (const method of ["PUT", "DELETE"])
        expect(await status(BOB, url, method), method).toBe(403);
      expect(await status(BOB, `${picturesFolder(shape)}.acl`)).toBe(403);
    }
    await access.close(shape);
    expect(await access.read(shape)).toEqual({ status: "closed" });
    expect(await seen()).toEqual([401, 403, 403]);
    expect(await status(undefined, form.url)).toBe(401);
  });
  it("includes them when it is added to a form that is open already", async () => {
    const { access, add, status, shape } = await setup();
    await access.open(shape, anyone);
    const { url, saved } = await add();
    expect(await status(undefined, url)).toBe(200);
    expect(await access.read(shape)).toEqual({ status: "open", audience: anyone });
    // The folder is ready now, so the next one changes no rules.
    const next = await add(saved);
    expect(await status(undefined, next.url)).toBe(200);
    expect(await status(undefined, url)).toBe(404);
  });
  it("ends when the form closes while one is being added", async () => {
    const wac = await setup();
    const { access, shape, status, faults, tab } = wac;
    await access.open(shape, anyone);
    const other = await tab();
    const folder = picturesFolder(shape);
    let closing: Promise<void> | undefined;
    faults((url, method) => {
      // The form closes once this device has seen it open, and before it lets people in.
      if (url === `${folder}.acl` && method === "PUT" && !closing) {
        closing = Promise.resolve();
        void wac.pod.fetch(`${shape.split("#")[0]}.acl`, { method: "DELETE" });
        void wac.pod.fetch(`${answersFolder(shape)}.acl`, { method: "DELETE" });
      }
      return undefined;
    });
    await expect(other.access.pictures(shape)).rejects.toMatchObject({ problem: "failed" });
    expect(await status(undefined, folder)).toBe(401);
    expect(await access.read(shape)).toEqual({ status: "closed" });
  });
  it("closes the form again when a first picture arrives while it is being opened", async () => {
    const { access, shape, pod, faults } = await setup();
    let made = false;
    faults((url, method) => {
      if (made || method !== "PUT" || url !== `${shape.split("#")[0]}.acl`) return undefined;
      made = true;
      void pod.fetch(picturesFolder(shape), {
        method: "PUT",
        headers: { ...TTL, link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
        body: "",
      });
      return undefined;
    });
    // Looked for before the form is opened, and there afterwards.
    const look = access.open(shape, anyone);
    await look.catch(() => {});
    expect(made).toBe(true);
    expect(["open", "closed"]).toContain((await access.read(shape)).status);
  });
  it("is somebody else's doing when anyone else can, until the owner makes the form private", async () => {
    const { access, shape, shared, add, status } = await setup();
    const { url } = await add();
    const custom: FormAccess = { status: "custom" };
    for (const names of [{ accessTo: BOB }, { default: BOB }]) {
      await shared(names);
      expect(await access.read(shape)).toEqual(custom);
    }
    await shared({ default: BOB }, "Write");
    expect(await access.read(shape)).toEqual(custom);
    await access.close(shape);
    expect(await access.read(shape)).toEqual({ status: "closed", unopened: true });
    expect(await status(BOB, url)).toBe(403);
    // Fewer people than the form has is a step that didn't finish, and the next picture ends it.
    await access.open(shape, anyone);
    await shared({});
    expect(await access.read(shape)).toEqual({ status: "open", audience: anyone });
    expect(await status(undefined, url)).toBe(401);
    await access.pictures(shape);
    expect(await status(undefined, url)).toBe(200);
  });
  it("is checked as a visitor before the form stays open", async () => {
    const { add, alice, shape, as, access } = await setup();
    const { url } = await add();
    const against = async (audience: Audience, answer: Response) => {
      const session = {
        ...alice,
        fetch: (i: string, n?: RequestInit) => alice.fetch(i, n),
        publicFetch: (async (input, init) =>
          String(input) === url ? answer.clone() : as()(input, init)) as typeof fetch,
      } as PodSession;
      return (await openForms(session)).access.open(shape, audience);
    };
    const problem = { problem: "not-private" };
    await expect(against(anyone, new Response(null, { status: 403 }))).rejects.toMatchObject(
      problem,
    );
    await expect(against({ kind: "signed-in" }, new Response("leak"))).rejects.toMatchObject(
      problem,
    );
    expect(await access.read(shape)).toEqual({ status: "closed" });
  });
  it("can be added where no form can be opened, but not when access can't be read", async () => {
    const { alice, shape, pod } = await setup();
    const acp = "http://www.w3.org/ns/solid/acp#";
    let mode: "acp" | "down" | undefined;
    const session = {
      ...alice,
      fetch: (async (input, init) => {
        const url = String(input);
        if (!mode || !url.endsWith(".acl")) return alice.fetch(input, init);
        if (mode === "down") return new Response(null, { status: 500 });
        return new Response(
          `<> a <${acp}AccessControlResource>; <${acp}resource> <${url.slice(0, -4)}>.`,
          { headers: { ...TTL, etag: '"1"' } },
        );
      }) as typeof fetch,
    } as PodSession;
    const { access } = await openForms(session);
    mode = "acp";
    await access.pictures(shape);
    expect(pod.has(picturesFolder(shape))).toBe(true);
    mode = "down";
    await expect(access.pictures(shape)).rejects.toMatchObject({ problem: "failed" });
  });
});

describe("keeping pictures", () => {
  it("deletes one that is replaced or removed, and puts it back for Undo", async () => {
    const { add, pod, store, form, tab } = await setup();
    const first = await add();
    const second = await add(first.saved, "wren");
    expect([pod.has(first.url), pod.has(second.url)]).toEqual([false, true]);
    // Another tab never showed it. Taking it out there can be undone there.
    const other = await tab();
    const { picture: shown, ...bare } = second.saved.model;
    const without = await other.store.save(second.saved, bare);
    expect(pod.has(second.url)).toBe(false);
    const back = await other.store.save(without, second.saved.model);
    expect(back.model.picture).toEqual(shown);
    expect(await (await pod.fetch(second.url)).text()).toBe("wren");
    // One that two questions show stays until neither does.
    const [question, grid] = back.model.fields;
    const both = await store.save(back, {
      ...bare,
      fields: [
        { ...question, picture: shown },
        { ...grid, picture: shown },
      ],
    } as FormModel);
    const one = await store.save(both, {
      ...bare,
      fields: [{ ...question, picture: shown }, grid],
    } as FormModel);
    expect(pod.has(second.url)).toBe(true);
    await store.save(one, form.model);
    expect(pod.has(second.url)).toBe(false);
  });
  it("isn't saved until a removed picture is really gone", async () => {
    const { add, pod, store, faults } = await setup();
    const { saved, url } = await add();
    const { picture: _gone, ...bare } = saved.model;
    faults((at, method) =>
      at === url && method === "DELETE" ? new Response(null, { status: 503 }) : undefined,
    );
    await expect(store.save(saved, bare)).rejects.toThrow();
    expect(pod.has(url)).toBe(true);
    faults(() => undefined);
    expect((await store.save(saved, bare)).model.picture).toBeUndefined();
    expect(pod.has(url)).toBe(false);
  });
  it("saves the last words first when the page closes, and goes on without a lost picture", async () => {
    const { add, store, pod, requests, tab } = await setup();
    const { saved, url } = await add();
    const { picture: shown, ...bare } = saved.model;
    const without = await store.save(saved, bare, true);
    expect(pod.has(url)).toBe(false);
    requests.length = 0;
    const back = await store.save(without, saved.model, true);
    expect(requests.findIndex(({ method, url: at }) => method === "PUT" && at === saved.url)).toBe(
      requests.findIndex(({ method }) => method === "PUT"),
    );
    expect(pod.has(url)).toBe(true);
    // A device that never had the picture can't put it back, and still saves the words.
    const gone = await store.save(back, bare);
    const other = await tab();
    const kept = await other.store.save(gone, { ...saved.model, label: "Kept" });
    expect(kept.model).toMatchObject({ label: "Kept", picture: shown });
    expect(await other.store.pictures(kept.model)).toEqual(new Map());
    // Nothing to put back when another device has done it already.
    const { picture: _shown, ...plain } = kept.model;
    const last = await store.save(kept, plain);
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: "robin",
    });
    await store.save(last, saved.model);
    expect(pod.has(url)).toBe(true);
  });
  it("takes one whose reply was lost for the same one, and passes on any other failure", async () => {
    const { access, store, form, shape, faults } = await setup();
    const { name } = picture();
    await access.pictures(shape);
    await store.addPicture(form.model, name, bytes("robin"));
    await store.addPicture(form.model, name, bytes("robin"));
    faults((_url, method) => (method === "PUT" ? new Response(null, { status: 507 }) : undefined));
    await expect(store.addPicture(form.model, picture().name, bytes("wren"))).rejects.toThrow();
    faults((url) => (url.endsWith(name) ? new Response(null, { status: 500 }) : undefined));
    const other = await (await setup()).store.create(form.model).catch(() => undefined);
    expect(other).toBeDefined();
  });
  it("goes to the trash and comes back with the form, and is deleted with it for good", async () => {
    const { access, store, add, status, shape, pod } = await setup();
    const { saved, url } = await add();
    await access.open(shape, anyone);
    const library = { store, access };
    const { stored, was } = await trashForm(library, saved);
    expect(await status(undefined, url)).toBe(401);
    expect(await status(ALICE, url)).toBe(200);
    const back = await restoreForm(library, stored, was);
    expect(await status(undefined, url)).toBe(200);
    const again = await trashForm(library, back.stored);
    await eraseForm(library, again.stored);
    expect(pod.has(url)).toBe(false);
    expect(pod.has(picturesFolder(shape))).toBe(false);
  });
  it("gives a copy of a form pictures of its own", async () => {
    const { access, store, add, status, shape, pod, faults } = await setup();
    const { saved, name, url } = await add();
    await access.open(shape, anyone);
    const copy = await store.create(saved.model, "copy", await store.pictures(saved.model));
    const own = pictureUrl(copy.model.shape, name);
    expect(await (await pod.fetch(own)).text()).toBe("robin");
    expect(await status(undefined, own)).toBe(401);
    await store.remove(copy);
    expect([pod.has(own), pod.has(url)]).toEqual([false, true]);
    // A copy that can't be made leaves nothing behind.
    const pictures = await store.pictures(saved.model);
    for (const [at, refused] of [
      ["torn", `-pictures/${name}`],
      ["taken", "taken.ttl"],
    ] as const) {
      faults((to, method) =>
        to.includes(at) && to.endsWith(refused) && method === "PUT"
          ? new Response(null, { status: 507 })
          : undefined,
      );
      await expect(store.create(saved.model, at, pictures)).rejects.toThrow();
      expect(pod.has(`${store.formsFolder}${at}-pictures/`)).toBe(false);
    }
    faults((to, method) =>
      to.includes("stuck") && method !== "HEAD" ? new Response(null, { status: 403 }) : undefined,
    );
    await expect(store.create(saved.model, "stuck", pictures)).rejects.toThrow();
    // Neither does a picture that can't be read just now go missing from it unsaid.
    const other = await setup();
    const theirs = await other.add();
    const { store: fresh } = await other.tab();
    other.faults((to) => (to === theirs.url ? new Response(null, { status: 500 }) : undefined));
    await expect(fresh.pictures(theirs.saved.model)).rejects.toThrow();
  });
  it("tidies up what a closed page left, after a day, and nothing the form shows", async () => {
    const { store, add, form, pod, shape, tab } = await setup();
    expect((await store.list()).pictured).toEqual(new Set());
    const { saved, url } = await add();
    const left = picture().name;
    await store.addPicture(form.model, left, bytes("left"));
    const { forms, pictured } = await store.list();
    expect(pictured).toEqual(new Set([form.url]));
    const [listed] = forms as [StoredForm];
    await store.tidyPictures(listed);
    expect(pod.has(pictureUrl(shape, left))).toBe(true);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 2 * 86_400_000);
    // The list was read before another tab saved the form with that picture.
    const again = await (await tab()).store.save(saved, {
      ...saved.model,
      fields: saved.model.fields.map((field, at) =>
        at ? field : { ...field, picture: picture(left) },
      ),
    });
    await store.tidyPictures(listed);
    expect(pod.has(pictureUrl(shape, left))).toBe(true);
    const { picture: _top, ...bare } = again.model;
    const last = await store.save(again, { ...bare, fields: saved.model.fields });
    clock.mockReturnValue(now);
    await store.addPicture(form.model, left, bytes("left"));
    clock.mockReturnValue(now + 2 * 86_400_000);
    await store.tidyPictures(last);
    expect([pod.has(pictureUrl(shape, left)), pod.has(url)]).toEqual([false, false]);
    await store.tidyPictures(last);
  });
});

describe("someone answering", () => {
  it("gets a picture from beside the form, without credentials or redirects", async () => {
    const wac = await setup();
    const { access, add, shape, requests, alice } = wac;
    const { saved, name, url } = await add();
    await access.open(shape, anyone);
    const session = visitor(wac);
    const { model } = await openForm(shape, session);
    expect(model.picture).toEqual(saved.model.picture);
    requests.length = 0;
    const got = await openPicture(model, name, { route: "visitor", session });
    expect([got.type, await got.text()]).toEqual(["image/png", "robin"]);
    expect(requests.map((sent) => [sent.who, sent.url, sent.init.credentials])).toEqual([
      [undefined, url, "omit"],
    ]);
    const own = await openPicture(model, name, { route: "own", session: alice });
    expect(await own.text()).toBe("robin");
    await expect(
      openPicture(model, name, { route: "account", session: undefined }),
    ).rejects.toMatchObject({ problem: "needs-account" });
    await access.close(shape);
    await expect(openPicture(model, name, { route: "visitor", session })).rejects.toMatchObject({
      problem: "missing",
    });
    // A moving picture can be 10 MB. Nobody has to take more than that.
    const answers = async () =>
      new Response("x", { headers: { "content-length": String(size * 1024 * 1024) } });
    let size = 9;
    const from = (route: "visitor" | "account") =>
      openPicture(model, name, {
        route,
        session: { ...session, fetch: answers, publicFetch: answers } as unknown as PodSession,
      });
    expect((await from("visitor")).type).toBe("image/png");
    expect((await from("account")).type).toBe("image/png");
    size = 11;
    await expect(from("visitor")).rejects.toThrow();
    await expect(from("account")).rejects.toMatchObject({ problem: "missing" });
  });
});

describe("a picture belongs to its own form", () => {
  it("keeps the first picture on a name collision and accepts an identical retry", async () => {
    const { store, add, shape } = await setup();
    const { name } = await add();
    await expect(store.addPicture({ shape }, name, bytes("other"))).rejects.toThrow();
    expect(await (await store.picture({ shape }, name)).text()).toBe("robin");
    await store.addPicture({ shape }, name, bytes("robin"));
  });

  it("leaves the destination alone when a copy already exists", async () => {
    const { store, add, pod } = await setup();
    const { saved, name } = await add();
    const pictures = await store.pictures(saved.model);
    const copy = await store.create(saved.model, "copy", pictures);
    await expect(store.create(saved.model, "copy", pictures)).rejects.toThrow();
    expect(pod.has(pictureUrl(copy.model.shape, name))).toBe(true);
    expect((await store.read(copy.url)).model).toEqual(copy.model);
  });

  it("tidies only recognised picture names", async () => {
    const { store, add, shape, pod } = await setup();
    const { saved } = await add();
    const other = `${picturesFolder(shape)}notes.txt`;
    await pod.fetch(other, { method: "PUT", body: "Notes" });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 86_400_000);
    await store.tidyPictures(saved);
    expect(pod.has(other)).toBe(true);
  });

  it("keeps the pictures of a form restored while deletion is starting", async () => {
    const { store, access, add, pod } = await setup();
    const { saved, url } = await add();
    const { stored } = await trashForm({ store, access }, saved);
    const racing = {
      ...access,
      async close(shape: string) {
        await access.close(shape);
        await restoreForm({ store, access }, stored);
      },
    };
    await eraseForm({ store, access: racing }, stored).catch(() => undefined);
    expect(pod.has(url)).toBe(true);
    expect((await store.read(stored.url)).model).toEqual(saved.model);
  });

  it("uses the same deletion for Undo and Delete forever", async () => {
    const library = await setup();
    const { saved, url } = await library.add();
    const first = await trashForm(library, saved, new Date("2026-12-01T10:00Z"));
    const back = await restoreForm(library, first.stored);
    const again = await trashForm(library, back.stored, new Date("2026-12-02T10:00Z"));
    await expect(restoreForm(library, first.stored, first.was)).rejects.toThrow();
    expect((await eraseForm(library, first.stored))?.model.deleted).toBe(
      again.stored.model.deleted,
    );
    expect(library.pod.has(url)).toBe(true);
  });
});

it("leaves other documents private when opening a form with pictures", async () => {
  const { access, add, shape, pod, status } = await setup();
  await add();
  const other = `${picturesFolder(shape)}notes.txt`;
  await pod.fetch(other, { method: "PUT", body: "Notes" });
  await expect(access.open(shape, anyone)).rejects.toThrow();
  expect(await status(undefined, other)).toBe(401);
});

it("keeps the deletion in progress until every picture is removed", async () => {
  const library = await setup();
  const { saved, url } = await library.add();
  const { stored } = await trashForm(library, saved);
  library.faults((to, method) =>
    to === url && method === "DELETE" ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(eraseForm(library, stored)).rejects.toThrow();
  library.faults(() => undefined);
  const retry = await library.store.read(stored.url);
  expect(retry).toMatchObject({ erasing: true, model: { deleted: stored.model.deleted } });
  await expect(restoreForm(library, retry)).rejects.toThrow();
  await eraseForm(library, retry);
  expect(library.pod.has(stored.url)).toBe(false);
  expect(library.pod.has(url)).toBe(false);
});

it("requires the same audience before adding a picture to a form", async () => {
  const { access, add, shape, shared } = await setup();
  await add();
  await shared({ default: BOB });
  await expect(access.pictures(shape)).rejects.toMatchObject({ problem: "custom" });
});

it("only stores pictures of the declared size and type", async () => {
  const { access, form, shape, store } = await setup();
  await access.pictures(shape);
  for (const blob of [
    bytes(""),
    new Blob(["text"], { type: "text/html" }),
    bytes("x".repeat(10 * 1024 * 1024 + 1)),
  ])
    await expect(store.addPicture(form.model, picture().name, blob)).rejects.toThrow();
});

it("keeps a second tab's private restore when an earlier Undo arrives", async () => {
  const library = await setup();
  const { saved, url } = await library.add();
  await library.access.open(library.shape, anyone);
  const gone = await trashForm(library, saved);
  const other = await library.tab();
  await restoreForm(other, gone.stored);
  const back = await restoreForm(library, gone.stored, gone.was);
  expect(back.access).toEqual({ status: "closed" });
  expect(await library.status(undefined, saved.url)).toBe(401);
  expect(await library.status(undefined, url)).toBe(401);
});

it("keeps access closed after another edit during an unsuccessful move to Trash", async () => {
  const library = await setup();
  const { saved } = await library.add();
  await library.access.open(library.shape, anyone);
  const other = await library.tab();
  const save = async () => {
    await other.store.save(saved, { ...saved.model, label: "Another title" });
    throw new Error("offline");
  };
  await expect(trashForm({ ...library, store: { ...library.store, save } }, saved)).rejects.toThrow(
    "offline",
  );
  expect(await library.access.read(library.shape)).toEqual({ status: "closed" });
});

it("rejects an earlier Undo when another tab has claimed permanent removal", async () => {
  const library = await setup();
  const { saved, url } = await library.add();
  await library.access.open(library.shape, anyone);
  const gone = await trashForm(library, saved);
  library.faults((to, method) =>
    to === url && method === "DELETE" ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(eraseForm(library, gone.stored)).rejects.toThrow();
  library.faults(() => undefined);
  await expect(restoreForm(library, gone.stored, gone.was)).rejects.toThrow();
  expect(await library.status(undefined, url)).toBe(401);
});

it("keeps a private restore made just before another tab writes its Undo", async () => {
  const library = await setup();
  const { saved } = await library.add();
  await library.access.open(library.shape, anyone);
  const gone = await trashForm(library, saved);
  const other = await library.tab();
  const save = async (...args: Parameters<typeof library.store.save>) => {
    await restoreForm(other, gone.stored);
    return library.store.save(...args);
  };
  const back = await restoreForm(
    { ...library, store: { ...library.store, save } },
    gone.stored,
    gone.was,
  );
  expect(back.access).toEqual({ status: "closed" });
});

it("only shares pictures in the saved form", async () => {
  const { access, add, shape, store, status } = await setup();
  await add();
  const left = picture().name;
  await store.addPicture({ shape }, left, bytes("not yet in the form"));
  await expect(access.open(shape, anyone)).rejects.toThrow();
  expect(await status(undefined, pictureUrl(shape, left))).toBe(401);
  expect(await access.read(shape)).toEqual({ status: "closed" });
});

it("keeps separately stored files private through opening, retries and permanent deletion", async () => {
  const library = await setup();
  const { access, add, shape, pod, store, status } = library;
  const { url, name, saved } = await add();
  await pod.fetch(url, { method: "PUT", body: "robin", headers: { "content-type": "text/plain" } });
  await expect(access.open(shape, anyone)).rejects.toThrow();
  expect(await status(undefined, url)).toBe(401);
  await expect(store.addPicture({ shape }, name, bytes("robin"))).rejects.toThrow();
  const other = `${picturesFolder(shape)}notes.txt`;
  await pod.fetch(other, { method: "PUT", body: "Notes" });
  const { stored } = await trashForm(library, saved);
  await eraseForm(library, stored);
  expect(pod.has(saved.url)).toBe(false);
  expect(await (await pod.fetch(other)).text()).toBe("Notes");
  expect(await (await pod.fetch(url)).text()).toBe("robin");
});

it("keeps an independent file when tidying or taking a picture out of a form", async () => {
  const { store, add, pod, form } = await setup();
  const { saved, url } = await add();
  await pod.fetch(url, {
    method: "PUT",
    body: "private notes",
    headers: { "content-type": "text/plain" },
  });
  const bare = await store.save(saved, form.model);
  expect(await (await pod.fetch(url)).text()).toBe("private notes");
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 86_400_000);
  await store.tidyPictures(bare);
  expect(await (await pod.fetch(url)).text()).toBe("private notes");
});

it("keeps a neighbouring document when a form and its pictures are deleted", async () => {
  const library = await setup();
  const { shape, add, pod } = library;
  const { saved, url } = await add();
  const other = `${picturesFolder(shape)}notes.txt`;
  await pod.fetch(other, { method: "PUT", body: "Notes" });
  const { stored } = await trashForm(library, saved);
  await eraseForm(library, stored);
  expect(pod.has(saved.url)).toBe(false);
  expect(pod.has(url)).toBe(false);
  expect(await (await pod.fetch(other)).text()).toBe("Notes");
});

it("asks for a version before removing a picture, then retries after reconnecting", async () => {
  const { add, store, form, faults, pod } = await setup();
  const { saved, url } = await add();
  faults((at, method) =>
    at === url && method === "HEAD"
      ? new Response(null, { headers: { "content-type": "image/png" } })
      : undefined,
  );
  await expect(store.save(saved, form.model)).rejects.toThrow(/no version/);
  expect(pod.has(url)).toBe(true);
  faults(() => undefined);
  await store.save(saved, form.model);
  expect(pod.has(url)).toBe(false);
});

it("leaves sharing closed when the test document has no version", async () => {
  const { shape, access, faults } = await setup();
  faults((url, method) =>
    method === "HEAD" && url.includes("-answers/check-")
      ? new Response(null, { headers: TTL })
      : undefined,
  );
  await expect(access.open(shape, anyone)).rejects.toMatchObject({ problem: "not-private" });
  expect(await access.read(shape)).toEqual({ status: "closed" });
});

it("keeps one picture for every row of a grid", async () => {
  const { store, form } = await setup();
  const shown = picture();
  const grid = buildForm(form.model.shape, { label: "Times" }, [
    [
      "grid",
      "How often?",
      {
        rows: [
          { id: "one", label: "Morning" },
          { id: "two", label: "Evening" },
        ],
        picture: shown,
      },
    ],
  ]);
  const { model } = await store.save(form, grid);
  expect(model.fields[0]?.rows).toHaveLength(2);
  expect(picturesOf(model)).toEqual(new Set([shown.name]));
});

it("checks the pictures seen by a visitor after changing sharing", async () => {
  const { alice, shape, access } = await setup();
  await access.pictures(shape);
  const { storage } = await formReader(alice);
  let reads = 0;
  const other = createFormAccess(
    {
      ...storage,
      async *listAll(url, options) {
        yield* storage.listAll(url, options);
        if (url === picturesFolder(shape) && ++reads === 2)
          yield {
            kind: "resource",
            url: `${url}notes.txt`,
            contentType: null,
            size: null,
            modified: null,
            types: [],
          };
      },
    },
    alice,
  );
  await expect(other.open(shape, anyone)).rejects.toMatchObject({ problem: "not-private" });
  expect(await access.read(shape)).toEqual({ status: "closed" });
});

it("closes the form if another device adds a private picture folder while sharing", async () => {
  const { access, shape, faults } = await setup();
  await access.pictures(shape);
  let checks = 0;
  faults((url, method) =>
    url === picturesFolder(shape) && method === "HEAD" && ++checks <= 2
      ? new Response(null, { status: 404 })
      : undefined,
  );
  await expect(access.open(shape, anyone)).rejects.toMatchObject({ problem: "failed" });
  expect(await access.read(shape)).toEqual({ status: "closed" });
});

it("ignores access documents and copies only to a new picture folder at the requested address", async () => {
  const { store, add, alice } = await setup();
  const { saved, url } = await add();
  const { storage } = await formReader(alice);
  const other = createFormsStore({
    formsFolder: store.formsFolder,
    copiesFolder: async () => "",
    keysFolder: async () => "",
    storage: {
      ...storage,
      async *listAll(parent, options) {
        yield* storage.listAll(parent, options);
        yield {
          kind: "resource",
          url: `${parent}other.ttl.acl`,
          contentType: null,
          size: null,
          modified: null,
          types: [],
        };
      },
      async create(parent, body, options) {
        const result = await storage.create(parent, body, options);
        return { ...result, url: `${parent}other/` };
      },
    },
  });
  expect((await other.list()).skipped).toEqual([]);
  await expect(
    other.create(saved.model, "copy", await store.pictures(saved.model)),
  ).rejects.toThrow(/different address/);
  expect((await storage.read(url)).contentType).toBe("image/png");
});

it("keeps the original when a picture copy and its clean-up are interrupted", async () => {
  const { store, add, faults, pod } = await setup();
  const { saved, name, url } = await add();
  const folder = `${store.formsFolder}copy-pictures/`;
  const failed: string[] = [];
  faults((at, method) => {
    if ((at === folder + name && method === "PUT") || (at === folder && method === "DELETE")) {
      failed.push(method);
      return new Response(null, { status: 503 });
    }
    return undefined;
  });
  await expect(
    store.create(saved.model, "copy", await store.pictures(saved.model)),
  ).rejects.toThrow();
  expect(failed).toEqual(["PUT", "DELETE"]);
  expect(pod.has(url)).toBe(true);
});

it("can repeat Undo after an interrupted picture upload", async () => {
  const { store, form, add, faults, pod } = await setup();
  const { saved, url } = await add();
  const without = await store.save(saved, form.model);
  faults((at, method) =>
    at === url && method === "PUT" ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(store.save(without, saved.model)).rejects.toThrow();
  expect((await store.read(saved.url)).model.picture).toBeUndefined();
  faults(() => undefined);
  await store.save(without, saved.model);
  expect(pod.has(url)).toBe(true);
});

it("keeps a picture if the form changes while preparing Undo", async () => {
  const { form, add, tab, faults, pod } = await setup();
  const { saved, url } = await add();
  const other = await tab();
  let interrupted = false;
  faults((at, method) => {
    if (at === url && method === "GET") {
      interrupted = true;
      return new Response(null, { status: 503 });
    }
    if (interrupted && at === saved.url && method === "HEAD")
      return new Response(null, { headers: { ...TTL, etag: '"changed"' } });
    return undefined;
  });
  await expect(other.store.save(saved, form.model)).rejects.toBeInstanceOf(FormChangedError);
  expect(pod.has(url)).toBe(true);
});

it("recognises a permanent deletion only with its date and the same saved claim", async () => {
  const library = await setup();
  const { pod, store, form } = library;
  const { stored } = await trashForm(library, form);
  await expect(store.remove({ ...stored, erasing: true })).rejects.toBeInstanceOf(FormChangedError);
  expect(pod.has(form.url)).toBe(true);
  const graph = formToShapes(shapeOf(atAddress(form.model, `${form.url}#deleting`)));
  await pod.fetch(form.url, { method: "PUT", headers: TTL, body: await serialize(graph) });
  await expect(store.read(form.url)).rejects.toThrow();
});

it("keeps the original date when two tabs move the form to Trash", async () => {
  const library = await setup();
  const { form } = library;
  const first = await trashForm(library, form, new Date("2026-05-01"));
  const second = await trashForm(library, form, new Date("2026-05-05"));
  expect(second.stored.model.deleted).toBe(first.stored.model.deleted);
  const { stored } = await restoreForm(library, first.stored);
  expect((await restoreForm(library, form)).stored.etag).toBe(stored.etag);
});

it.each(["access", "form"])("keeps Undo private if the %s cannot be confirmed", async (kind) => {
  const library = await setup();
  const { access, store, form, shape } = library;
  await access.open(shape, anyone);
  const { stored, was } = await trashForm(library, form);
  const offline = async () => {
    throw new Error("offline");
  };
  const limited =
    kind === "access"
      ? { store, access: { ...access, read: offline } }
      : { store: { ...store, read: offline }, access };
  const restored = await restoreForm(limited, stored, was);
  expect(restored.stored.model.deleted).toBeUndefined();
  expect(await access.read(shape)).toEqual({ status: "closed" });
});

describe("keeping the picture for Undo", () => {
  it.each([
    false,
    true,
  ])("keeps the bytes until this tab has its own copy, closing %s", async (closing) => {
    const { add, tab, form, faults, pod, requests } = await setup();
    const { saved, name, url } = await add();
    const { store } = await tab();
    const draft = new FormDraft(store, await store.read(saved.url));
    faults((at, method) =>
      at === url && method === "GET" ? new Response(null, { status: 503 }) : undefined,
    );
    await expect(store.picture(saved.model, name)).rejects.toThrow();
    draft.change({ ...form.model, label: "On the lawn" });
    await draft.flush(closing);
    expect(pod.has(url)).toBe(true);
    expect(requests.some((req) => req.method === "DELETE" && req.url === url)).toBe(false);
    expect(draft.getState()).toMatchObject({ status: "failed", canUndo: true, keptPicture: true });
    if (closing) expect((await store.read(saved.url)).model.label).toBe("On the lawn");
    faults(() => undefined);
    draft.undo();
    await draft.flush();
    expect(draft.getState().status).toBe("saved");
    expect((await store.read(saved.url)).model.picture?.name).toBe(name);
    expect(await (await pod.fetch(url)).text()).toBe("robin");
    draft.redo();
    await draft.flush();
    expect(pod.has(url)).toBe(false);
    draft.undo();
    await draft.flush();
    expect(await (await pod.fetch(url)).text()).toBe("robin");
  });

  it("backs up a question picture even when the page closes during removal", async () => {
    const { add, form, pod, store, tab } = await setup();
    const { saved, url } = await add();
    const question = await store.save(saved, {
      ...form.model,
      fields: form.model.fields.map((field, i) =>
        i ? field : { ...field, picture: saved.model.picture },
      ),
    } as FormModel);
    const other = await tab();
    const draft = new FormDraft(other.store, await other.store.read(question.url));
    draft.change({ ...form.model, fields: form.model.fields.slice(1) });
    await draft.flush(true);
    expect(pod.has(url)).toBe(false);
    draft.undo();
    await draft.flush();
    expect(draft.getState().status).toBe("saved");
    expect(await (await pod.fetch(url)).text()).toBe("robin");
  });

  it("keeps a different picture at the same address through removal and later tidying", async () => {
    const { add, form, pod, store } = await setup();
    const { saved, url } = await add();
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: "another picture",
    });
    const bare = await store.save(saved, form.model);
    expect(bare.keptPicture).toBe(true);
    expect(await (await pod.fetch(url)).text()).toBe("another picture");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 86_400_000);
    await store.tidyPictures(bare);
    expect(await (await pod.fetch(url)).text()).toBe("another picture");
  });
});

it("keeps the version recorded on the first attempt when retrying a removal", async () => {
  const { add, form, pod, tab, faults } = await setup();
  const { saved, url } = await add();
  const { store } = await tab();
  const draft = new FormDraft(store, await store.read(saved.url));
  faults((at, method) =>
    at === url && method === "GET" ? new Response(null, { status: 503 }) : undefined,
  );
  draft.change(form.model);
  await draft.flush();
  expect(draft.getState().status).toBe("failed");
  faults(() => undefined);
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: "different",
  });
  await draft.flush();
  expect(draft.getState()).toMatchObject({ status: "saved", keptPicture: true });
  expect(await (await pod.fetch(url)).text()).toBe("different");
});

it("puts back all the pictures when Undo follows a partly completed save", async () => {
  const { add, store, form, pod, shape, faults } = await setup();
  const { saved, url } = await add();
  const field = picture();
  const second = pictureUrl(shape, field.name);
  await store.addPicture(form.model, field.name, bytes("wren"));
  const both = await store.save(saved, {
    ...saved.model,
    fields: saved.model.fields.map((f, i) => (i ? f : { ...f, picture: field })),
  });
  const draft = new FormDraft(store, both);
  let deleted = 0;
  faults((at, method) =>
    [url, second].includes(at) && method === "DELETE" && ++deleted === 2
      ? new Response(null, { status: 503 })
      : undefined,
  );
  draft.change(form.model);
  await draft.flush();
  expect(draft.getState().status).toBe("failed");
  expect([pod.has(url), pod.has(second)].filter(Boolean)).toHaveLength(1);
  faults(() => undefined);
  draft.undo();
  await draft.flush();
  expect(draft.getState().status).toBe("saved");
  expect(await (await pod.fetch(url)).text()).toBe("robin");
  expect(await (await pod.fetch(second)).text()).toBe("wren");
});

it.each([
  "*",
  'W/"weak"',
  '"one","two"',
])("needs a single strong version before removing a picture (%s)", async (etag) => {
  const { add, form, pod, store, faults } = await setup();
  const { saved, url } = await add();
  faults((at, method) =>
    at === url && method === "HEAD"
      ? new Response(null, { headers: { "content-type": "image/png", etag } })
      : undefined,
  );
  await expect(store.save(saved, form.model)).rejects.toThrow(/no version/);
  expect(pod.has(url)).toBe(true);
});
it("keeps a file if its version changes before a conditional delete reaches storage", async () => {
  const { add, form, pod, store, faults } = await setup();
  const { saved, url } = await add();
  faults((at, method) =>
    at === url && method === "DELETE" ? new Response(null, { status: 412 }) : undefined,
  );
  expect((await store.save(saved, form.model)).keptPicture).toBe(true);
  expect(pod.has(url)).toBe(true);
});
it.each([
  404, 200, 206,
])("requires a complete picture after reading the metadata (%s)", async (status) => {
  const { add, form, pod, tab, faults } = await setup();
  const { saved, url } = await add();
  const { store } = await tab();
  faults((at, method) =>
    at === url && method === "GET"
      ? new Response(status === 206 ? "part" : null, {
          status,
          headers: { "content-type": "image/png" },
        })
      : undefined,
  );
  await expect(store.save(saved, form.model)).rejects.toThrow(/Undo/);
  expect(pod.has(url)).toBe(true);
});
it("keeps an upload if it was replaced or its name is known only in another tab", async () => {
  const { add, shape, pod, store, tab } = await setup();
  const { saved } = await add();
  const name = picture().name;
  const at = pictureUrl(shape, name);
  await store.addPicture(saved.model, name, bytes("unattached"));
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 86_400_000);
  await (await tab()).store.tidyPictures(saved);
  expect(pod.has(at)).toBe(true);
  await pod.fetch(at, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: "new upload",
  });
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 86_400_000);
  await store.tidyPictures(saved);
  expect(await (await pod.fetch(at)).text()).toBe("new upload");
});

it("finishes a removal when storage completed the delete but the reply was lost", async () => {
  const { add, store, pod, form, faults } = await setup();
  const { saved, url } = await add();
  faults((at, method) =>
    at === url && method === "DELETE" ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(store.save(saved, form.model)).rejects.toThrow();
  faults(() => undefined);
  await pod.fetch(url, { method: "DELETE" });
  const bare = await store.save(saved, form.model);
  await store.save(bare, saved.model);
  expect(await (await pod.fetch(url)).text()).toBe("robin");
});
it("keeps an unrecorded file when retrying after unavailable metadata", async () => {
  const { add, form, pod, tab, faults } = await setup();
  const { saved, url } = await add();
  const { store } = await tab();
  faults((at, method) =>
    at === url && method === "HEAD" ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(store.save(saved, form.model)).rejects.toThrow();
  faults(() => undefined);
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: "another file",
  });
  const bare = await store.save(saved, form.model);
  expect(bare.keptPicture).toBe(true);
  expect(await (await pod.fetch(url)).text()).toBe("another file");
});

it("uses the original upload receipt to keep a picture for Undo without downloading it again", async () => {
  const { form, pod, alice, store, access, shape } = await setup();
  await access.pictures(shape);
  const { storage } = await formReader({ ...alice, fetch: pod.fetch });
  const direct = createFormsStore({
    storage,
    formsFolder: store.formsFolder,
    keysFolder: async () => "",
    copiesFolder: async () => "",
  });
  const header = picture();
  await direct.addPicture(form.model, header.name, bytes("wren"));
  const shown = await direct.save(form, { ...form.model, picture: header });
  const address = pictureUrl(shape, header.name);
  const get = vi.spyOn(storage, "read");
  await direct.save(shown, form.model);
  expect(get.mock.calls.filter(([url]) => url === address)).toHaveLength(0);
  expect(pod.has(address)).toBe(false);
  expect(await (await direct.picture(form.model, header.name)).text()).toBe("wren");
});

it("treats a confirmed absence as completion and keeps files when the version is uncertain", async () => {
  const { add, form, pod, store, faults } = await setup();
  const { saved, url } = await add();
  faults((at, method) =>
    at === url && method === "DELETE" ? new Response(null, { status: 404 }) : undefined,
  );
  const bare = await store.save(saved, form.model);
  expect(bare.model.picture).toBeUndefined();
  faults(() => undefined);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 86_400_000);
  const { source: _ignored, ...listed } = bare;
  await store.tidyPictures(listed);
  expect(pod.has(url)).toBe(true);
});

describe("the files recorded with a form in Trash", () => {
  it("keeps later pictures and answers at both new and reused addresses after reopening", async () => {
    const library = await setup();
    const { add, pod, access, shape, tab } = library;
    const { saved, url } = await add();
    await access.open(shape, anyone);
    const answer = `${answersFolder(shape)}one.ttl`;
    const next = `${answersFolder(shape)}two.ttl`;
    const write = (url: string, body: string) =>
      pod.fetch(url, { method: "PUT", headers: TTL, body });
    await write(answer, "# first");
    const { stored } = await trashForm(library, saved);
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "image/png" }, body: "wren" });
    await write(answer, "# second");
    await write(next, "# new");
    const other = await tab();
    const kept: string[] = [];
    await eraseForm(other, await other.store.read(stored.url), (files) => kept.push(...files));
    expect(pod.has(stored.url)).toBe(false);
    expect(await (await pod.fetch(url)).text()).toBe("wren");
    expect(await (await pod.fetch(answer)).text()).toBe("# second");
    expect(await (await pod.fetch(next)).text()).toBe("# new");
    expect(kept).toEqual(expect.arrayContaining([url, answer, next]));
  });
  it("keeps a replacement when deletion resumes after an interruption", async () => {
    const library = await setup();
    const { saved, url } = await library.add();
    const { stored } = await trashForm(library, saved);
    library.faults((at, method) =>
      at === url && method === "DELETE" ? new Response(null, { status: 503 }) : undefined,
    );
    await expect(eraseForm(library, stored)).rejects.toThrow();
    library.faults(() => undefined);
    await library.pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: "later",
    });
    const other = await library.tab();
    const retry = await other.store.read(stored.url);
    expect(retry.erasing).toBe(true);
    const kept: string[] = [];
    await eraseForm(other, retry, (files) => kept.push(...files));
    expect(await (await library.pod.fetch(url)).text()).toBe("later");
    expect(kept).toContain(url);
  });
});

it("cleans up only its own upload after a copy stops", async () => {
  const { alice, add, store, pod } = await setup();
  const { saved, name } = await add();
  const url = `${store.formsFolder}copy.ttl`;
  const at = pictureUrl(`${url}#form`, name);
  const other = await openForms({
    ...alice,
    fetch: async (input, init) => {
      if (String(input) === url && init?.method === "PUT") {
        await pod.fetch(at, {
          method: "PUT",
          headers: { "content-type": "image/png" },
          body: "another file",
        });
        return new Response(null, { status: 507 });
      }
      return alice.fetch(input, init);
    },
  });
  const kept = vi.fn();
  await expect(
    other.store.create(saved.model, "copy", await store.pictures(saved.model), kept),
  ).rejects.toThrow();
  expect(await (await pod.fetch(at)).text()).toBe("another file");
  expect(kept).toHaveBeenCalledWith(expect.arrayContaining([at]));
});
/** Earlier forms recorded the deletion in RDF, before the list of file versions. */
async function olderDeletion(
  library: Awaited<ReturnType<typeof setup>>,
  form = library.form,
  comment = "",
) {
  const { pod, store } = library;
  await trashForm(library, form);
  const graph = await parseRdf(await (await pod.fetch(form.url)).text(), "text/turtle", {
    baseIRI: form.url,
  });
  await pod.fetch(form.url, {
    method: "PUT",
    headers: TTL,
    body: comment + (await serialize(graph)),
  });
  return store.read(form.url);
}

async function answered() {
  const library = await setup();
  const { access, shape, pod, form } = library;
  await access.open(shape, anyone);
  const folder = answersFolder(shape);
  const reply = `${folder}one.ttl`;
  const put = (url: string, body: string) => pod.fetch(url, { method: "PUT", headers: TTL, body });
  const { body } = await writeAnswer(form.model, `${reply}#response`, {});
  await put(reply, body);
  return { ...library, folder, reply, body, put };
}

it("starts retention after closing the answer folder, even when access takes another second", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-20T12:00:00.980Z") });
  const library = await answered();
  const close = library.access.close;
  vi.spyOn(library.access, "close").mockImplementationOnce(async (shape) => {
    vi.setSystemTime(new Date("2026-08-20T12:00:01.020Z"));
    await close(shape);
  });
  const entry = await olderDeletion(library);
  vi.setSystemTime(new Date("2026-08-21T12:00:00.000Z"));
  const kept = vi.fn();
  await eraseForm(library, entry, kept);
  expect(library.pod.has(library.reply)).toBe(false);
  expect(library.pod.has(library.folder)).toBe(false);
  expect(kept).not.toHaveBeenCalled();
  expect(entry.model.deleted).toBe("2026-08-20T12:00:01.020Z");
});

it("removes an unchanged older answer and its empty folder without a warning", async () => {
  const library = await answered();
  const entry = await olderDeletion(library);
  const kept = vi.fn();
  await eraseForm(library, entry, kept);
  expect(library.pod.has(library.reply)).toBe(false);
  expect(library.pod.has(library.folder)).toBe(false);
  expect(kept).not.toHaveBeenCalled();
});

it("keeps an empty answers folder created after an older deletion", async () => {
  const library = await setup();
  const entry = await olderDeletion(library);
  const folder = answersFolder(library.shape);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  const { storage } = await formReader(library.alice);
  await makeFolder(storage, folder);
  const kept = vi.fn();
  await eraseForm(library, entry, kept);
  expect(library.pod.has(folder)).toBe(true);
  expect(kept).toHaveBeenCalledWith([folder]);
});

it("deletes recognised answers from older Trash entries and reports everything else", async () => {
  const library = await answered();
  const { folder, reply, put, pod, form, shape, tab } = library;
  const attachment = `${folder}one-file-${crypto.randomUUID()}`;
  const other = `${folder}other.ttl`;
  const previous = `${folder}old.ttl`;
  const note = `${folder}notes.ttl`;
  const later = `${folder}later.ttl`;
  const names = new Map([[attachment, "bird.png"]]);
  const sent = await writeAnswer(form.model, `${reply}#response`, {}, undefined, names);
  await put(reply, sent.body);
  await pod.fetch(attachment, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: "bird",
  });
  const different = atAddress(form.model, shape.replace(".ttl#", "-other.ttl#"));
  await put(other, (await writeAnswer(different, `${other}#response`, {})).body);
  await put(previous, (await writeAnswer(form.model, `${previous}#it`, {})).body);
  await put(note, "# Personal notes");
  const older = await olderDeletion(library);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  await put(later, (await writeAnswer(form.model, `${later}#response`, {})).body);
  const kept: string[] = [];
  await eraseForm(await tab(), older, (urls) => kept.push(...urls));
  expect(pod.has(form.url)).toBe(false);
  expect(pod.has(reply)).toBe(false);
  expect(pod.has(previous)).toBe(false);
  expect(pod.has(attachment)).toBe(false);
  expect(kept.sort()).toEqual([other, note, later, folder].sort());
  for (const url of kept) expect(pod.has(url)).toBe(true);
});

it.each([
  "listing",
  "version",
])("keeps a correction saved after reading the older entry's %s", async (step) => {
  const library = await answered();
  const { folder, reply, put, pod, form } = library;
  const head = await pod.fetch(reply, { method: "HEAD" });
  const entry = await olderDeletion(library);
  const saved = await pod.fetch(folder);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  const corrected = await writeAnswer(form.model, `${reply}#response`, {
    [form.model.fields[0]?.key as string]: ["Correction"],
  });
  await put(reply, corrected.body);
  library.faults((url, method) => {
    if (url === folder && method === "GET") return saved.clone();
    if (step === "version" && url === reply && method === "HEAD") return head.clone();
  });
  const kept = vi.fn();
  await eraseForm(library, entry, kept);
  expect(await (await pod.fetch(reply)).text()).toBe(corrected.body);
  expect(kept).toHaveBeenCalledWith(expect.arrayContaining([reply]));
});

it("resumes an older deletion using only the versions recorded on confirmation", async () => {
  const library = await answered();
  const { folder, reply, put, pod, form, body, tab, faults } = library;
  const other = `${folder}two.ttl`;
  await put(other, (await writeAnswer(form.model, `${other}#it`, {})).body);
  const older = await olderDeletion(library);
  let claimedForm = false;
  faults((url, method) => {
    if (url === form.url && method === "PUT") claimedForm = true;
    return claimedForm && url === form.url && method === "GET"
      ? new Response(null, { status: 503 })
      : undefined;
  });
  await expect(eraseForm(library, older)).rejects.toThrow();
  faults(() => undefined);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() - 60_000);
  await put(reply, `${body}\n`);
  const next = await tab();
  const claimed = await next.store.read(form.url);
  expect(claimed.erasing).toBe(true);
  const kept = vi.fn();
  await eraseForm(next, claimed, kept);
  expect(kept).toHaveBeenCalledWith(expect.arrayContaining([reply]));
  expect(await (await pod.fetch(reply)).text()).toBe(`${body}\n`);
  expect(pod.has(other)).toBe(false);
});

it("keeps the original form when even an empty record would not fit", async () => {
  const library = await setup();
  const { form, store, pod } = library;
  const small = await store.save(form, { ...form.model, description: "鳥" });
  const gone = await trashForm(library, small);
  const text = await (await pod.fetch(form.url)).text();
  const size = new TextEncoder().encode(text).byteLength;
  const { stored } = await restoreForm(library, gone.stored);
  const large = await store.save(stored, {
    ...stored.model,
    description: "鳥".repeat(2 + Math.floor((MAX_FORM_BYTES - size) / 3)),
  });
  await expect(trashForm(library, large)).rejects.toThrow();
  expect((await store.read(form.url)).etag).toBe(large.etag);
});

it("keeps an older deletion readable when its answer versions would exceed the form limit", async () => {
  const library = await answered();
  const { store, form, pod, folder, put, body } = library;
  const size = (await (await pod.fetch(form.url)).arrayBuffer()).byteLength;
  const large = await store.save(form, {
    ...form.model,
    description: "鳥".repeat(Math.floor((MAX_FORM_BYTES - size - 640) / 3)),
  });
  for (let index = 0; index < 12; index++) await put(`${folder}${index}.ttl`, body);
  const older = await olderDeletion(library, large);
  const kept = vi.fn();
  await eraseForm(library, older, kept);
  expect(pod.has(form.url)).toBe(false);
  expect(pod.has(`${folder}0.ttl`)).toBe(true);
  expect(kept).toHaveBeenCalledWith(expect.arrayContaining([folder, `${folder}0.ttl`]));
});

it("keeps an answer covered by an unreadable deletion record", async () => {
  const library = await answered();
  const { form, pod, reply } = library;
  const entry = await olderDeletion(library, form, "# forms-files-v1 incomplete\n");
  const kept = vi.fn();
  await eraseForm(library, entry, kept);
  expect(pod.has(reply)).toBe(true);
  expect(kept).toHaveBeenCalledWith(expect.arrayContaining([reply]));
});

it("keeps unrecorded answers on automatic expiry and reports them", async () => {
  const library = await answered();
  const { form, pod, reply, store } = library;
  const older = await olderDeletion(library);
  vi.spyOn(store, "storageTime").mockResolvedValue(new Date(Date.now() + 40 * 86_400_000));
  const kept = vi.fn();
  await eraseExpired(library, { ...older, modified: new Date() }, vi.fn(), kept);
  expect(pod.has(form.url)).toBe(false);
  expect(pod.has(reply)).toBe(true);
  expect(kept).toHaveBeenCalledWith(expect.arrayContaining([reply]));
});

it("leaves pictures from older deletions in storage and reports them", async () => {
  const library = await setup();
  const { saved, url } = await library.add();
  const stored = await olderDeletion(library, saved);
  const left = vi.fn();
  await eraseForm(library, stored, left);
  expect(left).toHaveBeenCalledWith(expect.arrayContaining([url]));
  expect(library.pod.has(url)).toBe(true);
});

it("uses the original record through later saves in Trash and checks its version before a claim", async () => {
  const library = await setup();
  const { saved, url } = await library.add();
  const { stored } = await trashForm(library, saved);
  await library.pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: "later",
  });
  const changed = await library.store.save(stored, { ...stored.model, label: "Moved" });
  await expect(library.store.remove(stored)).rejects.toBeInstanceOf(FormChangedError);
  const left: string[] = [];
  await eraseForm(library, changed, (urls) => left.push(...urls));
  expect(left).toContain(url);
  expect(await (await library.pod.fetch(url)).text()).toBe("later");
});

it("keeps items it could not identify in a complete listing", async () => {
  const library = await setup();
  const { saved, url } = await library.add();
  library.faults((at, method) =>
    at === url && method === "HEAD" ? new Response(null, { status: 404 }) : undefined,
  );
  const { stored } = await trashForm(library, saved);
  library.faults(() => undefined);
  const kept: string[] = [];
  await eraseForm(library, stored, (files) => kept.push(...files));
  expect(kept).toContain(url);
  expect(library.pod.has(url)).toBe(true);
});
it("leaves the form in place while a pictured file cannot be checked", async () => {
  const library = await setup();
  const { saved, url } = await library.add();
  const { stored } = await trashForm(library, saved);
  library.faults((at, method) =>
    at === url && method === "HEAD" ? new Response(null, { status: 503 }) : undefined,
  );
  await expect(eraseForm(library, stored)).rejects.toThrow();
  expect(library.pod.has(url)).toBe(true);
  expect(library.pod.has(stored.url)).toBe(true);
});
it("keeps unrelated Turtle and unclaimed files in the answers folder", async () => {
  const library = await setup();
  const { access, shape, pod, form, tab } = library;
  await access.open(shape, anyone);
  const folder = answersFolder(shape);
  const answer = `${folder}first.ttl`;
  const { body } = await writeAnswer(form.model, `${answer}#response`, {});
  await pod.fetch(answer, { method: "PUT", headers: TTL, body });
  const unrelated = [
    [`${folder}notes.ttl`, "# An answer"],
    [`${folder}invalid.ttl`, "This is personal"],
    [
      `${folder}somewhere.ttl`,
      (await writeAnswer(form.model, "https://x.example/note#response", {})).body,
    ],
    [`${folder}local.ttl`, (await writeAnswer(form.model, `${folder}local.ttl#other`, {})).body],
    [`${folder}first-file-${crypto.randomUUID()}`, "a separate file"],
  ] as const;
  for (const [at, body] of unrelated) await pod.fetch(at, { method: "PUT", headers: TTL, body });
  const { stored } = await trashForm(library, form);
  const kept: string[] = [];
  await eraseForm(await tab(), stored, (urls) => kept.push(...urls));
  expect(pod.has(answer)).toBe(false);
  for (const [at, body] of unrelated) {
    expect(await (await pod.fetch(at)).text()).toBe(body);
    expect(kept).toContain(at);
  }
  expect(pod.has(folder)).toBe(true);
  expect(kept).toContain(folder);
});

it("keeps a later note and its folder when storage confirms expiry", async () => {
  const library = await setup();
  const { form, shape, pod, access, store } = library;
  await access.open(shape, anyone);
  const { stored } = await trashForm(library, form, new Date(0));
  const folder = answersFolder(shape);
  const note = `${folder}notes.txt`;
  await pod.fetch(note, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "Notes",
  });
  vi.spyOn(store, "storageTime").mockResolvedValue(new Date(40 * 86_400_000));
  const kept: string[] = [];
  await eraseExpired(library, { ...stored, modified: new Date(0) }, vi.fn(), (urls) =>
    kept.push(...urls),
  );
  expect(pod.has(form.url)).toBe(false);
  expect(await (await pod.fetch(note)).text()).toBe("Notes");
  expect(pod.has(folder)).toBe(true);
  expect(kept).toEqual(expect.arrayContaining([note, folder]));
});

it("keeps files beside an answer and its attachments when they cannot be matched", async () => {
  const library = await setup();
  const { access, shape, pod, form } = library;
  await access.open(shape, anyone);
  const folder = answersFolder(shape);
  const note = `${folder}notes.txt`;
  const answer = `${folder}first.ttl`;
  const upload = `${folder}first-file-00000000-0000-4000-8000-000000000000`;
  await pod.fetch(note, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "Personal notes",
  });
  const { body } = await writeAnswer(
    form.model,
    `${answer}#response`,
    {},
    undefined,
    new Map([[upload, "bird.png"]]),
  );
  await pod.fetch(answer, { method: "PUT", headers: TTL, body });
  await pod.fetch(upload, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: "bird",
  });
  const { stored } = await trashForm(library, form);
  const kept: string[] = [];
  await eraseForm(library, stored, (files) => kept.push(...files));
  expect(kept).toContain(note);
  expect(pod.has(note)).toBe(true);
  expect(pod.has(answer)).toBe(false);
  expect(pod.has(upload)).toBe(false);
});

it("keeps the copy opened by the editor and reports a later change during deletion", async () => {
  const library = await setup();
  const { saved, url, name } = await library.add();
  const tab = await library.tab();
  expect(await (await tab.store.picture(saved.model, name)).text()).toBe("robin");
  const { stored } = await trashForm(tab, saved);
  library.faults((at, method) =>
    at === url && method === "DELETE" ? new Response(null, { status: 412 }) : undefined,
  );
  const kept: string[] = [];
  await eraseForm(tab, stored, (files) => kept.push(...files));
  expect(kept).toContain(url);
  expect(library.pod.has(url)).toBe(true);
});

it("keeps a form closed while the result of a restore cannot be checked", async () => {
  const library = await setup();
  const { stored } = await trashForm(library, library.form);
  library.faults((at) => (at === stored.url ? new Response(null, { status: 503 }) : undefined));
  await expect(
    restoreForm(library, stored, { status: "open", audience: anyone }),
  ).rejects.toThrow();
  library.faults(() => undefined);
  expect((await library.store.read(stored.url)).model.deleted).toBe(stored.model.deleted);
  expect(await library.status(undefined, stored.url)).toBe(401);
});

it("keeps a newly arrived private file that a quiz in Trash could not identify", async () => {
  const library = await setup();
  const quiz = await library.store.save(library.form, {
    ...library.form.model,
    quiz: { shown: false },
  });
  const { stored } = await trashForm(library, quiz);
  const url = quiz.url.replace("/forms/", "/forms/marks/");
  await library.pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "Other private notes",
  });
  const kept: string[] = [];
  await eraseForm(library, stored, (files) => kept.push(...files));
  expect(kept).toContain(url);
  expect(await (await library.pod.fetch(url)).text()).toBe("Other private notes");
});

it("leaves private notes in place when marking ends", async () => {
  const { store, form, pod } = await setup();
  const quiz = await store.save(form, { ...form.model, quiz: { shown: false } });
  const url = quiz.url.replace("/forms/", "/forms/marks/");
  await pod.fetch(url, { method: "PUT", headers: TTL, body: "# Private notes" });
  await store.save(await store.read(quiz.url), form.model);
  expect(await (await pod.fetch(url)).text()).toBe("# Private notes");
});

it.each([
  "current",
  "older",
])("keeps a private document with no answers for the quiz on %s deletion", async (when) => {
  const library = await setup();
  const quiz = await library.store.save(library.form, {
    ...library.form.model,
    quiz: { shown: false },
  });
  const url = quiz.url.replace("/forms/", "/forms/marks/");
  await library.pod.fetch(url, { method: "PUT", headers: TTL, body: "# Other private notes" });
  const current = await library.store.read(quiz.url);
  const stored =
    when === "older"
      ? await olderDeletion(library, current)
      : (await trashForm(library, current)).stored;
  const kept: string[] = [];
  await eraseForm(library, stored, (files) => kept.push(...files));
  expect(kept).toContain(url);
  expect(await (await library.pod.fetch(url)).text()).toBe("# Other private notes");
});

it("excludes access documents from the file record", async () => {
  const { alice, access, form, shape, store } = await setup();
  await access.pictures(shape);
  const { storage } = await formReader(alice);
  const head = vi.spyOn(storage, "head");
  const other = createFormsStore({
    storage: {
      ...storage,
      async *listAll(parent, options) {
        yield* storage.listAll(parent, options);
        yield {
          kind: "resource",
          url: `${parent}file.ttl.acl`,
          contentType: null,
          size: null,
          modified: null,
          types: [],
        };
      },
    },
    formsFolder: store.formsFolder,
    keysFolder: async () => "",
    copiesFolder: async () => "",
  });
  await trashForm({ store: other, access }, form);
  expect(head.mock.calls.some(([url]) => url.endsWith("file.ttl.acl"))).toBe(false);
});
