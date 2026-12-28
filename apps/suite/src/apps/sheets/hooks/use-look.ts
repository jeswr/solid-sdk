// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import type { CellLook } from "../lib/engine/bar";

/** How the selected cells look now; undefined until the grid is on screen. */
export function useLook(engine: SheetEngine | null): CellLook | undefined {
  const [look, setLook] = useState<CellLook>();
  useEffect(() => {
    if (!engine?.look) {
      setLook(undefined);
      return;
    }
    let shown = "";
    const read = () => {
      const next = engine.look?.();
      const text = JSON.stringify(next);
      if (text === shown) return;
      shown = text;
      setLook(next);
    };
    read();
    return engine.onLook?.(read);
  }, [engine]);
  return look;
}
