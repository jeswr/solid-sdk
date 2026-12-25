// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RecipeRecord, recipeSubject } from "@jeswr/solid-recipe";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import {
  ArrowLeft,
  CalendarPlus,
  Copy,
  Heart,
  ImageDown,
  MoreHorizontal,
  Pencil,
  Printer,
  Share2,
  ShoppingBasket,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import type { RecipesRoute } from "../lib/address";
import { listDays, plannedDays } from "../lib/recipes";
import { sharedSource } from "../lib/shared-recipe";
import { useRecipes } from "../state/recipes-context";
import { SourceLink, Stars } from "./bits";
import { PlanDialog } from "./plan-dialog";
import { RecipeNotes, useNotes } from "./recipe-notes";
import { RecipeView } from "./recipe-view";
import { SharedWith, ShareRecipe } from "./share-recipe";
import { shrinkPicture } from "./shrink-picture";
import { type Go, RouteLink } from "./use-route";

export function RecipeDetail({
  record,
  route,
  go,
  disabled,
  onEdit,
  onDuplicate,
  onDelete,
  onLeaveCooking,
}: {
  record: RecipeRecord;
  route: RecipesRoute;
  go: Go;
  disabled: boolean;
  /** Hears whether other people can open the recipe. */
  onEdit: (shared: boolean) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onLeaveCooking: () => void;
}) {
  const { url, data: recipe } = record;
  const { plans, actions, pictures } = useRecipes();
  const notes = useNotes(record, { offline: disabled, cooking: route.cook });
  const [planning, setPlanning] = useState(false);
  const [copying, setCopying] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState(false);
  /** Counts changes made in the share dialog, after which access is read again. */
  const [revision, setRevision] = useState(0);
  const planned = url.startsWith("local:") ? [] : plannedDays(plans, recipeSubject(url));
  const webPicture = recipe.image && !pictures.owned(recipe.image) ? recipe.image : undefined;
  const from = sharedSource(recipe.url);
  const copyPicture = async () => {
    if (!webPicture) return;
    setCopying(true);
    try {
      const picture = await shrinkPicture(await pictures.fetchWeb(webPicture));
      actions.save(
        { ...recipe, modified: new Date() },
        {
          opened: record,
          picture,
          onSaved: () => toast.success("The picture is now in your pod"),
        },
      );
    } catch {
      toast.error(
        `${new URL(webPicture).host} doesn't let other sites copy its pictures. Save it to your device, then add it with Edit.`,
      );
    } finally {
      setCopying(false);
    }
  };
  return (
    <article className="recipes-detail">
      <div className="recipes-detail-bar">
        <RouteLink
          className="recipes-back"
          route={route}
          to={{ recipe: undefined, cook: false, factor: 1 }}
          go={go}
        >
          <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" />
          All recipes
        </RouteLink>
        <span className="recipes-bar-actions">
          <IconButton
            variant="ghost"
            label={recipe.favourite ? "Remove from favourites" : "Add to favourites"}
            aria-pressed={recipe.favourite ?? false}
            onClick={() => actions.favourite(url)}
            disabled={disabled}
          >
            <Heart aria-hidden="true" fill={recipe.favourite ? "currentColor" : "none"} />
          </IconButton>
          <IconButton
            variant="ghost"
            label="Share"
            onClick={() => setSharing(true)}
            disabled={disabled}
          >
            <Share2 aria-hidden="true" />
          </IconButton>
          <Button variant="outline" onClick={() => onEdit(shared)} disabled={disabled}>
            <Pencil aria-hidden="true" />
            Edit
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton variant="outline" label="More actions">
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={disabled} onSelect={() => setSharing(true)}>
                <Share2 aria-hidden="true" />
                Share
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => window.print()}>
                <Printer aria-hidden="true" />
                Print
              </DropdownMenuItem>
              <DropdownMenuItem disabled={disabled} onSelect={onDuplicate}>
                <Copy aria-hidden="true" />
                Duplicate
              </DropdownMenuItem>
              {webPicture && (
                <DropdownMenuItem
                  disabled={disabled || copying}
                  onSelect={() => void copyPicture()}
                >
                  <ImageDown aria-hidden="true" />
                  Save a copy of the picture to my pod
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={disabled}
                onSelect={() => {
                  // So that Undo brings back what was typed as well.
                  void notes.finish();
                  if (notes.conflict) notes.drop();
                  onDelete();
                }}
              >
                <Trash2 aria-hidden="true" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      <RecipeView
        record={record}
        route={route}
        go={go}
        disabled={disabled}
        hint="Choose Edit to add"
        rating={recipe.rating !== undefined && <Stars value={recipe.rating} />}
        actions={
          <>
            <Button variant="outline" disabled={disabled} onClick={() => setPlanning(true)}>
              <CalendarPlus aria-hidden="true" />
              Plan
            </Button>
            <Button
              variant="outline"
              disabled={!recipe.ingredients.length}
              onClick={() => go({ view: "shopping", cook: false })}
            >
              <ShoppingBasket aria-hidden="true" />
              Shopping list
            </Button>
          </>
        }
        note={
          <>
            {planned.length > 0 && (
              <p className="recipes-muted recipes-no-print">
                In your meal plan: {listDays(planned)}
              </p>
            )}
            <SharedWith
              record={record}
              revision={revision}
              disabled={disabled}
              onChecked={setShared}
            />
          </>
        }
        tags={
          !!recipe.keywords?.length && (
            <p className="recipes-tags recipes-no-print">
              {recipe.keywords.map((tag) => (
                <RouteLink
                  key={tag}
                  route={route}
                  to={{ recipe: undefined, factor: 1, tag, query: "", category: "", cuisine: "" }}
                  go={go}
                >
                  {tag}
                </RouteLink>
              ))}
            </p>
          )
        }
        source={
          from ? (
            <>
              Copied from{" "}
              <RouteLink route={route} to={{ recipe: from, cook: false, factor: 1 }} go={go}>
                a recipe at {new URL(from).host}
              </RouteLink>
            </>
          ) : (
            recipe.url && <SourceLink url={recipe.url} />
          )
        }
        notes={
          <RecipeNotes
            note={recipe.note}
            notes={notes}
            disabled={disabled}
            shared={shared}
            cooking={route.cook}
          />
        }
        cookNotes={notes}
        onRate={(rating) => actions.rate(url, rating)}
        onLeaveCooking={onLeaveCooking}
      />
      {planning && <PlanDialog record={record} onClose={() => setPlanning(false)} />}
      {sharing && (
        <ShareRecipe
          record={record}
          onChanged={() => setRevision((count) => count + 1)}
          onClose={() => setSharing(false)}
        />
      )}
    </article>
  );
}
