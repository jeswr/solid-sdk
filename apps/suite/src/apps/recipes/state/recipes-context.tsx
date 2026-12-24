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
import { reloadOnChange } from "@/lib/pod-reloads";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { reportUnsaved } from "@/shell/lib/unsaved";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { ensureSample } from "../demo/sample";
import { createRecipeSharing, type RecipeSharing } from "../lib/sharing";
import { forgetDevice } from "./device";
import { createPictures, type RecipePictures } from "./pictures";
import { createRecipeState, PictureAccessError, type RecipeState } from "./recipe-state";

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
          if (live && recipes.registrationError)
            toast.error(
              "Recipes work, but your pod's Type Index could not be updated. Reopen Recipes to try again.",
            );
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
            else toast.error("Couldn't save that change. Check your connection and try again.");
          },
          askWhileSaving(),
          (unsaved) => reportUnsaved(session, unsaved),
          sharing,
        );
        const pictures = createPictures(recipes);
        const reader = { webId: session.webId, pictures };
        opened = { state, pictures, sharing, session, reader };
        setBox(opened);
        stop = reloadOnChange(session, () => state.refresh());
        await state.refresh(take);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
      stop?.();
      opened?.state.dispose();
      opened?.pictures.dispose();
    };
  }, [session, attempt]);
  // Signing out while Recipes is open leaves no shopping list or timer behind.
  useEffect(() => onBeforeSignOut(async (account) => forgetDevice(account.webId)), []);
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
