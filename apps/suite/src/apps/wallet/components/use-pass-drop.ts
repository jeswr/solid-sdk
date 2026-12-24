// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { isPassFile } from "../lib/pass-file";

/**
 * A pass file dropped anywhere on the page is added. Left to itself, the browser would leave Wallet
 * and open the file instead, with whatever was typed. True while a file is held over the page.
 */
export function usePassDrop(on: boolean, open: (file: File) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    // The boxes that take a file take a dropped one by themselves.
    const files = (event: DragEvent) =>
      !!event.dataTransfer?.types.includes("Files") &&
      !(event.target instanceof HTMLInputElement && event.target.type === "file");
    const hold = (event: DragEvent) => {
      if (!files(event)) return;
      event.preventDefault();
      if (on) setOver(true);
      else if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    const leave = (event: DragEvent) => {
      // Moving from one element to the next has one; leaving the window has none.
      if (!event.relatedTarget) setOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!files(event)) return;
      event.preventDefault();
      setOver(false);
      if (!on) return;
      const file = [...(event.dataTransfer?.files ?? [])].find(isPassFile);
      if (file) latest.current(file);
      else toast.error("Only pass files (.pkpass) can be dropped here. Add a photo from New card.");
    };
    window.addEventListener("dragover", hold);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      setOver(false);
      window.removeEventListener("dragover", hold);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [on]);
  return over;
}
