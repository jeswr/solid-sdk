// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The in-view task filter (06-tasks §1 "Search tasks", §3, §8 `f`). One query per route:
 * navigating to another view starts unfiltered. Views read their rows through
 * `useSearchedViews()`; drag planning, progress and moves keep using every task.
 */
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRoutePathname } from "@/lib/route-params";
import { searchTasks, searchTerms } from "../lib/views/search";
import type { TaskView } from "../lib/views/types";
import { isEditing } from "./add-focus";
import { useTasks } from "./tasks-context";

export interface ViewSearch {
  /** The trimmed query, "" when the view is unfiltered. */
  readonly query: string;
  readonly draft: string;
  readonly open: boolean;
  readonly input: RefObject<HTMLInputElement | null>;
  setDraft(value: string): void;
  /** Open the filter and focus its input. */
  focus(): void;
  /** Clear the query and close the filter. */
  clear(): void;
}

const NO_SEARCH: ViewSearch = {
  query: "",
  draft: "",
  open: false,
  input: { current: null },
  setDraft() {},
  focus() {},
  clear() {},
};
const ViewSearchContext = createContext<ViewSearch>(NO_SEARCH);

/** The `f` key: plain, outside editable fields, dialogs and menus. */
export function isFilterKey(event: KeyboardEvent): boolean {
  return (
    event.key === "f" &&
    !event.defaultPrevented &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.isComposing &&
    !isEditing(event.target)
  );
}

export function ViewSearchProvider({ children }: { children: ReactNode }) {
  const path = useRoutePathname();
  const [state, setState] = useState({ path, draft: "", open: false });
  const input = useRef<HTMLInputElement | null>(null);
  // A different route starts unfiltered (derived, so no stale frame shows the old query).
  const current = state.path === path ? state : { path, draft: "", open: false };
  const setDraft = useCallback((draft: string) => setState({ path, draft, open: true }), [path]);
  const focus = useCallback(() => {
    setState((value) => ({ path, draft: value.path === path ? value.draft : "", open: true }));
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, [path]);
  const clear = useCallback(() => setState({ path, draft: "", open: false }), [path]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!isFilterKey(event)) return;
      event.preventDefault();
      focus();
    };
    addEventListener("keydown", keydown);
    return () => removeEventListener("keydown", keydown);
  }, [focus]);
  const value = useMemo<ViewSearch>(
    () => ({
      query: searchTerms(current.draft).length ? current.draft.trim() : "",
      draft: current.draft,
      open: current.open,
      input,
      setDraft,
      focus,
      clear,
    }),
    [current.draft, current.open, setDraft, focus, clear],
  );
  return <ViewSearchContext value={value}>{children}</ViewSearchContext>;
}

export function useViewSearch(): ViewSearch {
  return useContext(ViewSearchContext);
}

/** Every task matching the current view's filter (all tasks when unfiltered). */
export function useSearchedViews(): readonly TaskView[] {
  const { views } = useTasks();
  const { query } = useViewSearch();
  return useMemo(() => searchTasks(views, query), [views, query]);
}
