// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { lazy, Suspense, useEffect } from "react";
import { toastFailure } from "@/lib/load-failure";
import { useOptionalWalkthrough } from "./walkthrough-provider";

const Guide = lazy(async () => {
  try {
    return { default: (await import("./walkthrough")).WalkthroughDock };
  } catch (error) {
    return {
      default: function MissingGuide() {
        const t = useT();
        useEffect(() => toastFailure(error, t("errors.unknown")), [t]);
        return null;
      },
    };
  }
});

/** Only the optional overlay waits for the guide. The app is usable while it loads. */
export function OptionalGuide() {
  const walkthrough = useOptionalWalkthrough();
  if (!walkthrough?.ready || !walkthrough.ui.started || walkthrough.ui.dismissed) return null;
  return (
    <Suspense fallback={null}>
      <Guide />
    </Suspense>
  );
}
