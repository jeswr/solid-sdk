// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { openRecipeStore, RecipePrivacyError } from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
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
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { ensureSample } from "../demo/sample";
import { createRecipeSharing, type RecipeSharing } from "../lib/sharing";
import { forgetDevice } from "./device";
import { createPictures, type RecipePictures } from "./pictures";
import { createRecipeState, PictureAccessError, type RecipeState } from "./recipe-state";
import { createShoppingState, type ShoppingState } from "./shopping-state";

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
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries opening a failed store.
  useEffect(() => {
    let live = true;
    let opened: OpenBox | undefined;
    let stop: (() => void) | undefined;
    setBox(undefined);
    setError(false);
    void openRecipeStore({
      ...session,
      deferRegistration: true,
      ...(session.mode === "demo" ? { protocol: "solid" as const } : {}),
    })
      .then(async (recipes) => {
        if (!live) return;
        const { store, take } = lendFirstLoad(recipes, "list");
        await ensureSample(session, store);
        if (!live) return;
        void Promise.resolve(recipes.registration).then(() => {
          if (live && recipes.registrationError) warnRegistrationFailed("Your recipes");
        });
        const sharing = createRecipeSharing(session);
        const state = createRecipeState(
          recipes,
          (error) => {
            if (error instanceof RecipePrivacyError || error instanceof PictureAccessError)
              toast.error(error.message);
            else if (error instanceof StorageError && error.code === "precondition-failed")
              toast.error(
                "This changed somewhere else, so nothing was saved. Reload and try again.",
              );
            // A limit, which trying again wouldn't change.
            else if (error instanceof RangeError) toast.error(`${error.message}.`);
            else toast.error("Couldn't save that change. Check your connection and try again.");
          },
          askWhileSaving(),
          (unsaved) => reportUnsaved(session, unsaved),
          sharing,
        );
        const pictures = createPictures(recipes);
        const reader = { webId: session.webId, pictures };
        const shopping = createShoppingState(recipes, session, askWhileSaving());
        opened = { state, shopping, pictures, sharing, session, reader };
        setBox(opened);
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
        ];
        stop = () => {
          for (const end of stops) end();
        };
        await state.refresh(take);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
      stop?.();
      opened?.state.dispose();
      opened?.shopping.dispose();
      opened?.pictures.dispose();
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
  if (error)
    return (
      <ErrorState error="unreachable" actions={{ retry: () => setAttempt((value) => value + 1) }} />
    );
  if (!box) return <LoadingSkeleton preset="grid" label="Opening your recipes" />;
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
  return { ...snapshot, change: shopping.change, retry: shopping.retry };
}
