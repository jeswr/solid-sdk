// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom

import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerTexts, toValues } from "../src/apps/forms/lib/answers";
import {
  type Audience,
  createFormAccess,
  FormAccessError,
} from "../src/apps/forms/lib/data/access";
import { type FillError, isOwnForm, openForm, sendAnswer } from "../src/apps/forms/lib/data/fill";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import {
  eraseExpired,
  eraseForm,
  hasExpired,
  restoreForm,
  trashForm,
} from "../src/apps/forms/lib/data/remove";
import {
  ANSWERS_PER_PAGE,
  createFormsStore,
  discard,
  FormChangedError,
  listedArrivals,
  MAX_ANSWER_BYTES,
  readingModel,
  type StoredForm,
  TooManyAnswersError,
  writeAnswer,
} from "../src/apps/forms/lib/data/store";
import { answersFolder, formDocument } from "../src/apps/forms/lib/form-url";
import {
  addQuestion,
  addSection,
  asked,
  changeType,
  type FormModel,
  type FormValues,
  newQuestion,
  replaceQuestion,
  unfinished,
} from "../src/apps/forms/lib/questions";
import { buildForm, templates } from "../src/apps/forms/lib/templates";
import { openDraft } from "../src/apps/forms/state/autosave";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { ALICE, BOB, createWacPod, HOST, ROOT } from "./forms-pod";

/** The web address checks look names up in Node; the example hosts here have no address. */
beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
const anyone: Audience = { kind: "anyone" };
const TTL = { "content-type": "text/turtle" };
afterEach(() => vi.restoreAllMocks());

async function setup() {
  const wac = createWacPod();
  await wac.ready;
  const alice = wac.session();
  const library = await openForms(alice);
  const make = (label = "Tea") =>
    library.store.create(
      buildForm("https://x.example/new.ttl#form", { label }, [
        ["text", "Name", { minCount: 1 }],
        [
          "choices",
          "When?",
          {
            options: [
              { value: "Morning", termType: "Literal" },
              { value: "Evening", termType: "Literal" },
            ],
          },
        ],
        ["integer", "How many?", { minInclusive: 1, maxInclusive: 4 }],
      ]),
    );
  /** Someone with no account: only what the web itself would let them do. */
  const visitor = {
    ...alice,
    webId: "",
    storageUrl: "https://none.example/",
    fetch: async () => {
      throw new Error("no account");
    },
  } as unknown as PodSession;
  const bob = wac.session(BOB, "https://bob.example/");
  return { ...wac, ...library, alice, bob, visitor, make };
}
const values = (form: FormModel, name = "Robin"): FormValues => {
  const [who, when, many] = asked(form).map((field) => field.key) as [string, string, string];
  return toValues(form, { [who]: name, [when]: ["Morning"], [many]: "2" });
};
const firstOf = (form: FormModel) => asked(form)[0]?.key as string;

describe("keeping forms", () => {
  it("reads the answers of a long form, and of one with a question named like own words", async () => {
    const { store, pod } = await setup();
    const long = buildForm(
      "https://x.example/new.ttl#form",
      { label: "Long" },
      Array.from({ length: 200 }, (_, at) => ["text", `Question ${at}`] as const),
    );
    const [size, own] = [newQuestion("size", "choice"), newQuestion("size-other", "text")];
    const named = { ...long, fields: [size, { ...own, label: "Which other?" }] };
    const count = { ...long, fields: [{ ...newQuestion("n", "integer"), label: "How many?" }] };
    for (const form of [long, named, count]) {
      const made = await store.create(form);
      const last = asked(made.model).at(-1)?.key as string;
      const url = `${answersFolder(made.model.shape)}one.ttl`;
      const { body } = await writeAnswer(made.model, `${url}#it`, {
        [last]: form === count ? 3 : "Ash",
      });
      await pod.fetch(url, { method: "PUT", headers: TTL, body });
      const { answers } = await store.answers(made.model);
      expect(answers[0]?.values[last]).toEqual([form === count ? 3 : "Ash"]);
    }
  });
  it("keeps every template as written, in a folder only the owner can open", async () => {
    const { store, as } = await setup();
    for (const template of templates) {
      const { model } = await store.create(template.build("https://x.example/new.ttl#form"));
      const again = await store.read(formDocument(model.shape));
      expect(again.model).toEqual(model);
      expect(asked(model).length).toBeGreaterThan(0);
      for (const who of [undefined, BOB])
        expect((await as(who)(formDocument(model.shape))).status).toBe(who ? 403 : 401);
    }
    expect((await store.list()).forms).toHaveLength(templates.length);
    expect((await as()(store.formsFolder)).status).toBe(401);
  });
  it("keeps own answers, conditions, the thank-you message and the last day in the form itself", async () => {
    const { store, access, as } = await setup();
    const rsvp = templates.find(({ id }) => id === "rsvp") ?? templates[0];
    if (!rsvp) throw new Error("No template");
    const made = await store.create(rsvp.build("https://x.example/new.ttl#form"));
    const travelling = addSection(made.model, "travel");
    const travel = { ...newQuestion("bus", "text"), group: travelling.groups[1]?.iri as string };
    const model = {
      ...addQuestion(travelling, { ...travel, name: travel.key, label: "Which bus?" }),
      thanks: "See you there",
      closes: "2099-05-01",
    };
    const saved = await store.save(made, model);
    expect(saved.model).toEqual(model);
    expect(saved.model.groups[0]?.when?.answers).toEqual(["Yes", "Not sure yet"]);
    // Everyone who may answer gets all of it with the form, and it stays a shape other tools read.
    await access.open(model.shape, anyone);
    const body = await (await as()(formDocument(model.shape))).text();
    expect(body).toContain("NodeShape");
    const [coming, name, , food] = asked(model) as [
      FormModel["fields"][number],
      FormModel["fields"][number],
      unknown,
      FormModel["fields"][number],
    ];
    const inputs = {
      [coming.key]: "Yes",
      [name.key]: "Ash",
      [food.key]: ["Nuts", "Other"],
      [`${food.key}-other`]: "Celery",
    };
    const given = toValues(model, inputs);
    const url = `${answersFolder(model.shape)}one.ttl`;
    const { body: answer } = await writeAnswer(model, `${url}#it`, given);
    await as()(answersFolder(model.shape), {
      method: "POST",
      headers: { ...TTL, slug: "one.ttl" },
      body: answer.replaceAll(`${url}#it`, "#it"),
    });
    const { answers, unreadable } = await store.answers(model);
    expect(unreadable).toEqual([]);
    expect(answerTexts(food, answers[0]?.values ?? {})).toEqual(["Nuts", "Celery"]);
    expect(await store.arrivals(model)).toEqual([answers[0]?.sent]);
    // The words stay readable when the question no longer offers "Other", or becomes another kind.
    const { other: _other, ...closed } = food;
    for (const now of [closed, changeType(closed, "text")]) {
      const received = await store.answers(replaceQuestion(model, now));
      expect(answerTexts(now, received.answers[0]?.values ?? {})).toEqual(["Nuts", "Celery"]);
    }
  });
  it("never shows a question's own id in place of the words it still lacks", async () => {
    const { store } = await setup();
    const blank = templates.find(({ id }) => id === "blank") ?? templates[0];
    if (!blank) throw new Error("No template");
    const { model } = await store.create(blank.build("https://x.example/new.ttl#form"));
    expect(asked(model)[0]).not.toHaveProperty("label");
    expect(unfinished(model)).toHaveLength(1);
  });
  it("opens once for a session, and again after a failure", async () => {
    const wac = createWacPod();
    await wac.ready;
    let broken = true;
    const session = {
      ...wac.session(),
      fetch: (async (input, init) =>
        broken ? new Response(null, { status: 503 }) : wac.as(ALICE)(input, init)) as typeof fetch,
    } as PodSession;
    await expect(openForms(session)).rejects.toThrow("Couldn't prepare the forms folder");
    broken = false;
    await vi.waitFor(async () => expect(await openForms(session)).toBe(await openForms(session)));
  });
  it("skips files that are not forms, but fails when the storage can't be read", async () => {
    const { store, make, pod, alice } = await setup();
    await make();
    await pod.fetch(`${store.formsFolder}note.ttl`, {
      method: "PUT",
      headers: TTL,
      body: "<#a> <#b> <#c> .",
    });
    await pod.fetch(`${store.formsFolder}broken.ttl`, {
      method: "PUT",
      headers: TTL,
      body: "not turtle",
    });
    const { forms, skipped } = await store.list();
    expect(forms).toHaveLength(1);
    expect(forms[0]?.modified).toBeInstanceOf(Date);
    expect(skipped.sort()).toEqual([
      `${store.formsFolder}broken.ttl`,
      `${store.formsFolder}note.ttl`,
    ]);
    const down = {
      ...alice,
      fetch: (async (input, init) =>
        String(input).endsWith("note.ttl")
          ? new Response(null, { status: 401 })
          : alice.fetch(input, init)) as typeof fetch,
    } as PodSession;
    await expect((await openForms(down)).store.list()).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
  it("saves changes and reads them back", async () => {
    const { store, make } = await setup();
    const first = await make();
    const saved = await store.save(first, { ...first.model, label: "Coffee" });
    expect((await store.read(first.url)).model.label).toBe("Coffee");
    expect(saved.etag).not.toBe(first.etag);
    await store.save(saved, { ...saved.model, label: "Cake" }, true);
    expect((await store.read(first.url)).model.label).toBe("Cake");
  });
  it("never saves over a change made somewhere else", async () => {
    const { store, make, alice } = await setup();
    const first = await make();
    const other = (await openForms({ ...alice, fetch: (i, n) => alice.fetch(i, n) } as PodSession))
      .store;
    await other.save(first, { ...first.model, label: "Theirs" });
    const clash = await store
      .save(first, { ...first.model, label: "Mine" })
      .catch((error) => error);
    expect(clash).toBeInstanceOf(FormChangedError);
    expect(clash.latest.model.label).toBe("Theirs");
    expect((await store.read(first.url)).model.label).toBe("Theirs");
    // The same change made in both places is not a clash.
    expect((await store.save(first, { ...first.model, label: "Theirs" })).model.label).toBe(
      "Theirs",
    );
  });
  it("carries on after its own save, whose reply was lost", async () => {
    const { alice, make } = await setup();
    let lose = false;
    const flaky = {
      ...alice,
      fetch: (async (input, init) => {
        const response = await alice.fetch(input, init);
        if (lose && init?.method === "PUT") {
          lose = false;
          throw new TypeError("connection lost");
        }
        return response;
      }) as typeof fetch,
    } as PodSession;
    const first = await make();
    const { store } = await openForms(flaky);
    lose = true;
    await expect(store.save(first, { ...first.model, label: "One" })).rejects.toMatchObject({
      code: "network",
    });
    expect((await store.save(first, { ...first.model, label: "Two" })).model.label).toBe("Two");
  });
  it("refuses to save a form it has no version of, or that came back different", async () => {
    const { store, make, alice } = await setup();
    const first = await make();
    await expect(store.save({ ...first, etag: null }, first.model)).rejects.toThrow("no version");
    let swap: string | undefined;
    const odd = {
      ...alice,
      fetch: (async (input, init) => {
        const response = await alice.fetch(input, init);
        return swap && (init?.method ?? "GET") === "GET" && String(input) === first.url
          ? new Response((await response.text()).replaceAll(swap, "Swapped"), response)
          : response;
      }) as typeof fetch,
    } as PodSession;
    swap = "Other";
    const { store: watched } = await openForms(odd);
    await expect(watched.save(first, { ...first.model, label: "Other" })).rejects.toBeInstanceOf(
      FormChangedError,
    );
    swap = "Tea";
    const { url: _url, ...rest } = first;
    const always = {
      ...odd,
      fetch: (async (input, init) => {
        const response = await alice.fetch(input, init);
        return (init?.method ?? "GET") === "GET" && String(input).endsWith(".ttl")
          ? new Response((await response.text()).replaceAll("Tea", "Swapped"), response)
          : response;
      }) as typeof fetch,
    } as PodSession;
    await expect((await openForms(always)).store.create(rest.model)).rejects.toThrow(
      "not saved as it was written",
    );
  });
  it("checks whether a form was made when the reply was lost", async () => {
    const { alice, make } = await setup();
    const first = await make();
    let status: number | undefined;
    const flaky = {
      ...alice,
      fetch: (async (input, init) => {
        const making =
          init?.method === "POST" || (init?.method === "PUT" && String(input).endsWith(".ttl"));
        if (making && status === 507) return new Response(null, { status });
        const response = await alice.fetch(input, init);
        return making && status ? new Response(null, { status }) : response;
      }) as typeof fetch,
    } as PodSession;
    const { store } = await openForms(flaky);
    status = 502;
    expect((await store.create({ ...first.model, label: "Lost reply" })).model.label).toBe(
      "Lost reply",
    );
    status = 507;
    await expect(store.create(first.model)).rejects.toThrow();
  });
  it("saves a very large form while the page stays, as browsers refuse it on the way out", async () => {
    const { store, make, requests } = await setup();
    const first = await make();
    requests.length = 0;
    const small = await store.save(first, { ...first.model, label: "Small" }, true);
    await store.save(small, { ...small.model, description: "x".repeat(70_000) }, true);
    const puts = requests
      .filter(({ method }) => method === "PUT")
      .map(({ init }) => init.keepalive);
    expect(puts).toEqual([true, false]);
  });
  it("keeps the last words when a form is reopened during a slow save", async () => {
    const { alice, make } = await setup();
    const first = await make();
    let hold: Promise<void> | undefined;
    const slow = {
      ...alice,
      fetch: (async (input, init) => {
        if (init?.method === "PUT") await hold;
        return alice.fetch(input, init);
      }) as typeof fetch,
    } as PodSession;
    const { store } = await openForms(slow);
    let release = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    const draft = openDraft(store, first, () => {});
    draft.change({ ...first.model, description: "The last words" });
    const saving = draft.flush();
    // Back to the list and in again, where the form is still the one last saved.
    const saved = vi.fn();
    const again = openDraft(store, first, saved);
    expect(again.getState().model.description).toBe("The last words");
    again.change({ ...again.getState().model, label: "New title" });
    release();
    await saving;
    await again.flush();
    expect((await store.read(first.url)).model).toMatchObject({
      label: "New title",
      description: "The last words",
    });
    expect(saved).toHaveBeenCalled();
    // A saved form that has moved on since is opened as it is now.
    const elsewhere = { ...first, etag: "newer", model: { ...first.model, label: "Elsewhere" } };
    expect(openDraft(store, elsewhere, saved).getState().model.label).toBe("Elsewhere");
  });
  it("never takes an older save of its own for one whose reply was lost", async () => {
    const { store, make } = await setup();
    const first = await make();
    await store.save(first, { ...first.model, label: "Saved" });
    // `first` is out of date, as a list read before that save would be.
    await expect(store.save(first, { ...first.model, label: "Stale" })).rejects.toBeInstanceOf(
      FormChangedError,
    );
    expect((await store.read(first.url)).model.label).toBe("Saved");
  });
  it("deletes a form with its answers, and nothing else", async () => {
    const { store, access, make, visitor, pod } = await setup();
    const [gone, kept] = [await make("Gone"), await make("Kept")];
    for (const form of [gone, kept]) {
      await access.open(form.model.shape, anyone);
      await sendAnswer(form.model, values(form.model), {
        id: "one",
        route: "visitor",
        session: visitor,
      });
    }
    await access.close(gone.model.shape);
    await store.remove(gone);
    expect(pod.has(gone.url)).toBe(false);
    expect(pod.has(answersFolder(gone.model.shape))).toBe(false);
    expect((await store.answers(kept.model)).answers).toHaveLength(1);
    await store.remove(gone);
    const odd: StoredForm = {
      ...kept,
      url: `${store.formsFolder}no.ttl`,
      model: { ...kept.model, shape: `${ROOT}x` },
    };
    await store.remove(odd);
    expect((await store.answers(kept.model)).answers).toHaveLength(1);
  });
});

describe("deleting a form", () => {
  const kinds = [
    { status: "open", audience: anyone },
    { status: "closed" },
    "unknown",
    undefined,
  ] as const;
  it("keeps it in the trash with its answers, open to nobody, and brings it back as it was", async () => {
    const { store, access, make, as, visitor } = await setup();
    const form = await make();
    const library = { store, access };
    const { model } = form;
    await access.open(model.shape, anyone);
    await sendAnswer(model, values(model), { id: "one", route: "visitor", session: visitor });
    for (const was of kinds) {
      await access.open(model.shape, anyone);
      const moved = await trashForm(library, form, new Date("2026-12-24T10:00:00Z"));
      const { deleted } = moved.stored.model;
      expect(deleted).toBe("2026-12-24T10:00:00.000Z");
      expect(moved.was).toEqual({ status: "open", audience: anyone });
      expect((await as()(form.url)).status).toBe(401);
      expect((await store.read(form.url)).model).toEqual({ ...model, deleted });
      const back = await restoreForm(library, await store.read(form.url), was);
      expect(back.stored.model).toEqual(model);
      const open = typeof was === "object" && was.status === "open";
      expect(back.access).toMatchObject({ status: open ? "open" : "closed" });
      expect((await as()(form.url)).status).toBe(open ? 200 : 401);
      expect((await store.answers(model)).answers).toHaveLength(1);
    }
  });
  it("keeps words saved in another tab since the list was read", async () => {
    const { store, access, make } = await setup();
    const form = await make();
    await store.save(form, { ...form.model, label: "Newer" });
    const { stored } = await trashForm({ store, access }, form);
    expect(stored.model.label).toBe("Newer");
    const back = await restoreForm({ store, access }, form);
    expect(back.stored.model).toEqual({ ...form.model, label: "Newer" });
  });
  it("comes back closed, and says so, when it can't be opened again", async () => {
    const { store, access, make } = await setup();
    const form = await make();
    const was = { status: "open", audience: anyone } as const;
    const open = vi.fn().mockRejectedValue(new Error("offline"));
    const { stored } = await trashForm({ store, access }, form);
    const back = await restoreForm({ store, access: { ...access, open } }, stored, was);
    expect(back.access).toMatchObject({ status: "closed" });
    const read = vi.fn().mockRejectedValue(new Error("offline"));
    const again = await restoreForm({ store, access: { ...access, open, read } }, stored, was);
    expect(again.access).toBe("unknown");
  });
  it("opens a form again when it couldn't be put in the trash, and only then", async () => {
    // The form was marked as deleted but the reply was lost, and it was opened again all the same.
    const { store, access, make } = await setup();
    const form = await make();
    const status = async () => (await access.read(form.model.shape)).status;
    await access.open(form.model.shape, anyone);
    const lost = new Error("offline");
    const save = vi.fn().mockRejectedValue(lost);
    await expect(trashForm({ store: { ...store, save }, access }, form)).rejects.toThrow(lost);
    expect(await status()).toBe("open");
    expect((await store.read(form.url)).model.deleted).toBeUndefined();

    const read = vi.fn().mockRejectedValue(lost);
    await expect(trashForm({ store: { ...store, save, read }, access }, form)).rejects.toThrow(
      lost,
    );
    expect(await status()).toBe("closed");

    await access.open(form.model.shape, anyone);
    save.mockImplementation(async (...args: Parameters<typeof store.save>) => {
      await store.save(...args);
      throw lost;
    });
    const moved = await trashForm({ store: { ...store, save }, access }, form);
    expect(moved.stored.model.deleted).toBeDefined();
    expect(await status()).toBe("closed");
  });
  it("is over after 30 days, by this device's clock and by the storage's", () => {
    const model = {
      ...buildForm(`${ROOT}forms/a.ttl#form`, { label: "Old" }, []),
      deleted: "2026-12-01T10:00:00.000Z",
    };
    const modified = new Date(model.deleted);
    const [before, after] = [new Date("2026-12-31T09:59:59Z"), new Date("2026-12-31T10:00:00Z")];
    expect(hasExpired({ model, modified }, before)).toBe(false);
    expect(hasExpired({ model, modified }, after)).toBe(true);
    expect(hasExpired({ model, modified: new Date("2026-12-20T10:00:00Z") }, after)).toBe(false);
    expect(hasExpired({ model, modified: null }, after)).toBe(false);
    const { deleted: _deleted, ...kept } = model;
    expect(hasExpired({ model: kept, modified }, after)).toBe(false);
  });
  it("goes for good with its answers, once nobody can answer, unless it was restored", async () => {
    const { store, access, make, pod } = await setup();
    const form = await make();
    const steps: string[] = [];
    const watched = {
      store: {
        ...store,
        remove: async (gone: StoredForm) => {
          steps.push("remove");
          await store.remove(gone);
        },
      },
      access: {
        ...access,
        close: async (shape: string) => {
          steps.push("close");
          await access.close(shape);
        },
      },
    };
    const { stored } = await trashForm({ store, access }, form);
    await restoreForm({ store, access }, stored, { status: "open", audience: anyone });
    expect((await eraseForm(watched, stored))?.model).toEqual(form.model);
    expect(steps).toEqual([]);
    const again = (await trashForm({ store, access }, form)).stored;
    expect(await eraseForm(watched, again)).toBeUndefined();
    expect(steps).toEqual(["close", "remove"]);
    expect(pod.has(form.url)).toBe(false);
    expect(pod.has(answersFolder(form.model.shape))).toBe(false);
    // Another tab got there first.
    expect(await eraseForm(watched, again)).toBeUndefined();
    const read = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(eraseForm({ store: { ...store, read }, access }, again)).rejects.toThrow(
      "offline",
    );
  });
  it("goes by itself only when the storage says that its time is over", async () => {
    // The device's clock alone used to decide. One that is a month ahead emptied the trash.
    const { store, access, make, pod } = await setup();
    const form = await make();
    await make("Another");
    const old = new Date(Date.now() - 31 * 86_400_000);
    const { stored } = await trashForm({ store, access }, form, old);
    const at = (now: Date | null) => ({
      store: { ...store, storageTime: async () => now },
      access,
    });
    const listed = { ...stored, modified: old };
    const going = vi.fn();
    const late = new Date();
    for (const now of [null, new Date(old.getTime() + 29 * 86_400_000)])
      expect(await eraseExpired(at(now), listed, going)).toMatchObject({ url: form.url });
    // Restored since the list was read.
    await restoreForm({ store, access }, stored);
    expect((await eraseExpired(at(late), listed, going))?.model).toEqual(form.model);
    expect(going).not.toHaveBeenCalled();
    await trashForm({ store, access }, form, old);
    // It is taken off the screen while it can still be read, never after.
    going.mockImplementation(() => expect(pod.has(form.url)).toBe(true));
    expect(await eraseExpired({ store, access }, listed, going)).toBeUndefined();
    expect(going).toHaveBeenCalledOnce();
    expect(pod.has(form.url)).toBe(false);
  });
  it("stops when the form can't be closed, unless it could never have been open", async () => {
    const { store, access, make } = await setup();
    const form = await make();
    const failing = (problem: "stuck-open" | "unsupported") => ({
      store,
      access: {
        ...access,
        close: async () => {
          throw new FormAccessError(problem);
        },
      },
    });
    await expect(trashForm(failing("stuck-open"), form)).rejects.toThrow("couldn't close");
    expect((await store.read(form.url)).model).toEqual(form.model);
    const { stored } = await trashForm(failing("unsupported"), form);
    await expect(eraseForm(failing("stuck-open"), stored)).rejects.toThrow("couldn't close");
    await eraseForm(failing("unsupported"), stored);
    await expect(store.read(form.url)).rejects.toMatchObject({ code: "not-found" });
    const odd = await make();
    const elsewhere = { ...odd, model: { ...odd.model, shape: `${ROOT}x`, deleted: "2026" } };
    const read = async () => elsewhere;
    const remove = vi.fn(async () => {});
    await eraseForm({ ...failing("stuck-open"), store: { ...store, read, remove } }, elsewhere);
    expect(remove).toHaveBeenCalledWith(elsewhere);
  });
});

describe("opening a form for answers", () => {
  it("lets anyone add an answer and nothing more", async () => {
    const { store, access, make, as, visitor, bob } = await setup();
    const [form, other] = [await make(), await make("Private")];
    const { shape } = form.model;
    expect(await access.read(shape)).toEqual({ status: "closed", unopened: true });
    expect(await access.open(shape, anyone)).toEqual({ status: "open", audience: anyone });
    // Checking leaves nothing behind.
    expect(await store.count(form.model)).toBe(0);
    await sendAnswer(form.model, values(form.model), {
      id: "one",
      route: "visitor",
      session: visitor,
    });
    await sendAnswer(form.model, values(form.model, "Bob"), {
      id: "two",
      route: "visitor",
      session: bob,
      sender: BOB,
    });

    const folder = answersFolder(shape);
    const { answers, unreadable, pages, total } = await store.answers(form.model);
    expect({ unreadable, pages, total }).toEqual({ unreadable: [], pages: 1, total: 2 });
    expect(
      answers.map(({ sender, values: given }) => [sender, given[firstOf(form.model)]]).sort(),
    ).toEqual(
      [
        [BOB, ["Bob"]],
        [undefined, ["Robin"]],
      ].sort(),
    );
    const sent = answers[0]?.urls[0] as string;
    for (const who of [undefined, BOB]) {
      const status = async (url: string, method = "GET") =>
        (
          await as(who)(url, {
            method,
            headers: TTL,
            ...(method === "PUT" || method === "POST" ? { body: "" } : {}),
          })
        ).status;
      const refused = who ? 403 : 401;
      expect(await status(formDocument(shape))).toBe(200);
      for (const [url, method] of [
        [folder, "GET"],
        [folder, "HEAD"],
        [folder, "DELETE"],
        [sent, "GET"],
        [sent, "HEAD"],
        [sent, "PUT"],
        [sent, "DELETE"],
        [`${folder}chosen.ttl`, "PUT"],
        [`${folder}.acl`, "GET"],
        [formDocument(shape), "PUT"],
        [formDocument(shape), "DELETE"],
        [`${formDocument(shape)}.acl`, "GET"],
        [store.formsFolder, "GET"],
        [store.formsFolder, "POST"],
        [other.url, "GET"],
        [`${ROOT}forms/responses/`, "POST"],
      ] as const)
        expect(await status(url, method), `${who} ${method} ${url}`).toBe(refused);
    }
  });
  it("opens to the people named, or to anyone signed in, and changes from one to the other", async () => {
    const { access, make, as, visitor, bob, session } = await setup();
    const { model } = await make();
    const carol = session("https://carol.example/#me", "https://carol.example/");
    const send = (who: PodSession, route: "visitor" | "account") =>
      sendAnswer(model, values(model), { id: "a", route, session: who }).then(
        () => "sent",
        (error: FillError) => error.problem,
      );
    const named: Audience = { kind: "people", webIds: [BOB] };
    expect(await access.open(model.shape, named)).toEqual({ status: "open", audience: named });
    expect([
      await send(bob, "account"),
      await send(carol, "account"),
      await send(visitor, "visitor"),
    ]).toEqual(["sent", "not-allowed", "not-allowed"]);
    expect((await as(BOB)(answersFolder(model.shape))).status).toBe(403);
    await access.open(model.shape, { kind: "signed-in" });
    expect([await send(carol, "account"), await send(visitor, "visitor")]).toEqual([
      "sent",
      "not-allowed",
    ]);
    // Narrowing takes away what the wider audience had.
    await access.open(model.shape, anyone);
    await access.open(model.shape, named);
    expect([
      await send(bob, "account"),
      await send(carol, "account"),
      await send(visitor, "visitor"),
    ]).toEqual(["sent", "not-allowed", "not-allowed"]);
    expect((await as()(formDocument(model.shape))).status).toBe(401);
  });
  it("closes again, for everyone, and keeps the answers", async () => {
    const { store, access, make, as, bob, visitor } = await setup();
    const { model } = await make();
    await access.open(model.shape, anyone);
    await sendAnswer(model, values(model), { id: "one", route: "visitor", session: visitor });
    await access.close(model.shape);
    expect(await access.read(model.shape)).toEqual({ status: "closed" });
    await expect(
      sendAnswer(model, values(model), { id: "x", route: "visitor", session: visitor }),
    ).rejects.toMatchObject({
      problem: "not-allowed",
    });
    await expect(
      sendAnswer(model, values(model), { id: "x", route: "account", session: bob }),
    ).rejects.toMatchObject({
      problem: "not-allowed",
    });
    expect((await as()(formDocument(model.shape))).status).toBe(401);
    expect((await store.answers(model)).answers).toHaveLength(1);
    // A form that was never opened can be closed too.
    const other = await make();
    await access.close(other.model.shape);
    expect(await store.count(other.model)).toBe(0);
  });
  it("leaves sharing it did not set up alone until the owner makes the form private", async () => {
    const { access, make, pod, as, store } = await setup();
    const { model } = await make();
    const folder = answersFolder(model.shape);
    await access.open(model.shape, anyone);
    const rules = await (await pod.fetch(`${folder}.acl`)).text();
    const write = async (url: string, body: string) =>
      pod.fetch(`${url}.acl`, { method: "PUT", headers: TTL, body });
    const custom = async () => {
      expect(await access.read(model.shape)).toEqual({ status: "custom" });
      await expect(access.open(model.shape, anyone)).rejects.toMatchObject({ problem: "custom" });
    };
    // Someone may read the folder; what is inside can be read; the two audiences differ.
    const owner = `<#o> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${folder}>; acl:default <${folder}>; acl:mode acl:Read, acl:Write, acl:Control.`;
    const prefix =
      "@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>. ";
    await write(
      folder,
      `${prefix}${owner}<#p> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${folder}>; acl:mode acl:Read, acl:Append.`,
    );
    await custom();
    await write(
      folder,
      `${prefix}${owner}<#p> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${folder}>; acl:default <${folder}>; acl:mode acl:Append.`,
    );
    await custom();
    await write(
      folder,
      `${prefix}${owner}<#p> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <${folder}>; acl:mode acl:Append.`,
    );
    await custom();
    await write(folder, rules);
    expect(await access.read(model.shape)).toMatchObject({ status: "open" });
    // A mix of audiences that this app does not offer.
    const both = (url: string, mode: string) =>
      `${prefix}<#o> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${url}>; acl:default <${url}>; acl:mode acl:Read, acl:Write, acl:Control. <#p> a acl:Authorization; acl:agentClass acl:AuthenticatedAgent; acl:agent <${BOB}>; acl:accessTo <${url}>; acl:mode acl:${mode}.`;
    await write(folder, both(folder, "Append"));
    await write(
      formDocument(model.shape),
      both(formDocument(model.shape), "Read").replace(/acl:default <[^>]*>; /, ""),
    );
    await custom();
    await access.close(model.shape);
    expect(await access.read(model.shape)).toEqual({ status: "closed" });
    expect((await as(BOB)(store.formsFolder)).status).toBe(403);
    expect((await as(BOB)(folder, { method: "POST", headers: TTL, body: "" })).status).toBe(403);
  });

  /** A storage that answers some requests from visitors differently from the rules it was given. */
  async function against(answer: (url: string, method: string) => Response | undefined) {
    const ready = await setup();
    const form = await ready.make();
    const session = {
      ...ready.alice,
      fetch: (i: string, n?: RequestInit) => ready.alice.fetch(i, n),
      publicFetch: (async (input, init) =>
        answer(String(input), init?.method ?? "GET") ?? ready.as()(input, init)) as typeof fetch,
    } as PodSession;
    const { access } = await openForms(session);
    return { ...ready, access, form, shape: form.model.shape };
  }
  it.each([
    [
      "shows the folder to visitors",
      (url: string, method: string) => url.endsWith("-answers/") && method === "GET",
    ],
    [
      "shows an answer to visitors",
      (url: string, method: string) => url.includes("-answers/check-") && method === "GET",
    ],
  ])("closes the form again when the storage %s", async (_name, leaks) => {
    const { access, shape, as, store, form } = await against((url, method) =>
      leaks(url, method) ? new Response("leak") : undefined,
    );
    await expect(access.open(shape, anyone)).rejects.toMatchObject({ problem: "not-private" });
    expect(await access.read(shape)).toEqual({ status: "closed" });
    expect((await as()(formDocument(shape))).status).toBe(401);
    expect(await store.count(form.model)).toBe(0);
  });
  it("closes the form again when visitors can't really use it", async () => {
    for (const refuse of [
      (url: string, method: string) => url.endsWith(".ttl") && method === "GET",
      (_url: string, method: string) => method === "POST",
    ]) {
      const { access, shape } = await against((url, method) =>
        refuse(url, method) ? new Response(null, { status: 403 }) : undefined,
      );
      await expect(access.open(shape, anyone)).rejects.toMatchObject({ problem: "not-private" });
      expect(await access.read(shape)).toEqual({ status: "closed" });
    }
  });
  it("says so when a form that must not stay open can't be closed", async () => {
    const { alice, make, as } = await setup();
    const { model } = await make();
    let refuse = false;
    const session = {
      ...alice,
      fetch: (async (input, init) =>
        refuse && String(input).endsWith(".acl") && init?.method === "PUT"
          ? new Response(null, { status: 500 })
          : alice.fetch(input, init)) as typeof fetch,
      publicFetch: (async (input, init) => {
        // The check fails, and from then on nothing about access can be changed.
        refuse = true;
        return as()(input, { ...init, method: "OPTIONS" });
      }) as typeof fetch,
    } as PodSession;
    const { access } = await openForms(session);
    await expect(access.open(model.shape, anyone)).rejects.toMatchObject({ problem: "stuck-open" });
    await expect(access.close(model.shape)).rejects.toMatchObject({ problem: "stuck-open" });
    await expect(access.open(model.shape, anyone)).rejects.toMatchObject({ problem: "failed" });
  });
  it("says so when who can answer can't be read, or closing did not take", async () => {
    const { alice, make } = await setup();
    const { model } = await make();
    let mode: "down" | "deaf" | undefined;
    const open = await (async () => {
      const session = {
        ...alice,
        fetch: (async (input, init) => {
          if (mode === "down" && String(input).endsWith(".ttl")) throw new TypeError("offline");
          return alice.fetch(input, init);
        }) as typeof fetch,
      } as PodSession;
      return openForms(session);
    })();
    mode = "down";
    await expect(open.access.read(model.shape)).rejects.toMatchObject({ problem: "unknown" });
    await expect(open.access.close(model.shape)).rejects.toBeInstanceOf(FormAccessError);
  });
  it("refuses a storage whose access rules can't let people only add", async () => {
    const { alice, make, pod } = await setup();
    const { model } = await make();
    const acp = "http://www.w3.org/ns/solid/acp#";
    let changed = false;
    const other = {
      ...alice,
      fetch: (async (input, init) => {
        const url = String(input);
        if (!changed || !url.endsWith(".acl")) return alice.fetch(input, init);
        const about = url.slice(0, -4);
        return new Response(
          `<> a <${acp}AccessControlResource>; <${acp}resource> <${about}>; <${acp}accessControl> <#c>; <${acp}memberAccessControl> <#c>.
           <#c> a <${acp}AccessControl>; <${acp}apply> <#p>.
           <#p> a <${acp}Policy>; <${acp}allow> <http://www.w3.org/ns/auth/acl#Read>; <${acp}anyOf> <#m>.
           <#m> a <${acp}Matcher>; <${acp}agent> <${ALICE}>.`,
          { headers: { ...TTL, etag: '"1"' } },
        );
      }) as typeof fetch,
    } as PodSession;
    const { access } = await openForms(other);
    changed = true;
    await expect(access.read(model.shape)).rejects.toMatchObject({ problem: "unsupported" });
    await expect(access.open(model.shape, anyone)).rejects.toMatchObject({
      problem: "unsupported",
    });
    expect(pod.has(answersFolder(model.shape))).toBe(false);
    const lws = createFormAccess({ protocol: "lws" } as never, alice);
    await expect(lws.open(model.shape, anyone)).rejects.toMatchObject({ problem: "unsupported" });
  });
  it("tidies up its own check wherever a storage says it put it", async () => {
    for (const location of ["https://evil.example/x.ttl", undefined]) {
      const { alice, make, as, store } = await setup();
      const form = await make();
      const session = {
        ...alice,
        fetch: (i: string, n?: RequestInit) => alice.fetch(i, n),
        publicFetch: (async (input, init) => {
          const response = await as()(input, init);
          if (init?.method !== "POST") return response;
          return new Response(null, { status: 201, headers: location ? { location } : {} });
        }) as typeof fetch,
      } as PodSession;
      const { access } = await openForms(session);
      expect((await access.open(form.model.shape, anyone)).status).toBe("open");
      expect(await store.count(form.model)).toBe(0);
    }
  });
  it("keeps a real answer named in a reply to the access check", async () => {
    const { alice, make, as, store, pod, access } = await setup();
    const form = await make();
    const { model } = form;
    await access.open(model.shape, anyone);
    const location = `${answersFolder(model.shape)}one.ttl`;
    const { body } = await writeAnswer(model, `${location}#it`, values(model));
    await pod.fetch(location, { method: "PUT", headers: TTL, body });
    await access.close(model.shape);
    const session = {
      ...alice,
      fetch: (i: string, n?: RequestInit) => alice.fetch(i, n),
      publicFetch: (async (input, init) => {
        const response = await as()(input, init);
        if (init?.method !== "POST") return response;
        return new Response(null, { status: 201, headers: { location } });
      }) as typeof fetch,
    } as PodSession;
    const again = await openForms(session);
    expect((await again.access.open(model.shape, anyone)).status).toBe("open");
    expect(await (await pod.fetch(location)).text()).toBe(body);
    expect((await store.answers(model)).answers).toHaveLength(1);
    expect(await store.count(model)).toBe(1);
  });

  it("reports a form as still open when closing it had no effect", async () => {
    const { alice, make } = await setup();
    const { model } = await make();
    await (await openForms(alice)).access.open(model.shape, anyone);
    const rules = `${formDocument(model.shape)}.acl`;
    const open = await (await alice.fetch(rules)).text();
    let reads = -1;
    const session = {
      ...alice,
      fetch: (async (input, init) => {
        // The storage agrees to the change and shows it once, then goes back to what it had.
        const method = init?.method ?? "GET";
        if (String(input) === rules && method !== "GET") reads = 0;
        if (String(input) === rules && method === "GET" && reads >= 0 && ++reads > 1)
          return new Response(open, { headers: { ...TTL, etag: '"old"' } });
        return alice.fetch(input, init);
      }) as typeof fetch,
    } as PodSession;
    const { access } = await openForms(session);
    await expect(access.close(model.shape)).rejects.toMatchObject({ problem: "stuck-open" });
  });
  it("does not take a folder it can't reach for a missing one", async () => {
    const storage = {
      protocol: "solid",
      head: async () => {
        throw new StorageError("network", { method: "HEAD", url: ROOT });
      },
    };
    const access = createFormAccess(storage as never, createWacPod().session());
    await expect(access.close(`${ROOT}forms/a.ttl#form`)).rejects.toMatchObject({
      problem: "stuck-open",
    });
  });
  it("still makes the form private when its answers folder can't be checked", async () => {
    const { alice, make, as } = await setup();
    const { model } = await make();
    await (await openForms(alice)).access.open(model.shape, anyone);
    const folder = answersFolder(model.shape);
    const session = {
      ...alice,
      fetch: (async (input, init) =>
        String(input) === folder && init?.method === "HEAD"
          ? new Response(null, { status: 500 })
          : alice.fetch(input, init)) as typeof fetch,
    } as PodSession;
    const { access } = await openForms(session);
    await expect(access.close(model.shape)).rejects.toMatchObject({ problem: "stuck-open" });
    expect((await as()(formDocument(model.shape))).status).toBe(401);
  });
  it("refuses too many or no people", async () => {
    const { access, make } = await setup();
    const { model } = await make();
    for (const webIds of [[], Array.from({ length: 51 }, (_, i) => `https://p${i}.example/#me`)])
      await expect(access.open(model.shape, { kind: "people", webIds })).rejects.toMatchObject({
        problem: "failed",
      });
    expect(await access.read(model.shape)).toEqual({ status: "closed", unopened: true });
  });
});

describe("answering", () => {
  it("binds each selection to the versions read, across refreshes and unreadable items", async () => {
    const { store, access, make, pod } = await setup();
    const { model } = await make();
    await access.open(model.shape, anyone);
    const folder = answersFolder(model.shape);
    const item = `${folder}reply.ttl`;
    const other = `${folder}other.ttl`;
    const put = (url: string, body: string) =>
      pod.fetch(url, { method: "PUT", headers: TTL, body });
    const original = await writeAnswer(model, `${item}#response`, values(model, "Original"));
    await put(item, original.body);
    await put(other, "Can’t read this");
    const opened = await store.answers(model);
    expect(opened.unreadable).toEqual([other]);
    const confirm = await store.prepareAnswerDeletion([item, other], model, opened);
    const correction = await writeAnswer(model, `${item}#response`, values(model, "Corrected"));
    await put(item, correction.body);
    await put(other, correction.body);
    const refreshed = await store.answers(model);
    expect(refreshed.answers[0]?.urls).toHaveLength(2);
    const kept = await confirm();
    expect(await (await pod.fetch(item)).text()).toBe(correction.body);
    expect(await (await pod.fetch(other)).text()).toBe(correction.body);
    expect(kept.sort()).toEqual([item, other].sort());
    const again = await store.prepareAnswerDeletion([item, other], model, refreshed);
    expect(await again()).toEqual([]);
    expect(pod.has(item)).toBe(false);
    expect(pod.has(other)).toBe(false);
  });
  it("sends only to the form's own folder, once, with no credentials", async () => {
    const { access, make, requests, visitor, store } = await setup();
    const { model } = await make();
    await access.open(model.shape, anyone);
    requests.length = 0;
    const opened = await openForm(model.shape, visitor);
    expect(opened).toMatchObject({ route: "visitor", model: { label: "Tea" } });
    const options = { id: "same", route: opened.route, session: visitor } as const;
    await sendAnswer(opened.model, values(opened.model), options);
    // The reply was lost, so the person sent it again.
    await sendAnswer(opened.model, values(opened.model), options);
    expect(requests.map(({ who, method, url }) => [who, method, url])).toEqual([
      [undefined, "GET", formDocument(model.shape)],
      [undefined, "POST", answersFolder(model.shape)],
      [undefined, "POST", answersFolder(model.shape)],
    ]);
    for (const { init } of requests) {
      expect(init).toMatchObject({ credentials: "omit", redirect: "manual" });
      expect(new Headers(init.headers).has("authorization")).toBe(false);
    }
    expect(String(requests[1]?.init.body)).not.toContain(BOB);
    const selection = await store.answers(model);
    const { answers } = selection;
    expect(answers).toHaveLength(1);
    expect(answers[0]?.urls).toHaveLength(2);
    // Deleting it deletes both copies.
    const confirm = await store.prepareAnswerDeletion(answers[0]?.urls ?? [], model, selection);
    expect(await confirm()).toEqual([]);
    expect(await store.count(model)).toBe(0);
  });
  it("uses an account only once that was agreed, and without one only as a visitor", async () => {
    const { access, make, bob, requests } = await setup();
    const { model } = await make();
    await access.open(model.shape, { kind: "people", webIds: [BOB] });
    requests.length = 0;
    await expect(openForm(model.shape, bob)).rejects.toMatchObject({
      problem: "needs-account",
      status: 401,
    });
    expect(requests.every(({ who }) => who === undefined)).toBe(true);
    expect(await openForm(model.shape, bob, true)).toMatchObject({ route: "account" });
    await access.close(model.shape);
    await expect(openForm(model.shape, bob, true)).rejects.toMatchObject({
      problem: "not-allowed",
    });
    await expect(openForm(model.shape, undefined, true)).rejects.toMatchObject({
      problem: "needs-account",
    });
  });
  it("reads the owner's own form from their own storage", async () => {
    const { make, alice, bob } = await setup();
    const { model } = await make();
    expect(isOwnForm(alice, model.shape)).toBe(true);
    expect(isOwnForm(bob, model.shape)).toBe(false);
    expect(isOwnForm(undefined, model.shape)).toBe(false);
    expect(await openForm(model.shape, alice)).toMatchObject({ route: "own" });
  });
  const Form = `${HOST}alice/forms/a.ttl#form`;
  const over = (respond: (input: string, init: RequestInit) => Response | Promise<Response>) => {
    const spy = vi.fn(respond);
    vi.stubGlobal("fetch", ((input: string, init: RequestInit = {}) =>
      spy(input, init)) as typeof fetch);
    return spy;
  };
  it("treats a stranger's form as hostile", async () => {
    const cases: [Response | Error, string][] = [
      [new Response(null, { status: 404 }), "missing"],
      [new Response(null, { status: 410 }), "missing"],
      [new Response(null, { status: 403 }), "needs-account"],
      [new Response(null, { status: 500 }), "unreachable"],
      [new TypeError("offline"), "unreachable"],
      [new Response("x".repeat(1024 * 1024 + 1), { headers: TTL }), "unreachable"],
      [new Response("not turtle", { headers: TTL }), "unreadable"],
      [
        new Response("<#form> <http://purl.org/dc/terms/title> 'x' .", { headers: TTL }),
        "unreadable",
      ],
      [new Response("<html>", { headers: { "content-type": "text/html" } }), "unreadable"],
      // A JSON-LD form may not make the page fetch a context from anywhere.
      [
        new Response('{"@context":"https://evil.example/c","@id":"x"}', {
          headers: { "content-type": "application/ld+json" },
        }),
        "unreadable",
      ],
    ];
    for (const [reply, problem] of cases) {
      const spy = over(() => {
        if (reply instanceof Error) throw reply;
        return reply;
      });
      await expect(openForm(Form, undefined), problem).rejects.toMatchObject({ problem });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit", redirect: "manual" });
    }
    vi.unstubAllGlobals();
  });
  it("never opens a form at a private network address", async () => {
    const spy = over(() => new Response("", { headers: TTL }));
    for (const host of ["10.0.0.1", "192.168.1.1", "169.254.169.254", "127.0.0.1", "[::1]"])
      await expect(openForm(`https://${host}/a.ttl#form`, undefined)).rejects.toMatchObject({
        problem: "unreachable",
      });
    expect(spy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("says what became of the answers", async () => {
    const { make, bob } = await setup();
    const { model } = await make();
    const send = (form = values(model)) =>
      sendAnswer(model, form, { id: "a", route: "visitor", session: undefined }).then(
        () => "sent",
        (error: FillError) => error.problem ?? String(error),
      );
    for (const [status, problem] of [
      [201, "sent"],
      [401, "not-allowed"],
      [403, "not-allowed"],
      [404, "not-allowed"],
      [413, "too-long"],
      [409, "refused"],
      [500, "uncertain"],
    ] as const) {
      over(() => new Response(null, { status }));
      expect(await send(), String(status)).toBe(problem);
    }
    // A redirect is never followed, so answers can't be passed on to another place.
    const away = () =>
      new Response(null, { status: 307, headers: { location: "https://evil.example/" } });
    const spy = over(away);
    expect(await send()).toBe("uncertain");
    await expect(openForm(Form, undefined)).rejects.toMatchObject({ problem: "unreachable" });
    expect(spy).toHaveBeenCalledTimes(2);
    const account = { ...bob, fetch: spy as unknown as typeof fetch };
    await expect(
      sendAnswer(model, values(model), { id: "a", route: "account", session: account }),
    ).rejects.toMatchObject({ problem: "uncertain" });
    expect(spy.mock.calls.every(([url]) => String(url).startsWith(HOST))).toBe(true);
    spy.mockClear();
    // Each answer is within what a question takes, but there are too many of them.
    const long = buildForm(
      model.shape,
      { label: "Long" },
      Array.from({ length: 30 }, () => ["multiline", "Why?"] as ["multiline", string]),
    );
    const essay = Object.fromEntries(long.fields.map(({ key }) => [key, "x".repeat(9_000)]));
    await expect(
      sendAnswer(long, essay, { id: "a", route: "visitor", session: undefined }),
    ).rejects.toMatchObject({ problem: "too-long" });
    expect(spy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("keeps the person's own copy where only they can open it", async () => {
    const { store, make, as, pod } = await setup();
    const { model } = await make();
    await store.keepCopy(model, values(model));
    const folder = `${ROOT}forms/responses/`;
    expect(pod.has(folder)).toBe(true);
    expect((await as()(folder)).status).toBe(401);
    // A copy is not an answer the author received.
    expect((await store.answers(model)).answers).toEqual([]);
    expect((await store.list()).forms).toHaveLength(1);
  });
});

describe("reading answers from anyone", () => {
  async function received(bodies: Record<string, string>, type = "text/turtle") {
    const ready = await setup();
    const { model } = await ready.make();
    await ready.access.open(model.shape, anyone);
    const folder = answersFolder(model.shape);
    for (const [name, body] of Object.entries(bodies)) {
      const text = body
        .replaceAll("FORM", model.shape)
        .replace(/FIELD(\d)/g, (_all, at) => asked(model)[Number(at)]?.path as string);
      const response = await ready.as()(folder, {
        method: "POST",
        headers: { "content-type": type, slug: name },
        body: text,
      });
      expect(response.status).toBe(201);
    }
    return { ...ready, model, folder };
  }
  const Dct = "http://purl.org/dc/terms/";
  it("shows what can be read, counts what can't, and shows only this form's questions", async () => {
    const { store, model, folder } = await received({
      "good.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD0> "Robin"; <https://x.example/extra> "surprise" .`,
      "partial.ttl": `<#a> <${Dct}conformsTo> <FORM> .`,
      "reworded.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD0> "Ash"; <FIELD1> "Midnight"; <FIELD2> 99 .`,
      "other-form.ttl": `<#a> <${Dct}conformsTo> <https://x.example/#form>; <FIELD0> "Robin" .`,
      "two.ttl": `<#a> <${Dct}conformsTo> <FORM> . <#b> <${Dct}conformsTo> <FORM> .`,
      "blank.ttl": `[] <${Dct}conformsTo> <FORM> .`,
      "junk.ttl": "this is not an answer",
      "wrong-type.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD2> "many" .`,
      "huge.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD0> "${"x".repeat(MAX_ANSWER_BYTES)}" .`,
    });
    const selection = await store.answers(model);
    const { answers, unreadable } = selection;
    const names = answers.map(({ values: given }) => given[firstOf(model)]).sort();
    expect(names).toEqual([["Ash"], ["Robin"], undefined, undefined]);
    for (const { values: given } of answers)
      for (const key of Object.keys(given))
        expect(model.fields.some((field) => field.key === key)).toBe(true);
    expect(unreadable).toHaveLength(5);
    const confirm = await store.prepareAnswerDeletion(unreadable, model, selection);
    expect(await confirm()).toEqual([]);
    expect(await store.count(model)).toBe(4);
    await expect(
      store.prepareAnswerDeletion([formDocument(model.shape)], model, selection),
    ).rejects.toThrow("Not an answer");
    expect(unreadable.every((url) => url.startsWith(folder))).toBe(true);
  });
  it.each([
    "reports",
    "omits",
  ])("keeps a readable replacement when storage %s its size", async (size) => {
    const { alice, model, folder, pod } = await received({ "one.ttl": "Not ready" });
    const url = `${folder}one.ttl`;
    const { body } = await writeAnswer(model, `${url}#response`, values(model, "Ready"));
    const { store } = await openForms({
      ...alice,
      fetch: (async (input, init) => {
        const response = await alice.fetch(input, init);
        if (String(input) === url && init?.method === "HEAD" && size === "omits")
          response.headers.delete("content-length");
        if (String(input) === url && (init?.method ?? "GET") === "GET")
          await pod.fetch(url, { method: "PUT", headers: TTL, body });
        return response;
      }) as typeof fetch,
    } as PodSession);
    const selection = await store.answers(model);
    expect(selection.unreadable).toEqual([url]);
    const confirm = await store.prepareAnswerDeletion(selection.unreadable, model, selection);
    expect(await confirm()).toEqual([url]);
    expect(await (await pod.fetch(url)).text()).toBe(body);
  });
  it("believes a name only when it is one web address", async () => {
    const say = (creator: string) => `<#a> <${Dct}conformsTo> <FORM>; <${Dct}creator> ${creator} .`;
    const { store, model } = await received({
      "ok.ttl": say("<https://bob.example/#me>"),
      "two.ttl": say("<https://bob.example/#me>, <https://ash.example/#me>"),
      "script.ttl": say("<javascript:alert>"),
      "login.ttl": say("<https://bank.example@evil.example/>"),
      "long.ttl": say(`<https://bob.example/${"a".repeat(600)}>`),
      "text.ttl": say('"Alice"'),
    });
    const { answers, unreadable } = await store.answers(model);
    expect(unreadable).toEqual([]);
    expect(answers.map(({ sender }) => sender).filter(Boolean)).toEqual([
      "https://bob.example/#me",
    ]);
  });
  it("does not let one answer hide another by using its name", async () => {
    const as = (name: string) =>
      `<https://x.example/#same> <${Dct}conformsTo> <FORM>; <FIELD0> "${name}" .`;
    const { store, model } = await received({
      "a.ttl": as("Robin"),
      "b.ttl": as("Not Robin"),
      "c.ttl": as("Robin"),
    });
    const { answers } = await store.answers(model);
    expect(answers.map(({ urls }) => urls.length).sort()).toEqual([1, 2]);
  });
  it("ignores folders inside the answers folder", async () => {
    const { store, model, folder, pod } = await received({});
    await pod.fetch(`${folder}inside/`, {
      method: "PUT",
      headers: { ...TTL, link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
      body: "",
    });
    expect(await store.count(model)).toBe(0);
  });
  it("reads each answer once, and survives one that breaks the storage or has just been deleted", async () => {
    const { alice, model, folder, requests } = await received({
      "a.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD0> "A" .`,
      "b.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD0> "B" .`,
      "c.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD0> "C" .`,
    });
    let status: Record<string, number> = {};
    const { store } = await openForms({
      ...alice,
      fetch: (async (input, init) => {
        const bad = status[String(input).slice(folder.length)];
        return bad ? new Response(null, { status: bad }) : alice.fetch(input, init);
      }) as typeof fetch,
    } as PodSession);
    status = { "a.ttl": 500, "b.ttl": 404 };
    const first = await store.answers(model);
    expect(first.answers).toHaveLength(1);
    expect(first.unreadable).toEqual([`${folder}a.ttl`]);
    status = {};
    expect((await store.answers(model)).answers).toHaveLength(3);
    requests.length = 0;
    expect((await store.answers(model)).answers).toHaveLength(3);
    expect(requests.filter(({ url }) => url.endsWith(".ttl"))).toEqual([]);
    const again = (
      await openForms({
        ...alice,
        fetch: (async (i, n) =>
          String(i).endsWith("a.ttl")
            ? new Response(null, { status: 401 })
            : alice.fetch(i, n)) as typeof fetch,
      } as PodSession)
    ).store;
    await expect(again.answers(model)).rejects.toMatchObject({ code: "unauthenticated" });
  });
  it("still counts answers to a question that was changed later", async () => {
    const { store, model } = await received({
      "a.ttl": `<#a> <${Dct}conformsTo> <FORM>; <FIELD0> "A"; <FIELD1> "Morning"; <FIELD2> 3 .`,
    });
    const [, when, many] = asked(model);
    const changed = {
      ...model,
      fields: [
        ...model.fields.filter((field) => field !== when && field !== many),
        { ...many, minInclusive: 10, maxInclusive: 20 },
        { ...when, options: [{ value: "Noon", termType: "Literal" as const }], maxCount: 1 },
      ] as FormModel["fields"],
    };
    const { answers } = await store.answers(changed);
    expect(answers[0]?.values).toMatchObject({
      [when?.key as string]: ["Morning"],
      [many?.key as string]: [3],
    });
  });
});

describe("the demo", () => {
  const demo = (pod = createDemoPod({ root: DEMO_ROOT })) =>
    ({
      mode: "demo",
      webId: `${DEMO_ROOT}profile/card#me`,
      displayName: "Alice",
      storageUrl: DEMO_ROOT,
      fetch: (input, init) => pod.fetch(input, init),
      subscribe: () => () => {},
      reset: async () => {},
    }) as PodSession;
  it("starts with an open form and a closed one, each with answers", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    const { store, access } = await openForms(demo(pod));
    const { forms } = await store.list();
    const about = await Promise.all(
      forms.map(async ({ model }) => [
        model.label,
        (await access.read(model.shape)).status,
        (await store.answers(model)).answers.length,
      ]),
    );
    expect(about.sort()).toEqual([
      ["Can you help at the open day?", "open", 3],
      ["Harbour Map design review", "closed", 2],
    ]);
    // What a visitor does to the demo is still there next time.
    for (const form of forms) await store.remove(form);
    expect((await (await openForms(demo(pod))).store.list()).forms).toEqual([]);
  });
  it("starts over when the page closed before the samples were ready", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    let left = 25;
    const closing = {
      ...demo(pod),
      fetch: (async (input, init) => {
        if (left-- <= 0) throw new TypeError("page closed");
        return pod.fetch(input, init);
      }) as typeof fetch,
    } as PodSession;
    await expect(openForms(closing)).rejects.toThrow();
    expect(pod.has(`${DEMO_ROOT}forms/open-day-helpers.ttl`)).toBe(true);
    const { store, access } = await openForms(demo(pod));
    const { forms, skipped } = await store.list();
    expect([forms.length, skipped]).toEqual([2, []]);
    const helpers = forms.find(({ url }) => url.endsWith("open-day-helpers.ttl")) as StoredForm;
    expect((await store.answers(helpers.model)).answers).toHaveLength(3);
    expect((await access.read(helpers.model.shape)).status).toBe("open");
  });
  it("carries over forms made in an earlier demo", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    const mine = {
      ...buildForm(`${DEMO_ROOT}forms/mine.ttl#form`, { label: "Mine" }, [["text", "Hello"]]),
      editVersion: 3,
    };
    (mine.fields[0] as { maxLength?: number }).maxLength = 5;
    const sample = { ...mine, shape: `${DEMO_ROOT}forms/feedback.ttl#form`, label: "Old sample" };
    await pod.fetch(`${DEMO_ROOT}forms/`, {
      method: "PUT",
      headers: { ...TTL, link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
      body: "",
    });
    await pod.fetch(`${DEMO_ROOT}forms/demo.json`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        forms: [mine, sample, { ...mine, label: "Broken", fields: [{ kind: "text" }] }],
      }),
    });
    const { store } = await openForms(demo(pod));
    expect((await store.list()).forms.map(({ model }) => model.label)).toContain("Mine");
    expect((await store.list()).forms).toHaveLength(3);
    expect(pod.has(`${DEMO_ROOT}forms/demo.json`)).toBe(false);
  });
});

describe("storages of other kinds", () => {
  const url = `${ROOT}forms/9f3.ttl`;
  /** Just enough of a storage: a map, in which each entry says only what the test gives it. */
  async function plain(entries: object[] = [], options: object = {}) {
    const files = new Map<string, string>();
    const { parseRdf } = await import("@jeswr/fetch-rdf");
    const storage = {
      protocol: "lws",
      create: async (_folder: string, body: string | null) => {
        files.set(url, body ?? "");
        return { url, etag: "1" };
      },
      write: async (at: string, body: string) => void files.set(at, body),
      head: async () => ({ etag: null }),
      delete: vi.fn(async () => {}),
      readRdf: async (at: string) => ({
        etag: "2",
        dataset: await parseRdf(files.get(at) ?? "", "text/turtle", { baseIRI: at }),
      }),
      async *listAll() {
        yield* entries;
      },
      ...options,
    };
    const store = createFormsStore({
      storage: storage as never,
      formsFolder: `${ROOT}forms/`,
      copiesFolder: async () => "",
      keysFolder: async () => "",
    });
    return { storage, store, files };
  }
  it("names a form after the address its storage chose", async () => {
    const { store } = await plain();
    const { model } = await store.create(
      buildForm("https://x.example/a.ttl#form", { label: "Tea" }, [["text", "Name"]]),
    );
    expect(model).toMatchObject({ shape: `${url}#form`, label: "Tea" });
  });
  const Answers = `${ROOT}forms/9f3-answers/`;
  const tea = async (store: Awaited<ReturnType<typeof plain>>["store"]) =>
    (
      await store.create(
        buildForm("https://x.example/a.ttl#form", { label: "Tea" }, [["text", "Name"]]),
      )
    ).model;
  it.each([
    true,
    false,
  ])("matches the notice when only some copies list sizes (first entry sized %s)", async (firstSized) => {
    const when = new Date(60_000);
    const entries = [0, 1, 2].map((index) => ({
      kind: "resource",
      url: `${Answers}${index}.ttl`,
      modified: when,
      size: index === (firstSized ? 1 : 0) ? undefined : 300 + index,
    }));
    const { store, storage, files } = await plain(entries);
    const model = await tea(store);
    const { body } = await writeAnswer(model, `${Answers}first.ttl#response`, {
      [firstOf(model)]: "Green",
    });
    for (const [index, { url }] of entries.entries()) files.set(url, " ".repeat(index) + body);
    const page = await store.answers(model);
    expect(page.answers).toHaveLength(1);
    expect(page.answers[0]?.urls).toHaveLength(3);
    const get = vi.spyOn(storage, "readRdf");
    const listing = await listedArrivals(storage as never, model.shape);
    const times = await listing.distinct(model, new AbortController().signal, when.getTime());
    expect(times).toEqual([when, when]);
    expect(get.mock.calls.map(([url]) => url)).toEqual(
      entries.filter(({ size }) => size).map(({ url }) => url),
    );
    expect(page.newestCount).toBe(times.length);
  });
  it("groups retries before paging and deletes just the recorded copies", async () => {
    const entries = Array.from({ length: ANSWERS_PER_PAGE + 1 }, (_, index) => ({
      kind: "resource",
      url: `${Answers}${index}.ttl`,
      modified: new Date(1_000_000 - index * 1000),
    }));
    const removed = vi.fn(async (url: string, options: { ifMatch: string }) => {
      expect(options.ifMatch).toBe(`"${url}"`);
      entries.splice(
        entries.findIndex((entry) => entry.url === url),
        1,
      );
    });
    const { store, files, storage } = await plain(entries, { delete: removed });
    const model = await tea(store);
    const first = entries[0]?.url as string;
    const last = entries.at(-1)?.url as string;
    for (const { url } of entries) {
      const { body } = await writeAnswer(model, `${url === last ? first : url}#response`, {
        [firstOf(model)]: "The same words",
      });
      files.set(url, url === last ? `${body}\n` : body);
    }
    const read = storage.readRdf;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url) => ({
      ...(await read(url)),
      etag: `"${url}"`,
    }));
    const page = await store.answers(model);
    const urls = page.answers[0]?.urls ?? [];
    const confirm = await store.prepareAnswerDeletion(urls, model, page);
    expect(await confirm()).toEqual([]);
    expect(entries.some(({ url }) => url === last)).toBe(false);
    expect(entries.some(({ url }) => url === first)).toBe(false);
    expect(removed).toHaveBeenCalledTimes(2);
    expect(page).toMatchObject({ total: ANSWERS_PER_PAGE, pages: 1 });
    expect(urls).toEqual([first, last]);
    expect((await store.answers(model)).answers).toHaveLength(ANSWERS_PER_PAGE - 1);
  }, 20_000);
  it.each([
    "saved again",
    "removed",
  ])("asks for a fresh list when an answer is %s as pages change", async (change) => {
    const at = `${Answers}first.ttl`;
    const { store, files, storage } = await plain([{ kind: "resource", url: at }]);
    const model = await tea(store);
    const words = async (value: string) =>
      (await writeAnswer(model, `${at}#response`, { [firstOf(model)]: value })).body;
    files.set(at, await words("Original"));
    const read = storage.readRdf;
    let calls = 0;
    vi.spyOn(storage, "readRdf").mockImplementation(async (url) => {
      if (++calls === 2) {
        if (change === "removed") files.delete(url);
        else files.set(url, await words("Later"));
      }
      return read(url);
    });
    await expect(store.answers(model, 99)).rejects.toThrow("The answers changed during the read");
    expect(storage.delete).not.toHaveBeenCalled();
  });
  it("reads every page of answers, the newest first, however they are listed", async () => {
    const count = 6 * ANSWERS_PER_PAGE + 1;
    const { store, files } = await plain([
      // Things too large to be answers must not push the real ones out of sight.
      ...Array.from({ length: 3 }, (_, index) => ({
        kind: "resource",
        url: `${Answers}big${index}.ttl`,
        modified: new Date(1e9),
        size: MAX_ANSWER_BYTES + 1,
      })),
      // The storage lists the oldest first.
      ...Array.from({ length: count }, (_, index) => ({
        kind: "resource",
        url: `${Answers}${index}.ttl`,
        modified: new Date(index * 1000),
        size: 10,
      })),
    ]);
    const model = await tea(store);
    for (let index = 0; index < count; index++)
      files.set(
        `${Answers}${index}.ttl`,
        `<#a> <http://purl.org/dc/terms/conformsTo> <${model.shape}> .`,
      );
    const newest = await store.answers(model);
    expect(newest).toMatchObject({ page: 0, pages: 7, total: count });
    expect(newest.answers).toHaveLength(ANSWERS_PER_PAGE);
    expect(newest.answers[0]?.urls).toEqual([`${Answers}${count - 1}.ttl`]);
    expect(newest.unreadable).toHaveLength(3);
    // A page that is no longer there gives the last one.
    const oldest = await store.answers(model, 99);
    expect(oldest).toMatchObject({ page: 6, pages: 7 });
    expect(oldest.answers.map(({ urls }) => urls[0])).toEqual([`${Answers}0.ttl`]);
  }, 30_000);
  it("gets arrival times from the server when the folder only lists names", async () => {
    const urls = ["one", "two", "three"].map((name) => `${Answers}${name}.ttl`);
    const dates = [new Date(50_000), new Date(70_000)];
    const head = vi.fn(async (at: string) => {
      const index = urls.indexOf(at);
      if (index === 2) throw new Error("no HEAD");
      return { lastModified: dates[index], etag: null };
    });
    const { store, files } = await plain(
      urls.map((url) => ({ kind: "resource", url, modified: null, size: null })),
      { head },
    );
    const model = await tea(store);
    const put = async (url: string, name: string) => {
      files.set(
        url,
        (await writeAnswer(model, `${url}#it`, { [asked(model)[0]?.key as string]: name })).body,
      );
    };
    for (const url of urls) await put(url, "Garlic");
    expect(await store.count(model)).toBe(3);
    expect(head).not.toHaveBeenCalled();
    expect(await store.arrivals(model)).toEqual([dates[1], dates[0], undefined]);
    expect(head).toHaveBeenCalledWith(urls[1], { revalidate: true });
    const first = await store.answers(model);
    expect(first.newest).toEqual(dates[1]);
    expect(first.answers.map(({ urls }) => urls[0])).toEqual([urls[1], urls[0], urls[2]]);
    // An empty stamp cannot vouch for a cached answer, even when HEAD wasn't available.
    await put(urls[2] as string, "Leeks");
    expect((await store.answers(model)).answers[2]?.values).toEqual({
      [asked(model)[0]?.key as string]: ["Leeks"],
    });
  });
  it("copes with listings that leave out times and sizes", async () => {
    const { store, files } = await plain(
      ["0", "1"].map((name) => ({ kind: "resource", url: `${Answers}${name}.ttl` })),
    );
    const model = await tea(store);
    for (const name of ["0", "1"])
      files.set(
        `${Answers}${name}.ttl`,
        `<#a> <http://purl.org/dc/terms/conformsTo> <${model.shape}> .`,
      );
    expect(await store.count(model)).toBe(2);
    expect((await store.answers(model)).answers).toMatchObject([
      { sent: undefined },
      { sent: undefined },
    ]);
  });
  it("counts a resent answer once when a listing omits times and sizes", async () => {
    const entries = ["first", "second"].map((name) => ({
      kind: "resource",
      url: `${Answers}${name}.ttl`,
      contentType: "text/turtle; charset=utf-8",
    }));
    const { store, files } = await plain(entries);
    const model = await tea(store);
    const { body } = await writeAnswer(model, `${Answers}first.ttl#response`, {
      [firstOf(model)]: "Green",
    });
    for (const { url } of entries) files.set(url, body);
    expect((await store.answers(model)).answers).toHaveLength(1);
    expect(await store.count(model)).toBe(1);
    expect(await store.arrivals(model)).toEqual([undefined]);
  });
  it("keeps unrecorded and unversioned answers", async () => {
    const at = `${Answers}first.ttl`;
    const later = `${Answers}second.ttl`;
    const { store, files, storage } = await plain([{ kind: "resource", url: at }]);
    const model = await tea(store);
    const { body } = await writeAnswer(model, `${at}#response`, {});
    files.set(at, body);
    const selection = await store.answers(model);
    files.set(later, body);
    const confirm = await store.prepareAnswerDeletion([at, later], model, selection);
    expect(await confirm()).toEqual([at, later]);
    expect(storage.delete).not.toHaveBeenCalled();
  });
  it("reuses a dated answer only for its checked version and stops on a lost connection", async () => {
    const url = `${Answers}a.ttl`;
    const offline = new StorageError("network", { method: "HEAD", url });
    const head = vi
      .fn()
      .mockResolvedValueOnce({ lastModified: new Date(1000), etag: '"1"' })
      .mockResolvedValueOnce({ lastModified: new Date(1000), etag: '"1"' })
      .mockResolvedValueOnce({ lastModified: new Date(1000), etag: '"2"' })
      .mockRejectedValueOnce(offline);
    const { store, files, storage } = await plain([{ kind: "resource", url }], { head });
    const model = await tea(store);
    files.set(url, (await writeAnswer(model, `${url}#it`, {})).body);
    const read = vi.spyOn(storage, "readRdf");
    await store.answers(model);
    await store.answers(model);
    expect(read).toHaveBeenCalledTimes(1);
    await store.answers(model);
    expect(read).toHaveBeenCalledTimes(2);
    await expect(store.arrivals(model)).rejects.toBe(offline);
  });
  it("says so when too much was sent to list it all", async () => {
    const many = await plain(
      Array.from({ length: 50_001 }, (_, index) => ({
        kind: "resource",
        url: `${Answers}${index}.ttl`,
      })),
    );
    const large = await plain([], {
      // biome-ignore lint/correctness/useYield: it fails before the first entry
      async *listAll() {
        throw new StorageError("payload-too-large", { method: "GET", url: Answers });
      },
    });
    for (const { store } of [many, large]) {
      const model = await tea(store);
      await expect(store.answers(model)).rejects.toBeInstanceOf(TooManyAnswersError);
      await expect(store.count(model)).rejects.toBeInstanceOf(TooManyAnswersError);
    }
  });
  it("fails when answers can't be listed, and deletes without a version when there is none", async () => {
    const { store, storage } = await plain([], {
      // biome-ignore lint/correctness/useYield: it fails before the first entry
      async *listAll() {
        throw new Error("no");
      },
    });
    const { model } = await store.create(
      buildForm("https://x.example/a.ttl#form", { label: "Tea" }, [["text", "Name"]]),
    );
    await expect(store.count(model)).rejects.toThrow("no");
    await discard(storage as never, url);
    expect(storage.delete).toHaveBeenCalledWith(url, { recursive: false });
  });
  it("reads choices that are addresses only as those addresses", () => {
    const coded = buildForm(`${url}#form`, { label: "Tea" }, [
      ["choice", "Which?", { options: [{ value: "https://x.example/a", termType: "NamedNode" }] }],
    ]);
    const { datatype: _datatype, ...field } = coded.fields[0] as FormModel["fields"][number];
    expect(readingModel({ ...coded, fields: [field] }).fields[0]).toMatchObject({
      kind: "choice",
      minCount: 0,
    });
  });
});

it("passes on a delete that fails", async () => {
  const failing = {
    head: async () => {
      throw new StorageError("forbidden", { method: "HEAD", url: ROOT });
    },
  };
  await expect(discard(failing as never, ROOT)).rejects.toMatchObject({ code: "forbidden" });
});
