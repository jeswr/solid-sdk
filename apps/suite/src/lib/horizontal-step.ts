// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useDirection } from "@jeswr/suite-ui";

/** The next or previous item in reading order. A vertical move keeps its own meaning. */
export function useHorizontalStep() {
  const rtl = useDirection() === "rtl";
  return (key: string): -1 | 0 | 1 => {
    if (key === "ArrowLeft") return rtl ? 1 : -1;
    if (key === "ArrowRight") return rtl ? -1 : 1;
    return 0;
  };
}
