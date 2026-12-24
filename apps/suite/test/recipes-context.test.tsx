// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  openRecipeStore,
  type RecipeData,
  RecipePrivacyError,
  type RecipeStore,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { toast } from "@jeswr/suite-ui";
import { expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/recipes/demo/sample";
import { deviceKey, LIST_CHANGES_PREFIX } from "../src/apps/recipes/state/device";
import { PictureAccessError } from "../src/apps/recipes/state/recipe-state";
import {
  RecipesProvider,
  useRecipeReader,
  useRecipes,
  useShopping,
} from "../src/apps/recipes/state/recipes-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { beforeSignOut } from "../src/shell/session/sign-out-cleanup";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("@jeswr/solid-recipe", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-recipe")>()),
  openRecipeStore: vi.fn(),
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
  expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("Type Index"));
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
