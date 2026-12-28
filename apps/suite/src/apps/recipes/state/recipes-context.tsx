// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { openRecipeStore, RecipePrivacyError } from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { askWhileSaving } from "@/lib/ask-while-saving";
import { lendFirstLoad } from "@/lib/lend-first-load";
import { changeTouches, reloadOnChange } from "@/lib/pod-reloads";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { reportUnsaved } from "@/shell/lib/unsaved";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { Opening } from "../components/opening";
import { ensureSample } from "../demo/sample";
import { createRecipeSharing, type RecipeSharing } from "../lib/sharing";
import { copyOfBox, isUnreachable, parseBoxCopy, unreachableStore } from "./box-copy";
import { copyKey, forgetDevice, readDevice, writeDevice } from "./device";
import { createPictures, type RecipePictures } from "./pictures";
import {
  createRecipeState,
  NoteNotSavedError,
  PictureAccessError,
  type RecipeState,
} from "./recipe-state";
import { createShoppingState, type ShoppingState } from "./shopping-state";

/** How often a pod that couldn't be reached is asked again. */
const REOPEN_MS = 30_000;

/** Whose recipes and device settings a recipe on screen uses: also without an account. */
export interface RecipeReader {
  /** The account that ticks, timers and choices on this device are kept for. */
  webId: string;
  pictures: RecipePictures;
  /** Whether pictures on other websites load. Default: this account's choice on this device. */
  web?: boolean;
}
const ReaderContext = createContext<RecipeReader | null>(null);
export const RecipeReaderProvider = ReaderContext.Provider;
export function useRecipeReader(): RecipeReader {
  const reader = useContext(ReaderContext);
  if (!reader) throw new Error("RecipeReaderProvider is required");
  return reader;
}

function sayFailure(error: unknown) {
  if (
    error instanceof RecipePrivacyError ||
    error instanceof PictureAccessError ||
    error instanceof NoteNotSavedError
  )
    toast.error(error.message);
  else if (error instanceof StorageError && error.code === "precondition-failed")
    toast.error("This changed somewhere else, so nothing was saved. Reload and try again.");
  // A limit, which trying again wouldn't change.
  else if (error instanceof RangeError) toast.error(`${error.message}.`);
  else toast.error("Couldn't save that change. Check your connection and try again.");
}

interface OpenBox {
  state: RecipeState;
  shopping: ShoppingState;
  pictures: RecipePictures;
  sharing: RecipeSharing;
  session: PodSession;
  reader: RecipeReader;
}
const Context = createContext<OpenBox | null>(null);
export function RecipesProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const [box, setBox] = useState<OpenBox>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Nothing reaches the pod before the sign-in is checked, so trying again checks that too. The
  // suite says "online" once it is, and the box opens.
  const signIn = useOptionalAccounts()?.unverified;
  const unchecked = useRef(signIn);
  useEffect(() => {
    unchecked.current = signIn;
  }, [signIn]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries opening a failed store.
  useEffect(() => {
    let live = true;
    let opening = false;
    let opened: OpenBox | undefined;
    let stop: (() => void) | undefined;
    const key = copyKey(session.webId, `box:${session.storageUrl}`);
    setBox(undefined);
    setError(false);
    const close = () => {
      stop?.();
      opened?.state.dispose();
      opened?.shopping.dispose();
      opened?.pictures.dispose();
    };
    const show = (box: OpenBox, end: () => void) => {
      close();
      [opened, stop] = [box, end];
      setBox(box);
    };
    /** What this device kept, until the pod answers. Whether there was anything. */
    const showCopy = (reason: unknown) => {
      const copy = isUnreachable(reason) ? parseBoxCopy(readDevice(key)) : undefined;
      if (!copy) return false;
      const store = unreachableStore(copy);
      const { recipes, plans } = copy;
      const snapshot = { recipes, plans, skipped: [], status: "copy" as const, pending: 0 };
      const state: RecipeState = {
        ...createRecipeState(store, sayFailure, askWhileSaving()),
        subscribe: () => () => {},
        getSnapshot: () => snapshot,
        refresh: () => {
          void unchecked.current?.retry();
          return open();
        },
      };
      const pictures = createPictures(store);
      const back = () => {
        if (document.visibilityState !== "hidden") void open();
      };
      const timer = setInterval(back, REOPEN_MS);
      addEventListener("online", back);
      document.addEventListener("visibilitychange", back);
      show(
        {
          state,
          shopping: createShoppingState(store, session, askWhileSaving()),
          pictures,
          sharing: createRecipeSharing(session),
          session,
          reader: { webId: session.webId, pictures },
        },
        () => {
          clearInterval(timer);
          removeEventListener("online", back);
          document.removeEventListener("visibilitychange", back);
        },
      );
      return true;
    };
    async function open() {
      if (opening || !live) return;
      opening = true;
      try {
        await openStore();
      } catch (reason) {
        if (live && !opened && !showCopy(reason)) setError(true);
      }
      opening = false;
    }
    async function openStore() {
      const recipes = await openRecipeStore({
        ...session,
        deferRegistration: true,
        ...(session.mode === "demo" ? { protocol: "solid" as const } : {}),
      });
      if (!live) return;
      const { store, take } = lendFirstLoad(recipes, "list");
      await ensureSample(session, store);
      if (!live) return;
      void Promise.resolve(recipes.registration).then(() => {
        if (live && recipes.registrationError) warnRegistrationFailed("Your recipes");
      });
      const listing = take();
      // While a copy is on screen, it stays until there is something newer to show.
      if (opened) await listing;
      if (!live) return;
      const sharing = createRecipeSharing(session);
      const state = createRecipeState(
        recipes,
        sayFailure,
        askWhileSaving(),
        (unsaved) => reportUnsaved(session, unsaved),
        sharing,
      );
      const pictures = createPictures(recipes);
      const reader = { webId: session.webId, pictures };
      const shopping = createShoppingState(recipes, session, askWhileSaving());
      // Nothing is kept once the account signs out, which clears this device's copies.
      let keep = true;
      const keepCopy = () => {
        const { status, pending, ...content } = state.getSnapshot();
        if (!keep || pending || status !== "ready") return;
        const copy = copyOfBox(recipes, content, shopping.getSnapshot().list.amounts);
        if (JSON.stringify(copy) !== JSON.stringify(readDevice(key))) writeDevice(key, copy);
      };
      // A tick on the shopping list is no reason to read every recipe again.
      const list = recipes.shoppingListUrl;
      const folder = list && new URL(".", list).href;
      const stops = [
        reloadOnChange(
          session,
          () => state.refresh(),
          (url) => !folder || !url?.startsWith(folder),
        ),
        reloadOnChange(
          session,
          () => shopping.refresh(),
          (url) => !!folder && changeTouches(url, [folder]),
        ),
        state.subscribe(keepCopy),
        shopping.subscribe(keepCopy),
        onBeforeSignOut(async (account) => {
          if (account.webId === session.webId) keep = false;
        }),
      ];
      show({ state, shopping, pictures, sharing, session, reader }, () => {
        for (const end of stops) end();
      });
      await state.refresh(() => listing);
      await listing.catch((reason) => live && showCopy(reason));
    }
    void open();
    return () => {
      live = false;
      close();
    };
  }, [session, attempt]);
  // Signing out while Recipes is open leaves no copy of the shopping list and no timer behind.
  useEffect(
    () =>
      onBeforeSignOut(async (account) => {
        if (account.webId === box?.session.webId) box.shopping.forget();
        forgetDevice(account.webId);
      }),
    [box],
  );
  if (!box)
    return (
      <Opening>
        {error ? (
          <ErrorState
            error="unreachable"
            actions={{
              retry: () => {
                void signIn?.retry();
                setAttempt((value) => value + 1);
              },
            }}
          />
        ) : (
          <LoadingSkeleton preset="grid" label="Opening your recipes" />
        )}
      </Opening>
    );
  return (
    <Context value={box}>
      <ReaderContext value={box.reader}>{children}</ReaderContext>
    </Context>
  );
}
export function useRecipes() {
  useDateRefresh();
  const box = useContext(Context);
  if (!box) throw new Error("RecipesProvider is required");
  const { state, pictures, sharing, session } = box;
  const snapshot = useSyncExternalStore(state.subscribe, state.getSnapshot, state.getSnapshot);
  return { ...snapshot, actions: state, pictures, sharing, session };
}
/** The shopping list, read from the pod when something first shows it. */
export function useShopping() {
  const box = useContext(Context);
  if (!box) throw new Error("RecipesProvider is required");
  const { shopping } = box;
  useEffect(() => shopping.open(), [shopping]);
  const snapshot = useSyncExternalStore(
    shopping.subscribe,
    shopping.getSnapshot,
    shopping.getSnapshot,
  );
  return {
    ...snapshot,
    change: shopping.change,
    addRecipe: shopping.addRecipe,
    retry: shopping.retry,
  };
}
