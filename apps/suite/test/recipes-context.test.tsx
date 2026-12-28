// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  openRecipeStore,
  type RecipeData,
  RecipePrivacyError,
  type RecipeStore,
} from "@jeswr/solid-recipe";
import { CapabilitiesError } from "@jeswr/storage-capabilities";
import { StorageError } from "@jeswr/storage-client";
import { toast } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/recipes/demo/sample";
import { isoDay, weekDays } from "../src/apps/recipes/lib/recipes";
import { copyKey, deviceKey, LIST_CHANGES_PREFIX } from "../src/apps/recipes/state/device";
import { PictureAccessError } from "../src/apps/recipes/state/recipe-state";
import {
  RecipesProvider,
  useRecipeReader,
  useRecipes,
  useShopping,
} from "../src/apps/recipes/state/recipes-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { beforeSignOut } from "../src/shell/session/sign-out-cleanup";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("@jeswr/solid-recipe", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-recipe")>()),
  openRecipeStore: vi.fn(),
}));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ app, children }: { app: string; children: ReactNode }) => (
    <main data-frame={app}>{children}</main>
  ),
  AppHeading: () => null,
}));
vi.mock("../src/apps/recipes/demo/sample", () => ({ ensureSample: vi.fn(async () => {}) }));
vi.mock("@jeswr/suite-ui", () => ({
  toast: { error: vi.fn(), warning: vi.fn() },
  LoadingSkeleton: () => h("p", { children: "Loading" }),
  ErrorState: ({ actions }: { actions: { retry: () => void } }) =>
    h("button", { onClick: actions.retry, children: "Retry" }),
}));
const data: RecipeData = { name: "Soup", ingredients: [], instructions: [] };
function fixture() {
  const heard = new Set<(url?: string) => void>();
  const stop = vi.fn();
  const session = {
    mode: "demo",
    webId: "https://pod.example/profile#me",
    storageUrl: "https://pod.example/",
    fetch: vi.fn(),
    subscribe: (listener: () => void) => {
      heard.add(listener);
      return () => {
        heard.delete(listener);
        if (!heard.size) stop();
      };
    },
  } as unknown as PodSession;
  const store: RecipeStore = {
    container: "https://pod.example/recipes/",
    list: vi.fn(async () => ({ recipes: [], plans: [], skipped: [] })),
    create: vi.fn(async () => {
      throw new Error("save failed");
    }),
    update: vi.fn(),
    savePlan: vi.fn(),
    remove: vi.fn(),
    ownsPicture: () => false,
    addPicture: vi.fn(),
    readPicture: vi.fn(),
    removePicture: vi.fn(),
    changePlan: vi.fn(),
    readShoppingList: vi.fn(),
    changeShoppingList: vi.fn(),
  };
  const notify = (url?: string) => {
    for (const listener of heard) listener(url);
  };
  return { session, store, stop, notify };
}
it("opens a session-scoped store, subscribes, surfaces registration/write failures and disposes", async () => {
  const { session, store, stop, notify } = fixture();
  store.registrationError = new Error("index");
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let current: ReturnType<typeof useRecipes> | undefined;
  function Consumer() {
    current = useRecipes();
    return h("p", { children: current.status });
  }
  const view = await mount(h(RecipesProvider, { session, children: h(Consumer) }));
  await act(async () => {
    await vi.waitFor(() => expect(current?.status).toBe("ready"));
  });
  expect(toast.warning).toHaveBeenCalledWith(
    expect.stringContaining("other apps may not find them yet"),
  );
  await act(async () => {
    notify();
  });
  expect(store.list).toHaveBeenCalledTimes(2);
  await act(async () => {
    current?.actions.save(data);
  });
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Couldn't save"));
  await act(async () => view.unmount());
  expect(stop).toHaveBeenCalledOnce();
});
it("offers retry after an opening error", async () => {
  const { session, store } = fixture();
  vi.mocked(openRecipeStore)
    .mockRejectedValueOnce(new Error("network"))
    .mockResolvedValueOnce(store);
  const view = await mount(
    h(RecipesProvider, { session, children: h("p", { children: "Opened" }) }),
  );
  await act(async () => {
    await vi.waitFor(() => expect(view.host.textContent).toContain("Retry"));
    expect(view.host.querySelector("[data-frame=recipes]")).not.toBeNull();
  });
  await act(async () => {
    view.host.querySelector("button")?.click();
  });
  await act(async () => {
    await vi.waitFor(() => expect(view.host.textContent).toContain("Opened"));
  });
});

// Closing the page on a change that had not reached the pod lost it without a word.
it("asks before the page closes while a recipe is saved, also after leaving Recipes", async () => {
  const { session, store } = fixture();
  const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  let save = () => {};
  vi.mocked(store.create).mockImplementationOnce(
    (value) =>
      new Promise((resolve) => {
        save = () => resolve({ url: `${store.container}soup`, etag: '"1"', data: value });
      }),
  );
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let current: ReturnType<typeof useRecipes> | undefined;
  function Consumer() {
    current = useRecipes();
    return null;
  }
  const view = await mount(h(RecipesProvider, { session, children: h(Consumer) }));
  expect(asks()).toBe(false);
  await act(async () => {
    current?.actions.save(data);
  });
  expect(asks()).toBe(true);
  await view.unmount();
  expect(asks()).toBe(true);
  await act(async () => save());
  expect(asks()).toBe(false);
});

it("says when a picture's access couldn't follow its recipe", async () => {
  const { session, store } = fixture();
  vi.mocked(store.create).mockRejectedValueOnce(new PictureAccessError("hidden"));
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let current: ReturnType<typeof useRecipes> | undefined;
  function Consumer() {
    current = useRecipes();
    return null;
  }
  await mount(h(RecipesProvider, { session, children: h(Consumer) }));
  await act(async () => {
    current?.actions.save(data);
  });
  expect(toast.error).toHaveBeenLastCalledWith(new PictureAccessError("hidden").message);
});

it("gives a recipe on screen its reader, and refuses to guess one", async () => {
  const { session, store } = fixture();
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let reader: ReturnType<typeof useRecipeReader> | undefined;
  function Page() {
    reader = useRecipeReader();
    return null;
  }
  await mount(h(RecipesProvider, { session, children: h(Page) }));
  await act(async () => {
    await vi.waitFor(() => expect(reader?.webId).toBe(session.webId));
  });
  await expect(mount(h(Page))).rejects.toThrow("RecipeReaderProvider is required");
});

it("explains privacy refusals and edit conflicts without exposing pod URLs", async () => {
  const { session, store } = fixture();
  vi.mocked(store.create)
    .mockRejectedValueOnce(new RecipePrivacyError())
    .mockRejectedValueOnce(
      new StorageError("precondition-failed", { method: "PUT", url: session.storageUrl }),
    )
    .mockRejectedValueOnce(new StorageError("network", { method: "PUT", url: session.storageUrl }));
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let current: ReturnType<typeof useRecipes> | undefined;
  function Consumer() {
    current = useRecipes();
    return null;
  }
  await mount(h(RecipesProvider, { session, children: h(Consumer) }));
  for (const message of ["owner-only access", "This changed somewhere else", "Couldn't save"]) {
    await act(async () => {
      current?.actions.save(data);
    });
    expect(toast.error).toHaveBeenLastCalledWith(expect.stringContaining(message));
  }
});

it("opens a live session through discovery and rejects use outside its provider", async () => {
  const { session, store } = fixture();
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  const live = { ...session, mode: "solid" } as PodSession;
  const view = await mount(
    h(RecipesProvider, { session: live, children: h("p", { children: "Live recipes" }) }),
  );
  await act(async () => {
    await vi.waitFor(() => expect(view.host.textContent).toContain("Live recipes"));
  });
  expect(vi.mocked(openRecipeStore).mock.calls.at(-1)?.[0].protocol).toBeUndefined();
  function Orphan() {
    useRecipes();
    return null;
  }
  await expect(mount(h(Orphan))).rejects.toThrow("RecipesProvider is required");
});

it("ignores a session opening that resolves after unmount", async () => {
  const { session, store } = fixture();
  let finish!: (value: RecipeStore) => void;
  vi.mocked(openRecipeStore).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = await mount(h(RecipesProvider, { session, children: null }));
  await view.unmount();
  await act(async () => {
    finish(store);
  });
  expect(store.list).not.toHaveBeenCalled();
});

it("ignores a seed completion or opening error after the session is gone", async () => {
  const { session, store } = fixture();
  let seeded!: () => void;
  vi.mocked(ensureSample).mockReturnValueOnce(
    new Promise((resolve) => {
      seeded = resolve;
    }),
  );
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  const view = await mount(h(RecipesProvider, { session, children: null }));
  await view.unmount();
  await act(async () => {
    seeded();
  });
  expect(store.list).not.toHaveBeenCalled();
  let fail!: (error: Error) => void;
  vi.mocked(openRecipeStore).mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      fail = reject;
    }),
  );
  const second = await mount(h(RecipesProvider, { session, children: null }));
  await second.unmount();
  await act(async () => {
    fail(new Error("late"));
  });
});

it("shows recipes before registration settles, then warns only while still open", async () => {
  vi.mocked(toast.warning).mockClear();
  for (const leaves of [false, true]) {
    const { session, store } = fixture();
    let settle!: () => void;
    store.registration = new Promise((resolve) => {
      settle = resolve;
    });
    vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
    let current: ReturnType<typeof useRecipes> | undefined;
    function Consumer() {
      current = useRecipes();
      return null;
    }
    const view = await mount(h(RecipesProvider, { session, children: h(Consumer) }));
    await act(async () => {
      await vi.waitFor(() => expect(current?.status).toBe("ready"));
    });
    expect(toast.warning).toHaveBeenCalledTimes(leaves ? 1 : 0);
    if (leaves) await view.unmount();
    store.registrationError = new Error("index");
    await act(async () => settle());
    expect(toast.warning).toHaveBeenCalledTimes(1);
  }
});

it("leaves no shopping list or timer on the device after signing out", async () => {
  const { session, store } = fixture();
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  const view = await mount(h(RecipesProvider, { session, children: null }));
  const key = deviceKey(session.webId, "shopping");
  localStorage.setItem(key, "{}");
  const account = { webId: session.webId, storageUrl: session.storageUrl, kind: "demo" };
  await act(async () => beforeSignOut(account as never));
  expect(localStorage.getItem(key)).toBeNull();
  await view.unmount();
  expect(beforeSignOut(account as never)).toBeUndefined();
});

it("reads the shopping list when it is looked at, and again when only it has changed", async () => {
  const { session, store, notify } = fixture();
  store.shoppingListUrl = "https://pod.example/recipes/shopping/list";
  vi.mocked(store.readShoppingList).mockResolvedValue({ ownItems: ["Tea"], got: [], amounts: {} });
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let shopping: ReturnType<typeof useShopping> | undefined;
  function List() {
    shopping = useShopping();
    return null;
  }
  function Page() {
    const { status } = useRecipes();
    return status === "ready" ? h(List) : null;
  }
  const view = await mount(h(RecipesProvider, { session, children: h(Page) }));
  await act(async () => {
    await vi.waitFor(() => expect(shopping?.list.ownItems).toEqual(["Tea"]));
  });
  expect(store.readShoppingList).toHaveBeenCalledTimes(1);
  await act(async () => notify(store.shoppingListUrl));
  expect(store.readShoppingList).toHaveBeenCalledTimes(2);
  expect(store.list).toHaveBeenCalledTimes(1);
  await act(async () => notify(`${store.container}soup`));
  expect(store.readShoppingList).toHaveBeenCalledTimes(2);
  expect(store.list).toHaveBeenCalledTimes(2);
  await view.unmount();
  await expect(mount(h(List))).rejects.toThrow("RecipesProvider is required");
});

it("keeps unsent changes to the shopping list when someone signs out", async () => {
  const { session, store } = fixture();
  store.shoppingListUrl = "https://pod.example/recipes/shopping/list";
  vi.mocked(store.readShoppingList).mockRejectedValue(new TypeError("offline"));
  vi.mocked(store.changeShoppingList).mockRejectedValue(new TypeError("offline"));
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let shopping: ReturnType<typeof useShopping> | undefined;
  function List() {
    shopping = useShopping();
    return null;
  }
  const view = await mount(h(RecipesProvider, { session, children: h(List) }));
  await act(async () => void shopping?.change([{ op: "addItem", text: "Milk" }]));
  const queue = `${LIST_CHANGES_PREFIX}${session.webId}:${session.storageUrl}`;
  const account = { webId: session.webId, storageUrl: session.storageUrl, kind: "demo" };
  await act(async () => beforeSignOut(account as never));
  await act(async () => beforeSignOut({ ...account, webId: "https://b.example/#me" } as never));
  await view.unmount();
  expect(localStorage.getItem(queue)).toContain("Milk");
  localStorage.clear();
});

it("says that a meal is full instead of asking to check the connection", async () => {
  const { session, store } = fixture();
  vi.mocked(store.create).mockRejectedValueOnce(new RangeError("One meal can hold 10 recipes"));
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  let current: ReturnType<typeof useRecipes> | undefined;
  function Consumer() {
    current = useRecipes();
    return null;
  }
  await mount(h(RecipesProvider, { session, children: h(Consumer) }));
  await act(async () => {
    current?.actions.save(data);
  });
  expect(toast.error).toHaveBeenLastCalledWith("One meal can hold 10 recipes.");
});

/** A box with a soup planned for this week, whose copy this device keeps. */
async function kept() {
  localStorage.clear();
  const { session, store } = fixture();
  const url = `${store.container}soup`;
  const week = weekDays(isoDay(new Date()))[0] as string;
  store.shoppingListUrl = `${store.container}shopping/list`;
  vi.mocked(store.list).mockResolvedValue({
    recipes: [{ url, etag: '"1"', data }],
    plans: [{ url: `${url}-plan`, etag: '"1"', data: { name: week, monday: `${url}#it` } }],
    skipped: [],
  });
  vi.mocked(store.readShoppingList).mockResolvedValue({ ownItems: ["Tea"], got: [], amounts: {} });
  let box: ReturnType<typeof useRecipes> | undefined;
  let shopping: ReturnType<typeof useShopping> | undefined;
  function Page() {
    box = useRecipes();
    shopping = useShopping();
    return h("p", { children: "Open" });
  }
  const start = () => mount(h(RecipesProvider, { session, children: h(Page) }));
  const until = (status: string) =>
    act(async () => {
      await vi.waitFor(() => expect(box?.status).toBe(status));
    });
  const key = copyKey(session.webId, `box:${session.storageUrl}`);
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  const first = await start();
  await until("ready");
  await act(async () => {
    await vi.waitFor(() => expect(shopping?.list.ownItems).toEqual(["Tea"]));
  });
  await first.unmount();
  return {
    session,
    store,
    start,
    until,
    key,
    box: () => box,
    shopping: () => shopping,
  };
}
const unreachable = () =>
  new StorageError("network", { method: "GET", url: "https://pod.example/" });

it("opens what this device kept when the pod can't be reached, and the box once it can", async () => {
  const { store, start, until, box, shopping } = await kept();
  vi.mocked(openRecipeStore).mockRejectedValue(unreachable());
  const view = await start();
  await until("copy");
  expect(box()?.recipes.map((item) => item.data.name)).toEqual(["Soup"]);
  expect(box()?.plans).toHaveLength(1);
  expect(shopping()?.list.ownItems).toEqual(["Tea"]);
  await act(async () => void shopping()?.change([{ op: "addItem", text: "Milk" }]));
  await act(async () => box()?.actions.save(data));
  expect(toast.error).toHaveBeenLastCalledWith(expect.stringContaining("Couldn't save"));
  // Still nothing: it stays on screen.
  await act(async () => box()?.actions.refresh());
  expect(box()?.status).toBe("copy");
  // Reached, but not all the way.
  vi.mocked(openRecipeStore).mockReset().mockResolvedValue(store);
  vi.mocked(store.list).mockRejectedValueOnce(unreachable());
  await act(async () => box()?.actions.refresh());
  expect(box()?.status).toBe("copy");
  vi.mocked(store.changeShoppingList).mockResolvedValue({
    ownItems: ["Milk", "Tea"],
    got: [],
    amounts: {},
  });
  await act(async () => void window.dispatchEvent(new Event("online")));
  await until("ready");
  expect(shopping()?.list.ownItems).toEqual(["Milk", "Tea"]);
  await act(async () => {
    await vi.waitFor(() => expect(store.changeShoppingList).toHaveBeenCalled());
  });
  expect(vi.mocked(store.changeShoppingList).mock.calls[0]?.[0]).toEqual([
    { op: "addItem", text: "Milk" },
  ]);
  const opened = vi.mocked(openRecipeStore).mock.calls.length;
  await act(async () => void window.dispatchEvent(new Event("online")));
  expect(openRecipeStore).toHaveBeenCalledTimes(opened);
  await view.unmount();
});

it("opens what this device kept when even the pod's features can't be looked up", async () => {
  // A pod that is down while the phone is online failed in another way, and showed only an error.
  const { start, until } = await kept();
  vi.mocked(openRecipeStore).mockRejectedValue(
    new CapabilitiesError("network", "https://pod.example/", "Storage discovery request failed"),
  );
  const view = await start();
  await until("copy");
  await view.unmount();
});

// Nothing is sent before the sign-in is checked, so trying again here did nothing for a minute.
it("has the sign-in checked when the person tries again, with a copy on screen or without", async () => {
  const { session, store } = await kept();
  const retry = vi.fn(async () => {});
  const unverified = { checking: false, retry };
  function Page() {
    return h("p", { children: useRecipes().status });
  }
  const start = (children: ReactNode) =>
    mount(
      h(AccountsContext.Provider, {
        value: { unverified } as unknown as AccountsContextValue,
        children: h(RecipesProvider, { session, children }),
      }),
    );
  vi.mocked(openRecipeStore).mockReset().mockRejectedValue(new TypeError("not checked"));
  let actions: ReturnType<typeof useRecipes>["actions"] | undefined;
  function Actions() {
    actions = useRecipes().actions;
    return h(Page);
  }
  const copy = await start(h(Actions));
  await act(async () => {
    await vi.waitFor(() => expect(copy.host.textContent).toBe("copy"));
  });
  expect(retry).not.toHaveBeenCalled();
  await act(async () => actions?.refresh());
  expect(retry).toHaveBeenCalledOnce();
  await copy.unmount();

  localStorage.clear();
  const none = await start(h(Page));
  await act(async () => {
    await vi.waitFor(() => expect(none.host.textContent).toBe("Retry"));
  });
  vi.mocked(openRecipeStore).mockResolvedValue(store);
  await act(async () => none.host.querySelector("button")?.click());
  expect(retry).toHaveBeenCalledTimes(2);
  await act(async () => {
    await vi.waitFor(() => expect(none.host.textContent).toBe("ready"));
  });
  await none.unmount();
});

it("shows the copy too when the pod answers but its recipes don't come", async () => {
  const { store, start, until } = await kept();
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  vi.mocked(store.list).mockRejectedValueOnce(unreachable());
  const view = await start();
  await until("copy");
  await view.unmount();
});

it("asks again only while the page is looked at", async () => {
  const { start, until } = await kept();
  vi.mocked(openRecipeStore).mockReset().mockRejectedValue(unreachable());
  const view = await start();
  await until("copy");
  const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  expect(openRecipeStore).toHaveBeenCalledTimes(1);
  seen.mockReturnValue("visible");
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  expect(openRecipeStore).toHaveBeenCalledTimes(2);
  await view.unmount();
  seen.mockRestore();
  await act(async () => void window.dispatchEvent(new Event("online")));
  expect(openRecipeStore).toHaveBeenCalledTimes(2);
});

it("shows no copy to someone the pod refuses, or after signing out", async () => {
  const { session, store, start, until, key } = await kept();
  expect(localStorage.getItem(key)).toContain("Soup");
  vi.mocked(openRecipeStore)
    .mockReset()
    .mockRejectedValueOnce(
      new StorageError("forbidden", { method: "GET", url: session.storageUrl, status: 403 }),
    )
    .mockResolvedValueOnce(store);
  const refused = await start();
  await act(async () => {
    await vi.waitFor(() => expect(refused.host.textContent).toBe("Retry"));
  });
  await refused.unmount();
  const view = await start();
  await until("ready");
  const account = { webId: session.webId, storageUrl: session.storageUrl, kind: "demo" };
  await act(async () => beforeSignOut(account as never));
  await act(async () => void window.dispatchEvent(new Event("online")));
  await view.unmount();
  expect(localStorage.getItem(key)).toBeNull();
});

it("leaves nothing behind when it closes while the pod is asked again", async () => {
  const { store, start, until, box } = await kept();
  vi.mocked(openRecipeStore).mockRejectedValueOnce(unreachable());
  const view = await start();
  await until("copy");
  let answer = () => {};
  vi.mocked(openRecipeStore).mockResolvedValueOnce(store);
  vi.mocked(store.list).mockReturnValueOnce(
    new Promise((resolve) => {
      answer = () => resolve({ recipes: [], plans: [], skipped: [] });
    }),
  );
  const before = vi.mocked(openRecipeStore).mock.calls.length;
  await act(async () => void box()?.actions.refresh());
  // One question at a time.
  await act(async () => void box()?.actions.refresh());
  expect(openRecipeStore).toHaveBeenCalledTimes(before + 1);
  const reads = vi.mocked(store.readShoppingList).mock.calls.length;
  await view.unmount();
  await act(async () => answer());
  expect(box()?.status).toBe("copy");
  expect(store.readShoppingList).toHaveBeenCalledTimes(reads);
});
