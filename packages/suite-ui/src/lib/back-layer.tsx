// AUTHORED-BY Claude Opus 5.6
"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";

export interface BackLayerOptions {
  /** A layer on every screen, not only where people use a Back button. */
  always: boolean;
  /** A dialog or sheet. Its page's address may have opened it; nothing else is opened that way. */
  page: boolean;
}

/**
 * Tells the host that a layer has opened, which Back closes with `close`. Returns the release, for
 * when the layer has closed, or nothing where Back is not to close it.
 */
export type OpenBackLayer = (
  close: () => void,
  options: BackLayerOptions,
) => (() => void) | undefined;

const Host = createContext<OpenBackLayer | undefined>(undefined);

/** Supply the host's history. Without it, Back does what the browser does. */
export const BackLayerProvider = Host.Provider;

export interface BackLayerProps {
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** True: Back closes it on every screen. False: Back never does. */
  backLayer?: boolean | undefined;
}

/** While `open`, Back asks the layer to close with `close`, which may refuse. */
export function useBackLayer(
  open: boolean,
  close: () => void,
  { always = false, page = false }: Partial<BackLayerOptions> = {},
): void {
  const host = useContext(Host);
  const latest = useRef(close);
  latest.current = close;
  useEffect(
    () => (open ? host?.(() => latest.current(), { always, page }) : undefined),
    [host, open, always, page],
  );
}

/**
 * The `open` and `onOpenChange` of a Radix root, for a layer that Back closes. A root that the
 * caller keeps open, with no way to close it, is left alone.
 */
export function useBackLayerRoot(
  { open: controlled, defaultOpen = false, onOpenChange, backLayer }: BackLayerProps,
  page = false,
): { open: boolean; onOpenChange: (open: boolean) => void } {
  const [own, setOwn] = useState(defaultOpen);
  const open = controlled ?? own;
  const change = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const closable = backLayer !== false && (controlled === undefined || !!onOpenChange);
  useBackLayer(open && closable, () => change(false), { always: backLayer === true, page });
  return { open, onOpenChange: change };
}
