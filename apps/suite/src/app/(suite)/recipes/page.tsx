// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { Metadata } from "next";
import { Suspense } from "react";
import { RecipesApp } from "@/apps/recipes/components/recipes-app";
import { BootFrame } from "@/shell/boot-frame";
import "@/apps/recipes/components/recipes.css";

export const metadata: Metadata = { title: "Recipes · Solid Suite" };

export default function Page() {
  // The open recipe, week and filters are in the address, which is only known in the browser.
  return (
    <Suspense fallback={<BootFrame />}>
      <RecipesApp />
    </Suspense>
  );
}
