// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { RecipeData } from "@jeswr/solid-recipe";
import {
  CakeSlice,
  CookingPot,
  Croissant,
  CupSoda,
  EggFried,
  type LucideIcon,
  Salad,
  Sandwich,
  Soup,
  Utensils,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDevice } from "../state/device";
import { useRecipeReader } from "../state/recipes-context";

const LOOKS: readonly (readonly [RegExp, LucideIcon, number])[] = [
  [/breakfast|brunch|egg/i, EggFried, 3],
  [/salad|side|vegetable/i, Salad, 2],
  [/soup|stew|broth/i, Soup, 3],
  [/lunch|sandwich|snack|starter/i, Sandwich, 2],
  [/dessert|pudding|cake|sweet/i, CakeSlice, 5],
  [/bread|bak|pastr/i, Croissant, 3],
  [/drink|cocktail|smoothie/i, CupSoda, 4],
  [/dinner|main|supper|tea/i, CookingPot, 5],
];
/** Any other category still gets its own steady colour. */
const toneOf = (text: string) =>
  1 + ([...text].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 5);

const readChoice = (stored: unknown) => stored === true;
/** Whether pictures on other websites load by themselves: this account's choice on this device. */
export function useWebPictures() {
  const { webId } = useRecipeReader();
  return useDevice(webId, "web-pictures", readChoice);
}

/**
 * A recipe's picture, or a calm stand-in. Pictures in the pod show by themselves; pictures on
 * other websites wait until the person has asked for them. Always beside the recipe's name, so
 * it is decoration to a screen reader.
 */
export function RecipeImage({
  recipe,
  className = "",
}: {
  recipe: Pick<RecipeData, "image" | "category" | "cuisine">;
  className?: string;
}) {
  const { pictures, web: asked } = useRecipeReader();
  const [chosen] = useWebPictures();
  const web = asked ?? chosen;
  const { image } = recipe;
  const wanted = image !== undefined && (web || pictures.owned(image)) ? image : undefined;
  const [shown, setShown] = useState<{ url: string; src: string }>();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const load = () => {
      pictures.show(wanted).then(
        (src) => live && setShown({ url: wanted, src }),
        // The stand-in stays: a missing picture should not shout.
        () => {},
      );
    };
    if (!box.current || typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        live = false;
      };
    }
    // A long box asks for pictures as they come near, not all at once.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        load();
      },
      { rootMargin: "400px" },
    );
    observer.observe(box.current);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [pictures, wanted]);
  const kind = recipe.category ?? recipe.cuisine ?? "";
  const [, Icon, tone] = LOOKS.find(([words]) => words.test(kind)) ?? [
    undefined,
    Utensils,
    toneOf(kind),
  ];
  return (
    <div
      ref={box}
      className={`recipes-image ${className}`}
      style={{ "--tone": `var(--chart-${tone})` } as React.CSSProperties}
    >
      {shown && shown.url === wanted ? (
        // biome-ignore lint/performance/noImgElement: a local blob that Next.js can't optimise
        <img src={shown.src} alt="" draggable={false} />
      ) : (
        <Icon strokeWidth={1.25} aria-hidden="true" />
      )}
    </div>
  );
}
