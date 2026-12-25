// AUTHORED-BY Claude Opus 5.6
// Sharing recipes against a real (in-memory) pod: every check here reads the pod's access rules.
import { openRecipeStore, type RecipeData, type RecipeRecord } from "@jeswr/solid-recipe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Access,
  createRecipeSharing,
  fitPicture,
  isRecipePicture,
  isShared,
  RecipeSharingAdapter,
  readAccess,
} from "../src/apps/recipes/lib/sharing";
import {
  createRecipeState,
  PictureAccessError,
  type RemovedRecipe,
} from "../src/apps/recipes/state/recipe-state";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { countedPod } from "./open-round-trips";

const BOB = "https://bob.example/profile/card#me";
const CARA = "https://cara.example/profile/card#me";
const picture = (text = "picture") => new Blob([text], { type: "image/webp" });
const data = (name: string, more: Partial<RecipeData> = {}): RecipeData => ({
  name,
  ingredients: ["2 eggs"],
  instructions: ["Mix"],
  favourite: false,
  ...more,
});
const signal = new AbortController().signal;

/** A recipe box in a fresh pod. `refuse` answers matching requests itself. */
async function box() {
  const { pod } = await countedPod();
  let refuse: (method: string, url: string) => Response | undefined = () => undefined;
  const session = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      refuse(init?.method ?? "GET", String(input)) ?? pod.fetch(input, init),
  } as unknown as PodSession;
  const store = await openRecipeStore({ ...session, protocol: "solid" });
  const errors = vi.fn();
  const lost = vi.fn();
  const sharing = createRecipeSharing(session);
  const state = createRecipeState(store, errors, undefined, lost, sharing);
  await state.refresh();
  const recipes = () => state.getSnapshot().recipes;
  const record = (url: string) => recipes().find((item) => item.url === url) as RecipeRecord;
  const add = (value: RecipeData, blob?: Blob) =>
    new Promise<RecipeRecord>((resolve, reject) =>
      state.save(value, {
        picture: blob,
        onSaved: resolve,
        onFailed: () => reject(errors.mock.lastCall),
      }),
    );
  const edit = (url: string, change: Partial<RecipeData>, blob?: Blob, sharePicture = false) =>
    new Promise<RecipeRecord>((resolve, reject) =>
      state.save(
        { ...record(url).data, ...change },
        {
          opened: record(url),
          picture: blob,
          sharePicture,
          onSaved: resolve,
          onFailed: () => reject(errors.mock.lastCall),
        },
      ),
    );
  const remove = (url: string) =>
    new Promise<RemovedRecipe>((resolve) => state.remove(url, resolve));
  const idle = () => vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
  /** The share dialog's adapter for a recipe, opened the way the dialog opens it. */
  const share = async (url: string) => {
    const { image } = record(url).data;
    const adapter = new RecipeSharingAdapter(session, { url, image }, () =>
      recipes()
        .filter((item) => item.url !== url && item.data.image === image)
        .map((item) => item.url),
    );
    await adapter.load(url, signal);
    return adapter;
  };
  const readers = async (url: string | undefined) => {
    const access = await readAccess(session, url as string);
    return [...(access?.people ?? []).map(({ webId }) => webId), ...(access?.link ? ["link"] : [])];
  };
  return {
    session,
    store,
    state,
    sharing,
    errors,
    lost,
    record,
    add,
    edit,
    remove,
    idle,
    share,
    readers,
    refuse: (answer: typeof refuse) => {
      refuse = answer;
    },
  };
}
type Box = Awaited<ReturnType<typeof box>>;
let at: Box;
beforeEach(async () => {
  at = await box();
});
const soup = () => at.add(data("Soup"), picture());
const viewer = { mode: "link", role: "viewer" } as const;

describe("sharing a recipe", () => {
  it("opens the recipe and its picture to the people chosen, and closes both again", async () => {
    const { url, data } = await soup();
    expect(await at.readers(url)).toEqual([]);
    const adapter = await at.share(url);
    await adapter.setPerson(url, BOB, "viewer");
    await adapter.setGeneral(url, viewer);
    expect(await at.readers(url)).toEqual([BOB, "link"]);
    expect(await at.readers(data.image)).toEqual([BOB, "link"]);
    // Its folders and the other recipes stay the owner's.
    expect(await at.readers(at.store.container)).toEqual([]);
    await adapter.setGeneral(url, { mode: "restricted" });
    await adapter.setPerson(url, BOB, null);
    expect(await at.readers(url)).toEqual([]);
    expect(await at.readers(data.image)).toEqual([]);
  });
  it("shares a recipe that has no picture, or one kept elsewhere, by itself", async () => {
    const plain = await at.add(data("Toast"));
    await (await at.share(plain.url)).setPerson(plain.url, BOB, "viewer");
    expect(await at.readers(plain.url)).toEqual([BOB]);
    const other = await at.add(data("Jam", { image: `${DEMO_ROOT}photos/jam.jpg` }));
    const adapter = await at.share(other.url);
    expect(adapter.dependents).toEqual([]);
    await expect(adapter.load(at.store.container, signal)).rejects.toMatchObject({
      code: "unsupported",
    });
  });
  it("counts only files directly in the box's pictures folder as its pictures", () => {
    const recipe = "https://pod.example/recipes/soup.ttl";
    const folder = "https://pod.example/recipes/pictures/";
    expect(isRecipePicture(recipe, `${folder}a.webp`)).toBe(true);
    for (const image of [
      undefined,
      folder,
      `${folder}deep/a.webp`,
      `${folder}a.webp?x`,
      `${folder}a.webp#x`,
      "https://pod.example/photos/a.webp",
      "https://elsewhere.example/recipes/pictures/a.webp",
    ])
      expect(isRecipePicture(recipe, image)).toBe(false);
  });
  it("keeps a picture open for as long as one recipe that shows it is shared", async () => {
    const { url, data: saved } = await soup();
    const copy = await at.add(data("Soup (copy)", { image: saved.image }));
    const first = await at.share(url);
    await first.setPerson(url, BOB, "viewer");
    await first.setPerson(url, CARA, "viewer");
    await first.setGeneral(url, viewer);
    const second = await at.share(copy.url);
    await second.setPerson(copy.url, BOB, "viewer");
    await second.setGeneral(copy.url, viewer);
    await first.setPerson(url, BOB, null);
    await first.setPerson(url, CARA, null);
    await first.setGeneral(url, { mode: "restricted" });
    expect((await first.load(url, signal)).updateWarning).toBeUndefined();
    expect(await at.readers(saved.image)).toEqual([BOB, "link"]);
    await second.setGeneral(copy.url, { mode: "restricted" });
    await second.setPerson(copy.url, BOB, null);
    expect(await at.readers(saved.image)).toEqual([]);
  });
  it("leaves the picture and says so when another recipe's access can't be read", async () => {
    const { url, data: saved } = await soup();
    const copy = await at.add(data("Soup (copy)", { image: saved.image }));
    const adapter = await at.share(url);
    await adapter.setPerson(url, BOB, "viewer");
    at.refuse((_method, address) =>
      address === `${copy.url}.acl` ? new Response(null, { status: 500 }) : undefined,
    );
    await adapter.setPerson(url, BOB, null);
    const state = await adapter.load(url, signal);
    expect(state.updateWarning).toContain(saved.image);
    expect(state.grantDisabledReason).toContain("Picture access couldn't be checked");
  });
  it("doesn't lower the access someone already has to a picture", async () => {
    const { url, data: saved } = await soup();
    const image = saved.image as string;
    const setPerson = vi.fn(async () => {});
    const setGeneral = vi.fn(async () => {});
    const held = { [url]: [] as object[], [image]: [{ webId: BOB, role: "editor" }] };
    const files = {
      load: async (address: string) => ({
        people: held[address],
        general: { mode: "restricted" },
        canManage: true,
      }),
      setPerson,
      setGeneral,
    };
    const none = async () => undefined;
    const adapter = new RecipeSharingAdapter(
      at.session,
      { url, image },
      () => ["other"],
      files as never,
      none,
    );
    await adapter.load(url, signal);
    await adapter.setPerson(url, BOB, "viewer");
    expect(setPerson.mock.calls).toEqual([[url, BOB, "viewer", { signal: expect.anything() }]]);
  });
});

describe("reading access", () => {
  it("tells no rules from rules that can't be read", async () => {
    const { url } = await soup();
    expect(await readAccess(at.session, url)).toBeUndefined();
    expect(await readAccess(at.session, `${url}-gone`)).toBeUndefined();
    at.refuse((_method, address) =>
      address === `${url}.acl` ? new Response(null, { status: 503 }) : undefined,
    );
    await expect(readAccess(at.session, url)).rejects.toThrow();
  });
  it("is shared with people, groups or the link", () => {
    const none: Access = {
      people: [],
      groups: [],
      link: false,
      rules: { url: "", body: "", type: "" },
    };
    expect(isShared(none)).toBe(false);
    expect(isShared({ ...none, link: true })).toBe(true);
    expect(isShared({ ...none, groups: ["g"] })).toBe(true);
    expect(isShared({ ...none, people: [{ webId: BOB, role: "viewer" }] })).toBe(true);
  });
  it("compares a picture's readers with those of the recipes that show it", () => {
    const people = (...ids: string[]) => ({
      people: ids.map((webId) => ({ webId, role: "viewer" as const })),
      link: false,
    });
    const link = { people: [], link: true };
    const fits = { hidden: false, exposed: false };
    expect(fitPicture(people(), people(), undefined)).toEqual(fits);
    expect(fitPicture(people(BOB), people(), people(BOB))).toEqual(fits);
    expect(fitPicture(people(BOB), people(CARA), people(BOB, CARA))).toEqual(fits);
    expect(fitPicture(link, people(), link)).toEqual(fits);
    expect(fitPicture(people(BOB), link, link)).toEqual(fits);
    expect(fitPicture(people(BOB), people(), undefined)).toEqual({ hidden: true, exposed: false });
    expect(fitPicture(link, people(), people(BOB))).toEqual({ hidden: true, exposed: false });
    expect(fitPicture(people(), people(), people(BOB))).toEqual({ hidden: false, exposed: true });
    expect(fitPicture(people(BOB), people(), link)).toEqual({ hidden: false, exposed: true });
  });
});

describe("a shared recipe stays its owner's to change", () => {
  it("saves edits, ratings and favourites without changing who can open it", async () => {
    const { url, data: saved } = await soup();
    const adapter = await at.share(url);
    await adapter.setPerson(url, BOB, "viewer");
    await adapter.setGeneral(url, viewer);
    at.state.favourite(url);
    at.state.rate(url, 4);
    await at.idle();
    await at.edit(url, { name: "Better soup" });
    expect(at.errors).not.toHaveBeenCalled();
    expect(at.record(url).data).toMatchObject({ name: "Better soup", favourite: true, rating: 4 });
    expect(await at.readers(url)).toEqual([BOB, "link"]);
    expect(await at.readers(saved.image)).toEqual([BOB, "link"]);
  });
  it("shares a new picture only with a save that said so, and closes the old one", async () => {
    const { url, data: saved } = await soup();
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    const next = await at.edit(url, {}, picture("two"));
    expect(await at.readers(next.data.image)).toEqual([]);
    const check = await at.sharing.check({ url, image: next.data.image }, []);
    expect(check.picture).toEqual({ hidden: true, exposed: false });
    expect((await at.session.fetch(saved.image as string)).status).toBe(404);
    // One press on the recipe's page.
    await at.sharing.lend(next.data.image as string, check.access as Access);
    expect((await at.sharing.check({ url, image: next.data.image }, [])).picture.hidden).toBe(
      false,
    );
    const last = await at.edit(url, {}, picture("three"), true);
    expect(await at.readers(last.data.image)).toEqual([BOB]);
    expect(at.errors).not.toHaveBeenCalled();
  });
  it("closes a replaced picture that a private recipe still shows", async () => {
    const { url, data: saved } = await soup();
    await at.add(data("Soup (copy)", { image: saved.image }));
    await (await at.share(url)).setGeneral(url, viewer);
    await at.edit(url, {}, picture("two"), true);
    expect(await at.readers(saved.image)).toEqual([]);
    expect((await at.session.fetch(saved.image as string)).ok).toBe(true);
  });
  it("says so when it can't tell whether a replaced picture is still shared", async () => {
    const { url, data: saved } = await soup();
    await at.add(data("Soup (copy)", { image: saved.image }));
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    let saves = 0;
    const update = at.store.update;
    vi.spyOn(at.store, "update").mockImplementation(async (...args) => {
      const saved = await update(...args);
      saves++;
      return saved;
    });
    at.refuse((method, address) =>
      method === "GET" && address === `${url}.acl` && saves > 0
        ? new Response(null, { status: 503 })
        : undefined,
    );
    await at.edit(url, {}, picture("two"));
    expect(at.errors).toHaveBeenCalledWith(new PictureAccessError("exposed"));
  });
  it("shares nothing when a private recipe gets a new picture", async () => {
    const { url } = await soup();
    const next = await at.edit(url, {}, picture("two"), true);
    expect(await at.readers(next.data.image)).toEqual([]);
  });
  it("keeps the save and says so when a picture's access can't be changed", async () => {
    const { url, data: saved } = await soup();
    await at.add(data("Soup (copy)", { image: saved.image }));
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    at.refuse((_method, address) =>
      address === `${url}.acl` ? new Response(null, { status: 500 }) : undefined,
    );
    // The recipe's own check can't read its access either, so nothing is saved.
    await expect(at.edit(url, {}, picture("two"), true)).rejects.toBeDefined();
    at.errors.mockClear();
    at.refuse((method, address) =>
      method === "PUT" && address.endsWith(".webp.acl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const next = await at.edit(url, {}, picture("three"), true);
    expect(at.errors.mock.calls.map(([error]) => error.message)).toEqual([
      expect.stringContaining("new picture couldn't be shared"),
      expect.stringContaining("earlier picture"),
    ]);
    expect(at.errors.mock.calls[0]?.[0]).toBeInstanceOf(PictureAccessError);
    expect(at.record(url).data.image).toBe(next.data.image);
  });
  it("takes a picture's readers away when no recipe that shows it is shared with them", async () => {
    const { url, data: saved } = await soup();
    const image = saved.image as string;
    await at.sharing.withdraw(image, { people: [], link: true }, []);
    await at.sharing.lend(image, { people: [{ webId: BOB, role: "viewer" }], link: true });
    // Asking twice changes nothing.
    await at.sharing.lend(image, { people: [{ webId: BOB, role: "viewer" }], link: true });
    const { access, picture } = await at.sharing.check({ url, image }, []);
    expect(access).toBeUndefined();
    expect(picture).toEqual({ hidden: false, exposed: true });
    await at.sharing.withdraw(image, (await at.sharing.read(image)) as Access, [url]);
    expect(await at.readers(image)).toEqual([]);
  });
  it("has nothing to compare for a recipe without a picture of its own", async () => {
    const { url } = await at.add(data("Toast"));
    expect((await at.sharing.check({ url, image: undefined }, [])).picture).toEqual({
      hidden: false,
      exposed: false,
    });
  });
});

describe("deleting a shared recipe", () => {
  it("puts back the same access with the recipe, for its picture too", async () => {
    const { url, data: saved } = await soup();
    const adapter = await at.share(url);
    await adapter.setPerson(url, BOB, "viewer");
    await adapter.setGeneral(url, viewer);
    const removed = await at.remove(url);
    expect(removed.access).toBe("shared");
    // Nobody can open a picture that no recipe shows.
    expect(await at.readers(saved.image)).toEqual([]);
    const shared = await new Promise((resolve) => removed.restore(resolve));
    expect(shared).toMatchObject({ shared: true });
    expect(await at.readers(url)).toEqual([BOB, "link"]);
    expect(await at.readers(saved.image)).toEqual([BOB, "link"]);
    at.state.rate(url, 5);
    await at.idle();
    expect(at.errors).not.toHaveBeenCalled();
  });
  it("puts back a shared recipe that has no picture", async () => {
    const { url } = await at.add(data("Toast"));
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    const removed = await at.remove(url);
    expect(await new Promise((resolve) => removed.restore(resolve))).toMatchObject({
      shared: true,
    });
    expect(await at.readers(url)).toEqual([BOB]);
  });
  it("brings a private recipe back as private", async () => {
    const { url } = await soup();
    await at.share(url);
    const opened = await at.remove(url);
    expect(opened.access).toBe("private");
    expect(await new Promise((resolve) => opened.restore(resolve))).toMatchObject({
      shared: false,
    });
    expect(await at.readers(url)).toEqual([]);
    const { url: second } = await at.add(data("Toast"));
    expect((await at.remove(second)).access).toBe("private");
  });
  it("closes the picture for a private recipe that still shows it", async () => {
    const { url, data: saved } = await soup();
    await at.add(data("Soup (copy)", { image: saved.image }));
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    (await at.remove(url)).forget();
    expect(await at.readers(saved.image)).toEqual([]);
    expect((await at.session.fetch(saved.image as string)).ok).toBe(true);
  });
  it("says so when that picture can't be closed", async () => {
    const { url, data: saved } = await soup();
    await at.add(data("Soup (copy)", { image: saved.image }));
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    at.refuse((method, address) =>
      method === "PUT" && address.endsWith(".webp.acl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await at.remove(url);
    expect(at.errors).toHaveBeenCalledWith(expect.any(PictureAccessError));
    // Without another recipe that shows it, the picture is about to go anyway.
    at.errors.mockClear();
    const alone = await at.add(data("Jam"), picture("jam"));
    at.refuse(() => undefined);
    await (await at.share(alone.url)).setPerson(alone.url, BOB, "viewer");
    at.refuse((method, address) =>
      method === "PUT" && address.endsWith(".webp.acl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await at.remove(alone.url);
    expect(at.errors).not.toHaveBeenCalled();
  });
  it("says when it couldn't tell who the recipe was shared with, and restores it privately", async () => {
    const { url } = await soup();
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    at.refuse((_method, address) =>
      address === `${url}.acl` ? new Response(null, { status: 503 }) : undefined,
    );
    const removed = await at.remove(url);
    expect(removed.access).toBe("unknown");
    at.refuse(() => undefined);
    expect(await new Promise((resolve) => removed.restore(resolve))).toMatchObject({
      shared: false,
    });
    expect(await at.readers(url)).toEqual([]);
  });
  it("restores it privately, picture included, when the pod won't take the access back", async () => {
    const { url, data: saved } = await soup();
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    const removed = await at.remove(url);
    let written = false;
    at.refuse((method, address) => {
      if (method !== "PUT" || address !== `${url}.acl`) return undefined;
      written = true;
      return new Response(null, { status: 500 });
    });
    expect(await new Promise((resolve) => removed.restore(resolve))).toMatchObject({
      shared: false,
    });
    expect(written).toBe(true);
    expect(at.record(url).data.name).toBe("Soup");
    expect(await at.readers(url)).toEqual([]);
    expect(await at.readers(saved.image)).toEqual([]);
  });
  it("reports a picture left open by a restore that failed half way", async () => {
    const { url } = await soup();
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    const removed = await at.remove(url);
    let blocked = false;
    at.refuse((method, address) => {
      if (method === "PUT" && address === `${url}.acl`) blocked = true;
      return blocked && address.includes(".acl") ? new Response(null, { status: 500 }) : undefined;
    });
    expect(await new Promise((resolve) => removed.restore(resolve))).toMatchObject({
      shared: false,
    });
    expect(at.errors).toHaveBeenCalledWith(expect.any(PictureAccessError));
  });
  it("never replaces access rules that are already there", async () => {
    const { url } = await soup();
    const adapter = await at.share(url);
    await adapter.setPerson(url, BOB, "viewer");
    const before = (await at.sharing.read(url)) as Access;
    await at.sharing.restore(url, before);
    await adapter.setPerson(url, CARA, "viewer");
    await expect(at.sharing.restore(url, before)).rejects.toMatchObject({ code: "conflict" });
    expect(await at.readers(url)).toEqual([BOB, CARA]);
  });
  it("closes or deletes the picture after Recipes has closed, without a word", async () => {
    const { url, data: saved } = await soup();
    const copy = await at.add(data("Soup (copy)", { image: saved.image }));
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    at.state.remove(url);
    at.state.remove(copy.url);
    at.state.dispose();
    await vi.waitFor(async () =>
      expect((await at.session.fetch(saved.image as string)).status).toBe(404),
    );
    expect(at.lost).not.toHaveBeenCalled();
    expect(at.errors).not.toHaveBeenCalled();
  });
  it("shows no message about a picture once Recipes has closed", async () => {
    const { url, data: saved } = await soup();
    await at.add(data("Soup (copy)", { image: saved.image }));
    await (await at.share(url)).setPerson(url, BOB, "viewer");
    const refused = vi.fn();
    at.refuse((method, address) => {
      if (method !== "PUT" || !address.endsWith(".webp.acl")) return undefined;
      refused();
      return new Response(null, { status: 500 });
    });
    const edited = at.edit(url, {}, picture("two"));
    at.state.dispose();
    await vi.waitFor(() => expect(refused).toHaveBeenCalled());
    await Promise.race([edited, new Promise((resolve) => setTimeout(resolve, 50))]);
    expect(at.errors).not.toHaveBeenCalled();
  });
});
