// AUTHORED-BY Claude Opus 5.6
import type { Metadata } from "next";
import { PublicRecipePage } from "@/apps/recipes/components/public-recipe";
import "@/apps/recipes/components/recipes.css";

export const metadata: Metadata = {
  title: "Shared recipe · Solid Suite",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <PublicRecipePage />;
}
