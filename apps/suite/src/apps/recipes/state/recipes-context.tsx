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
import { forgetDevice } from "./device";
import { createPictures, type RecipePictures } from "./pictures";
import { createRecipeState, type RecipeState } from "./recipe-state";

interface OpenBox {
  state: RecipeState;
  pictures: RecipePictures;
  session: PodSession;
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
        const state = createRecipeState(
          recipes,
          (error) => {
            if (error instanceof RecipePrivacyError) toast.error(error.message);
            else if (error instanceof StorageError && error.code === "precondition-failed")
              toast.error(
                "This changed somewhere else, so nothing was saved. Reload and try again.",
              );
            else toast.error("Couldn't save that change. Check your connection and try again.");
          },
          askWhileSaving(),
          (unsaved) => reportUnsaved(session, unsaved),
        );
        opened = { state, pictures: createPictures(recipes), session };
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
  return <Context value={box}>{children}</Context>;
}
export function useRecipes() {
  useDateRefresh();
  const box = useContext(Context);
  if (!box) throw new Error("RecipesProvider is required");
  const { state, pictures, session } = box;
  const snapshot = useSyncExternalStore(state.subscribe, state.getSnapshot, state.getSnapshot);
  return { ...snapshot, actions: state, pictures, session };
}
