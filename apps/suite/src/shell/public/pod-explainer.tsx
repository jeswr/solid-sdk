// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { Explainer } from "@jeswr/suite-ui/sign-in";
export function PodExplainer() {
  const t = useT();
  return <Explainer question={t("signin.podQuestion")} answer={t("signin.podDescription")} />;
}
