// AUTHORED-BY Claude Opus 5.6
// Sharing in Recipes as people see it: what the owner is told, and someone else's recipe.
import "./drive-ui-dom";

import {
  type RecipeData,
  type RecipeRecord,
  type RecipeStore,
  serializeRecipe,
} from "@jeswr/solid-recipe";
import { toast } from "@jeswr/suite-ui";
import { type ReactNode, useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { PublicRecipePage } from "../src/apps/recipes/components/public-recipe";
import { RecipeForm } from "../src/apps/recipes/components/recipe-form";
import { RecipesApp } from "../src/apps/recipes/components/recipes-app";
import { describeAccess, shareNotice } from "../src/apps/recipes/components/share-recipe";
import { shrinkPicture } from "../src/apps/recipes/components/shrink-picture";
import { HOME, type RecipesRoute, routeHref } from "../src/apps/recipes/lib/address";
import { openedKey, SHARED_PATH, sharedHref } from "../src/apps/recipes/lib/shared-recipe";
import type { Access, RecipeSharing } from "../src/apps/recipes/lib/sharing";
import { createPictures, type RecipePictures } from "../src/apps/recipes/state/pictures";
import { createRecipeState, type RecipeState } from "../src/apps/recipes/state/recipe-state";
import { RecipeReaderProvider } from "../src/apps/recipes/state/recipes-context";
import { DEMO_ROOT } from "../src/lib/demo-pod/seed";
import { readAgreements, withdrawAgreement } from "../src/lib/other-pods/agreements";
import { readOpenedItems, rememberOpenedItem } from "../src/lib/other-pods/opened-items";
import { sharedTransport } from "../src/lib/other-pods/transport";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";

const MINE = "https://bob.example/recipes/";
const url = "https://93.184.216.34/recipes/soup.ttl";
const image = "https://93.184.216.34/recipes/pictures/soup.webp";
const ownImage = `${MINE}pictures/toast.webp`;

/** What the other pod answers: anonymously until `granted` names an address. */
const granted = new Set<string>();
const pod = new Map<string, { type: string; body: string; private?: boolean }>();
const asked = vi.fn();
const answer = async (input: RequestInfo | URL) => {
  const address = String(input);
  asked(address);
  const file = pod.get(address);
  if (!file) return new Response("", { status: 404 });
  if (file.private && !granted.has(address)) return new Response("", { status: 401 });
  return new Response(file.body, { headers: { "content-type": file.type, etag: '"1"' } });
};
const session = {
  mode: "solid",
  webId: "https://bob.example/profile/card#me",
  storageUrl: "https://bob.example/",
  fetch: answer,
  publicFetch: answer,
  grantResource: vi.fn(async (address: string) => {
    granted.add(address);
    return { revoke: () => granted.delete(address) };
  }),
};
let signedIn = true;
let state: RecipeState;
let pictures: RecipePictures;
let sharing: RecipeSharing;
vi.mock("../src/apps/recipes/state/recipes-context", async (original) => {
  const real = await original<typeof import("../src/apps/recipes/state/recipes-context")>();
  return {
    ...real,
    RecipesProvider: ({ children }: { children: ReactNode }) =>
      h(real.RecipeReaderProvider, { value: { webId: session.webId, pictures }, children }),
    useRecipes: () => ({
      ...useSyncExternalStore(state.subscribe, state.getSnapshot),
      actions: state,
      pictures,
      sharing,
      session,
    }),
  };
});
const moved = new Set<() => void>();
const move =
  (kind: "pushState" | "replaceState") =>
  (...args: Parameters<History["pushState"]>) => {
    window.history[kind](...args);
    for (const listener of moved) listener();
  };
vi.stubGlobal("location", window.location);
vi.stubGlobal("history", {
  pushState: move("pushState"),
  replaceState: move("replaceState"),
  back: () => window.history.back(),
});
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          moved.add(listener);
          return () => moved.delete(listener);
        },
        () => window.location.search,
      ),
    ),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => (signedIn ? { status: "ready", session } : { status: "signed-out" }),
}));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({ children }: { children: ReactNode }) => h("main", { children }),
  AppHeading: ({ children }: { children: ReactNode }) => h("h1", { children }),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/apps/drive/state/foreign-owner", () => ({
  useForeignOwner: (_session: unknown, _url: string, ask: boolean) => (ask ? "Alice" : undefined),
}));
vi.mock("../src/apps/recipes/components/shrink-picture", () => ({
  shrinkPicture: vi.fn(async (picture: Blob) => picture),
}));
vi.mock("@/shell/share", async (original) => ({
  ...(await original<typeof import("@/shell/share")>()),
  ShareDialog: ({ notice, suiteHref, onSaved }: Record<string, never>) =>
    h("div", {
      role: "dialog",
      children: [
        h("p", { key: "href", children: suiteHref }),
        h("div", { key: "notice", children: notice }),
        h("button", { key: "save", type: "button", onClick: onSaved, children: "Done" }),
      ],
    }),
}));

const written = (picture = image) =>
  serializeRecipe(url, {
    name: "Soup",
    ingredients: ["2 eggs"],
    instructions: ["Simmer for 20 minutes"],
    image: picture,
  });
let turtle: string;
const toastData: RecipeData = {
  name: "Toast",
  ingredients: ["2 slices of bread"],
  instructions: ["Toast"],
  favourite: false,
  image: ownImage,
};
const mine: RecipeRecord = { url: `${MINE}toast.ttl`, etag: '"1"', data: toastData };
const NONE = { access: undefined, picture: { hidden: false, exposed: false } };
const access = (more: Partial<Access> = {}): Access => ({
  people: [],
  groups: [],
  link: true,
  rules: { url: `${mine.url}.acl`, body: "", type: "text/turtle" },
  ...more,
});

let store: ReturnType<typeof box>;
function box() {
  return {
    container: MINE,
    list: vi.fn(async () => ({ recipes: [mine], plans: [], skipped: [] })),
    create: vi.fn(async (data: RecipeData) => ({ url: `${MINE}copy.ttl`, etag: '"1"', data })),
    update: vi.fn(async (original: RecipeRecord, data: RecipeData) => ({ ...original, data })),
    savePlan: vi.fn(),
    remove: vi.fn(async () => undefined),
    ownsPicture: (address: string) => address.startsWith(MINE),
    addPicture: vi.fn(async () => `${MINE}pictures/copy.webp`),
    readPicture: vi.fn(async () => new Blob(["toast"], { type: "image/webp" })),
    removePicture: vi.fn(async () => undefined),
  };
}
beforeEach(async () => {
  localStorage.clear();
  granted.clear();
  pod.clear();
  asked.mockClear();
  router.replace.mockClear();
  session.grantResource.mockClear();
  signedIn = true;
  turtle = await written();
  pod.set(url, { type: "text/turtle", body: turtle });
  pod.set(image, { type: "image/webp", body: "picture" });
  store = box();
  state = createRecipeState(store as unknown as RecipeStore, vi.fn());
  pictures = createPictures(store as unknown as RecipeStore);
  sharing = {
    read: vi.fn(async () => access()),
    check: vi.fn(async () => NONE),
    lend: vi.fn(async () => {}),
    withdraw: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
  };
  await state.refresh();
  window.history.replaceState(null, "", "/recipes");
});
const visit = (route: Partial<RecipesRoute>, path?: string) =>
  window.history.replaceState(null, "", routeHref({ ...HOME, ...route }, path));
/** Wait for what the page shows, however long this machine takes to get there. */
const until = (check: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => {});
      check();
    },
    { timeout: 20_000, interval: 5 },
  );
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
const open = async (component: typeof RecipesApp) => {
  const view = await mount(h(component));
  await until(() => expect(text()).not.toContain("Opening the recipe"));
  await settle();
  return view;
};
const find = (name: string) =>
  [...document.querySelectorAll("button, a")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
  );
const button = (name: string) => {
  const element = find(name);
  if (!element) throw new Error(`Missing button: ${name}. ${document.body.textContent}`);
  return element;
};
const text = () => document.body.textContent ?? "";

it("says in the share dialog which personal details go with a recipe", async () => {
  const say = async (data: Partial<RecipeData>, inPod = false) => {
    const view = await mount(
      h("div", { children: shareNotice({ ...mine, data: { ...toastData, ...data } }, inPod) }),
    );
    const words = view.host.textContent;
    await view.unmount();
    return words;
  };
  expect(await say({ rating: 4, favourite: true })).toContain(
    "including your rating, that it's a favourite and when you added and last changed it.",
  );
  expect(await say({ instructions: ["Toast", "Notes:", "Less butter"] })).toContain(
    "including your notes and when you added",
  );
  const plain = await say({});
  expect(plain).toContain("including when you added and last changed it.");
  expect(plain).not.toContain("rating");
  expect(plain).toContain("Its picture is shared with it.");
  // A picture from elsewhere in the pod belongs to something else, so it stays as it is.
  expect(await say({ image: "https://bob.example/photos/a.jpg" }, true)).toContain(
    "it isn't shared",
  );
  expect(await say({ image: "https://food.example/a.jpg" })).not.toContain("picture");
});

it("names who can open a shared recipe", () => {
  const person = { webId: "https://a.example/#me", role: "viewer" } as Access["people"][number];
  expect(describeAccess(access())).toBe("Anyone with the link can open this recipe.");
  expect(describeAccess(access({ link: false, people: [person] }))).toBe("Shared with 1 person.");
  expect(
    describeAccess(access({ link: false, people: [person, person], groups: ["https://g/#g"] })),
  ).toBe("Shared with 2 people and 1 group.");
  expect(describeAccess(access({ link: false, groups: ["a", "b"] }))).toBe("Shared with 2 groups.");
});

it("shares from the recipe's page with a link to its own page, then checks who can open it", async () => {
  visit({ recipe: mine.url });
  await open(RecipesApp);
  expect(text()).not.toContain("can open this recipe");
  await click(button("Share"));
  expect(document.querySelector("[role=dialog]")?.textContent).toContain(sharedHref(mine.url));
  vi.mocked(sharing.check).mockResolvedValue({ ...NONE, access: access() });
  await click(button("Done"));
  await settle();
  expect(text()).toContain("Anyone with the link can open this recipe.");
});

it("shares a hidden picture with the recipe's readers only when its owner asks", async () => {
  const readers = access();
  vi.mocked(sharing.check).mockResolvedValue({
    access: readers,
    picture: { hidden: true, exposed: false },
  });
  visit({ recipe: mine.url });
  await open(RecipesApp);
  expect(text()).toContain("People you shared this recipe with can't see its picture.");
  expect(sharing.lend).not.toHaveBeenCalled();
  vi.mocked(sharing.lend).mockRejectedValueOnce(new Error("offline"));
  await click(button("Share the picture"));
  await settle();
  expect(document.querySelector("[role=alert].recipes-form-error")?.textContent).toContain(
    "Couldn't change who can see the picture.",
  );
  vi.mocked(sharing.check).mockResolvedValue({ ...NONE, access: readers });
  await click(button("Share the picture"));
  await settle();
  expect(sharing.lend).toHaveBeenLastCalledWith(ownImage, readers);
  expect(find("Share the picture")).toBeUndefined();
  expect(document.querySelector("[role=alert].recipes-form-error")).toBeNull();
});

it("makes a picture that more people can open match its recipe with one press", async () => {
  vi.mocked(sharing.check).mockResolvedValue({
    access: undefined,
    picture: { hidden: false, exposed: true },
  });
  visit({ recipe: mine.url });
  await open(RecipesApp);
  await click(button("Make the picture private to match"));
  await settle();
  expect(sharing.withdraw).toHaveBeenCalledExactlyOnceWith(ownImage, expect.anything(), [mine.url]);
});

it("says when it couldn't check who can open a recipe, and checks again", async () => {
  vi.mocked(sharing.check).mockRejectedValueOnce(new Error("offline"));
  visit({ recipe: mine.url });
  await open(RecipesApp);
  expect(text()).toContain("Couldn't check who can open this recipe.");
  await click(button("Check again"));
  await settle();
  expect(text()).not.toContain("Couldn't check");
});

it("says beside a new photo that it is shared with the recipe", async () => {
  const words = "You've shared this recipe, so the new photo is shared with it.";
  const form = async (shared: boolean) => {
    const view = await mount(
      h(RecipeReaderProvider, {
        value: { webId: session.webId, pictures },
        children: h(RecipeForm, {
          title: "Edit recipe",
          initial: toastData,
          unsaved: false,
          offline: false,
          saving: false,
          shared,
          onClose: vi.fn(),
          onSave: vi.fn(),
        }),
      }),
    );
    expect(text()).not.toContain(words);
    const input = document.querySelector<HTMLInputElement>("input[type=file]");
    if (!input) throw new Error("No photo field");
    Object.defineProperty(input, "files", {
      value: [new File(["new"], "new.png", { type: "image/png" })],
    });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    const said = text().includes(words);
    await view.unmount();
    return said;
  };
  expect(await form(true)).toBe(true);
  expect(await form(false)).toBe(false);
});

it("waits for the photo to be ready before a recipe can be saved, and keeps the last one chosen", async () => {
  const ready: ((picture: Blob) => void)[] = [];
  const pending = () => new Promise<Blob>((resolve) => ready.push(resolve));
  vi.mocked(shrinkPicture).mockImplementationOnce(pending).mockImplementationOnce(pending);
  const onSave = vi.fn();
  const view = await mount(
    h(RecipeReaderProvider, {
      value: { webId: session.webId, pictures },
      children: h(RecipeForm, {
        title: "New recipe",
        initial: toastData,
        offline: false,
        saving: false,
        onClose: vi.fn(),
        onSave,
      }),
    }),
  );
  const input = document.querySelector<HTMLInputElement>("input[type=file]") as HTMLInputElement;
  const choose = (name: string) =>
    act(async () => {
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [new File([name], name, { type: "image/png" })],
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  await choose("first.png");
  await choose("second.png");
  const waiting = button("Adding the photo…") as HTMLButtonElement;
  expect(waiting.disabled).toBe(true);
  const second = new Blob(["second"], { type: "image/webp" });
  await act(async () => ready[1]?.(second));
  await act(async () => ready[0]?.(new Blob(["first"], { type: "image/webp" })));
  await settle();
  const form = document.querySelector<HTMLFormElement>("form.recipes-form") as HTMLFormElement;
  expect((button("Save recipe") as HTMLButtonElement).disabled).toBe(false);
  // This DOM can't collect a form's fields.
  const { FormData: real } = globalThis;
  globalThis.FormData = class {
    get = (name: string) => (name === "name" ? "Toast" : "");
  } as never;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  globalThis.FormData = real;
  expect(onSave).toHaveBeenCalledWith(expect.anything(), second);
  await view.unmount();
});

it("opens someone else's recipe to cook from, names them, and offers no way to change it", async () => {
  visit({ recipe: url });
  await open(RecipesApp);
  expect(document.querySelector("h1")?.textContent).toBe("Soup");
  expect(text()).toContain("Alice (93.184.216.34) shared this recipe.");
  await click(button("Make more"));
  await click(button("Make more"));
  expect(text()).toContain("4 eggs");
  expect(document.querySelector(".recipes-detail img")).toBeTruthy();
  for (const name of ["Edit", "Share", "More actions", "Add to favourites", "Plan"])
    expect(find(name), name).toBeUndefined();
  await click(button("Start cooking"));
  expect(find("Start 20 min timer")).toBeTruthy();
  // Everything asked for is the recipe and its picture.
  expect(new Set(asked.mock.calls.flat())).toEqual(new Set([url, image]));
  expect(store.create).not.toHaveBeenCalled();
});

it("lists recipes opened from other people, and takes one off the list", async () => {
  visit({ recipe: url });
  const first = await open(RecipesApp);
  await first.unmount();
  window.history.replaceState(null, "", "/recipes");
  await open(RecipesApp);
  expect(text()).toContain("Opened from other people");
  expect(button("Soup").getAttribute("href")).toBe(routeHref({ ...HOME, recipe: url }));
  localStorage.setItem(
    `suite.agreed-addresses.v1:${JSON.stringify([session.webId, session.storageUrl])}`,
    JSON.stringify([{ url, kind: "recipe", addresses: [url], agreed: 1 }]),
  );
  expect(readAgreements(session)).toHaveLength(1);
  await click(button("Remove Soup from this list"));
  expect(readAgreements(session)).toEqual([]);
  expect(find("Soup")).toBeUndefined();
  expect(readOpenedItems(() => localStorage, openedKey(session.webId))).toEqual([]);
});

it("offers the opened recipes also when the box is empty", async () => {
  rememberOpenedItem(() => localStorage, openedKey(session.webId), { url, name: "", opened: 1 });
  store.list.mockResolvedValue({ recipes: [], plans: [], skipped: [] });
  await state.refresh();
  await open(RecipesApp);
  expect(button("Untitled recipe")).toBeTruthy();
});

it("uses the reader's account only for the address they agree to, first the recipe, then its picture", async () => {
  pod.set(url, { type: "text/turtle", body: turtle, private: true });
  pod.set(image, { type: "image/webp", body: "picture", private: true });
  visit({ recipe: url });
  await open(RecipesApp);
  expect(text()).toContain("This recipe is private");
  expect(session.grantResource).not.toHaveBeenCalled();
  await click(button("Open with your account"));
  await settle();
  expect(document.querySelector("h1")?.textContent).toBe("Soup");
  expect([...granted]).toEqual([url]);
  expect(document.querySelector(".recipes-detail img")).toBeNull();
  await click(button("Open with your account"));
  await settle();
  expect([...granted]).toEqual([url, image]);
  expect(document.querySelector(".recipes-detail img")).toBeTruthy();

  // The next page opens both without asking, until the recipe is taken off the reader's list.
  granted.clear();
  const again = { ...session } as unknown as PodSession;
  expect((await sharedTransport(again)(url)).status).toBe(200);
  expect((await sharedTransport(again)(image)).status).toBe(200);
  expect(session.grantResource).toHaveBeenLastCalledWith(image, { agreedBefore: true });
  expect(readAgreements(session)).toMatchObject([{ url, name: "Soup", kind: "recipe" }]);
  withdrawAgreement(session, url);
  expect((await sharedTransport(again)(url)).status).toBe(401);
  expect((await sharedTransport(again)(image)).status).toBe(401);
});

it("asks nothing of an address that isn't public", async () => {
  visit({ recipe: "http://192.168.1.1/recipes/soup.ttl" });
  await open(RecipesApp);
  expect(text()).toContain("This link can't be opened");
  expect(asked).not.toHaveBeenCalled();
});

it("says when the file isn't a recipe, and leads to it in Drive", async () => {
  pod.set(url, { type: "text/turtle", body: "<#it> a <https://schema.org/Event>." });
  visit({ recipe: url });
  await open(RecipesApp);
  expect(text()).toContain("This isn't a recipe");
  expect(button("Open in Drive")).toBeTruthy();
});

it("loads a picture from another website only when asked", async () => {
  const elsewhere = "https://93.184.216.35/soup.jpg";
  pod.set(url, { type: "text/turtle", body: await written(elsewhere) });
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response("jpg", { headers: { "content-type": "image/jpeg" } }),
    );
  try {
    visit({ recipe: url });
    await open(RecipesApp);
    expect(text()).toContain("Its picture is on 93.184.216.35.");
    expect(fetch).not.toHaveBeenCalled();
    await click(button("Load the picture"));
    await settle();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      elsewhere,
      expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer" }),
    );
  } finally {
    fetch.mockRestore();
  }
});

it("saves a private copy with the picture and its source, and takes it back with Undo", async () => {
  const shown = vi.spyOn(toast, "success");
  visit({ recipe: url });
  await open(RecipesApp);
  await click(button("Save to my recipes"));
  await vi.waitFor(() => expect(store.create).toHaveBeenCalledOnce());
  await settle();
  const saved = store.create.mock.calls[0]?.[0];
  expect(saved).toMatchObject({
    name: "Soup",
    image: `${MINE}pictures/copy.webp`,
    url: `${window.location.origin}${sharedHref(url)}`,
    favourite: false,
  });
  expect(window.location.search).toBe(
    new URL(routeHref({ ...HOME, recipe: `${MINE}copy.ttl` }), window.location.origin).search,
  );
  expect(button("a recipe at 93.184.216.34").getAttribute("href")).toBe(
    routeHref({ ...HOME, recipe: url }),
  );
  const [message, options] = shown.mock.lastCall as unknown as [
    string,
    { action: { label: string; onClick: () => void } },
  ];
  expect([message, options.action.label]).toEqual([
    "Saved to your recipes. This is your copy.",
    "Undo",
  ]);
  await act(async () => options.action.onClick());
  await settle();
  expect(store.remove).toHaveBeenCalledOnce();
  expect(store.removePicture).toHaveBeenCalledWith(`${MINE}pictures/copy.webp`);
  // Back where they were.
  expect(document.querySelector("h1")?.textContent).toBe("Soup");
  expect(text()).toContain("Alice (93.184.216.34) shared this recipe.");
});

it("saves the copy without a picture that can't be read, and says so", async () => {
  pod.delete(image);
  const said = vi.spyOn(toast, "warning");
  visit({ recipe: url });
  await open(RecipesApp);
  await click(button("Save to my recipes"));
  await vi.waitFor(() => expect(store.create).toHaveBeenCalledOnce());
  expect(store.addPicture).not.toHaveBeenCalled();
  expect(store.create.mock.calls[0]?.[0].image).toBeUndefined();
  expect(said).toHaveBeenCalledWith(
    "The recipe's picture couldn't be copied, so your copy has none.",
  );
});

it("says what deleting did to a shared recipe, and what Undo brings back", async () => {
  const deleted = async (read: () => Promise<Access | undefined>, fails = false) => {
    vi.mocked(sharing.read).mockImplementation(read);
    vi.mocked(sharing.restore).mockImplementation(async () => {
      if (fails) throw new Error("refused");
    });
    state = createRecipeState(
      store as unknown as RecipeStore,
      vi.fn(),
      undefined,
      undefined,
      sharing,
    );
    await state.refresh();
    store.create.mockImplementation(async (data) => ({ ...mine, etag: '"1"', data }));
    const success = vi.spyOn(toast, "success").mockClear();
    const warning = vi.spyOn(toast, "warning").mockClear();
    visit({ recipe: mine.url });
    const view = await open(RecipesApp);
    await act(async () => {
      button("More actions").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    const item = [...document.querySelectorAll("[role=menuitem]")].find(
      (entry) => entry.textContent === "Delete",
    );
    await click(item as Element);
    await vi.waitFor(() => expect(success).toHaveBeenCalled());
    const [, options] = success.mock.lastCall as unknown as [
      string,
      { description?: string; action: { onClick: () => void } },
    ];
    await act(async () => options.action.onClick());
    await settle();
    await view.unmount();
    return [options.description, warning.mock.lastCall?.[0] ?? success.mock.lastCall?.[0]];
  };
  expect(await deleted(async () => access())).toEqual([
    "The people you shared it with can't open it any more. Undo shares it with them again.",
    "'Toast' is back",
  ]);
  expect(await deleted(async () => access(), true)).toEqual([
    expect.any(String),
    "'Toast' is back, but only you can open it",
  ]);
  expect(await deleted(async () => Promise.reject(new Error("offline")))).toEqual([
    "We couldn't check who you had shared it with, so Undo brings it back for only you.",
    "'Toast' is back, but only you can open it",
  ]);
  expect(await deleted(async () => undefined)).toEqual([undefined, "'Toast' is back"]);
});

it("opens a link without an account, and leads to signing in to save it", async () => {
  signedIn = false;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(answer);
  try {
    visit({ recipe: url }, SHARED_PATH);
    await open(PublicRecipePage);
    expect(document.querySelector("h1")?.textContent).toBe("Soup");
    for (const [, init] of fetch.mock.calls)
      expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    expect(button("Sign in to save it").getAttribute("href")).toBe(
      `/signin?next=${encodeURIComponent(routeHref({ ...HOME, recipe: url }))}`,
    );
    await click(button("Start cooking"));
    expect(window.location.pathname).toBe(SHARED_PATH);
    await click(button("Start 20 min timer"));
    expect(document.querySelectorAll(".recipes-timers li")).toHaveLength(1);
    // Nothing is remembered for an account that isn't there.
    expect(Object.keys(localStorage).filter((key) => key.startsWith("recipes:opened:"))).toEqual(
      [],
    );
  } finally {
    fetch.mockRestore();
  }
});

it.each([
  ["a private recipe", 401, "This recipe is private"],
  ["a deleted recipe", 404, "This recipe isn't here any more"],
])("says without an account why %s didn't open", async (_name, status, words) => {
  signedIn = false;
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("", { status }));
  try {
    visit({ recipe: url }, SHARED_PATH);
    await open(PublicRecipePage);
    expect(text()).toContain(words);
  } finally {
    fetch.mockRestore();
  }
});

it("says when a shared link is cut short, not public or from the demo", async () => {
  signedIn = false;
  // The demo's address answers nowhere, and no test asks the network.
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
  const says = async (route: Partial<RecipesRoute>, words: string) => {
    visit(route, SHARED_PATH);
    const view = await mount(h(PublicRecipePage));
    await until(() => expect(view.host.textContent).toContain(words));
    await view.unmount();
  };
  try {
    await says({}, "This link is incomplete");
    await says({ recipe: "http://10.0.0.1/soup.ttl" }, "This link can't be opened");
    await says({ recipe: `${DEMO_ROOT}recipes/soup.ttl` }, "This recipe is part of the demo");
  } finally {
    fetch.mockRestore();
  }
}, 30_000);

it("takes someone with an account to the recipe in Recipes", async () => {
  visit({ recipe: url, factor: 2 }, SHARED_PATH);
  await mount(h(PublicRecipePage));
  await until(() =>
    expect(router.replace).toHaveBeenCalledWith(routeHref({ ...HOME, recipe: url, factor: 2 })),
  );
  expect(asked).not.toHaveBeenCalled();
});
