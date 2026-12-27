// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  durationMinutes,
  MAX_NOTE_LENGTH,
  type RecipeData,
  validateRecipe,
} from "@jeswr/solid-recipe";
import {
  Button,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
} from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { Camera, ChevronDown, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { ownTotal, recipeFromForm } from "../lib/recipes";
import { useRecipes } from "../state/recipes-context";
import { StarInput } from "./bits";
import { RecipeImage } from "./recipe-image";
import { shrinkPicture } from "./shrink-picture";

const CATEGORIES = [
  "Breakfast",
  "Lunch",
  "Dinner",
  "Side",
  "Soup",
  "Salad",
  "Dessert",
  "Baking",
  "Snack",
  "Drink",
];
const minutes = (value: string | undefined) => durationMinutes(value ?? "");

export function RecipeForm({
  title,
  initial,
  found,
  unsaved = false,
  offline,
  saving,
  shared = false,
  onClose,
  onSave,
}: {
  title: string;
  initial?: RecipeData | undefined;
  /** The photo that came with an imported recipe. */
  found?: File | undefined;
  /** The recipe came from an import, so closing would lose it even without a change. */
  unsaved?: boolean;
  offline: boolean;
  saving: boolean;
  /** Other people can open the recipe, so a new picture is shared with it. */
  shared?: boolean;
  onClose: () => void;
  onSave: (data: RecipeData, picture: Blob | undefined) => void;
}) {
  const { pictures } = useRecipes();
  const [error, setError] = useState("");
  const [openedAt] = useState(() => new Date());
  const [dirty, setDirty] = useState(unsaved);
  const [rating, setRating] = useState(initial?.rating);
  const [photo, setPhoto] = useState<{ blob: Blob; src: string }>();
  /** The photo being made ready: until it is, saving would leave it out. */
  const [preparing, setPreparing] = useState<File>();
  // A picture in the pod is not something to type; one on another site can be corrected.
  const owned = !!initial?.image && pictures.owned(initial.image);
  const [address, setAddress] = useState(owned ? "" : (initial?.image ?? ""));
  const [kept, setKept] = useState(owned);
  const latest = useRef<File>(undefined);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => () => URL.revokeObjectURL(photo?.src ?? ""), [photo]);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  useEffect(() => {
    if (dirty) return warnBeforeLeaving();
  }, [dirty]);
  // Asks while it is being saved too: that can still fail.
  const discard = useDiscardQuestion(
    dirty,
    initial && !unsaved ? "Discard your changes?" : "Discard this recipe?",
    onClose,
  );
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setPreparing(file);
    latest.current = file;
    try {
      const blob = await shrinkPicture(file);
      // Another one may have been chosen meanwhile.
      if (latest.current !== file) return;
      setPhoto({ blob, src: rasterBlobUrl(blob) });
      setDirty(true);
    } catch (reason) {
      if (latest.current === file) setError((reason as Error).message);
    } finally {
      setPreparing((current) => (current === file ? undefined : current));
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the photo it opens with, once
  useEffect(() => void choose(found), []);
  const image = kept ? initial?.image : address.trim() || undefined;
  const field = (name: string, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div>
      <Label htmlFor={`recipe-${name}`}>{label}</Label>
      <Input id={`recipe-${name}`} name={name} {...props} />
    </div>
  );
  return (
    <Sheet open onOpenChange={(open) => !open && discard.close()}>
      <SheetContent className="recipes-sheet" side="right">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {unsaved
              ? "Check it over, then save it to your recipes."
              : initial
                ? "Your changes are saved when you choose Save recipe."
                : "Only the name is needed. You can add the rest later."}
          </SheetDescription>
        </SheetHeader>
        <form
          className="recipes-form"
          onChange={() => setDirty(true)}
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            try {
              const data = recipeFromForm(new FormData(event.currentTarget), initial);
              const next = { ...data, rating, image, created: initial?.created ?? openedAt };
              validateRecipe(next);
              onSave(next, photo?.blob);
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : "Check your recipe");
            }
          }}
        >
          <div className="recipes-form-fields">
            {error && (
              <p role="alert" ref={alert} tabIndex={-1} className="recipes-form-error">
                {error}
              </p>
            )}
            {field("name", "Name", {
              required: true,
              defaultValue: initial?.name,
              autoFocus: true,
            })}
            <div className="recipes-photo">
              {photo ? (
                <div className="recipes-image">
                  {/* biome-ignore lint/performance/noImgElement: a local blob that Next.js can't optimise */}
                  <img src={photo.src} alt="The chosen dish" />
                </div>
              ) : (
                <RecipeImage recipe={{ image, category: initial?.category }} />
              )}
              <div>
                <span>Photo</span>
                <div className="recipes-actions">
                  <label className="recipes-file">
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(event) => void choose(event.target.files?.[0])}
                    />
                    <ImagePlus aria-hidden="true" />
                    {photo || image ? "Change photo" : "Add a photo"}
                  </label>
                  <label className="recipes-file recipes-camera">
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      onChange={(event) => void choose(event.target.files?.[0])}
                    />
                    <Camera aria-hidden="true" />
                    Take a photo
                  </label>
                  {(photo || image) && (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setDirty(true);
                        if (photo) setPhoto(undefined);
                        else {
                          setKept(false);
                          setAddress("");
                        }
                      }}
                    >
                      <X aria-hidden="true" />
                      Remove
                    </Button>
                  )}
                </div>
                {shared && photo && (
                  <p className="recipes-muted" role="status">
                    You've shared this recipe, so the new photo is shared with it.
                  </p>
                )}
              </div>
            </div>
            <div className="recipes-fields">
              {field("recipeYield", "Serves or makes", {
                placeholder: "4 servings",
                defaultValue: initial?.recipeYield,
              })}
              {field("prepTime", "Prep (minutes)", {
                type: "number",
                min: 0,
                step: "any",
                inputMode: "decimal",
                defaultValue: minutes(initial?.prepTime),
              })}
              {field("cookTime", "Cook (minutes)", {
                type: "number",
                min: 0,
                step: "any",
                inputMode: "decimal",
                defaultValue: minutes(initial?.cookTime),
              })}
            </div>
            <div>
              <Label htmlFor="recipe-ingredients">Ingredients</Label>
              <Textarea
                dir="auto"
                id="recipe-ingredients"
                name="ingredients"
                rows={8}
                aria-describedby="recipe-ingredients-hint"
                placeholder={"400 g chopped tomatoes\n2 cloves garlic"}
                defaultValue={initial?.ingredients.join("\n")}
              />
              <p className="recipes-muted" id="recipe-ingredients-hint">
                One to a line. Paste a whole list if you have one. End a line with a colon for a
                heading, such as “For the sauce:”.
              </p>
            </div>
            <div>
              <Label htmlFor="recipe-instructions">Method</Label>
              <Textarea
                dir="auto"
                id="recipe-instructions"
                name="instructions"
                rows={9}
                aria-describedby="recipe-instructions-hint"
                defaultValue={initial?.instructions.join("\n")}
              />
              <p className="recipes-muted" id="recipe-instructions-hint">
                One step to a line. Times such as “simmer for 20 minutes” become timers.
              </p>
            </div>
            <div>
              <Label htmlFor="recipe-note">Notes</Label>
              <Textarea
                dir="auto"
                id="recipe-note"
                name="note"
                rows={3}
                maxLength={MAX_NOTE_LENGTH}
                aria-describedby="recipe-note-hint"
                defaultValue={initial?.note}
              />
              <p className="recipes-muted" id="recipe-note-hint">
                {shared
                  ? "What you changed, or want to remember. You've shared this recipe, so people can read its notes."
                  : "What you changed, or want to remember for next time."}
              </p>
            </div>
            <details className="recipes-more">
              <summary>
                <ChevronDown aria-hidden="true" />
                More details
              </summary>
              <div className="recipes-form-fields">
                <div>
                  <Label htmlFor="recipe-description">Description</Label>
                  <Textarea
                    dir="auto"
                    id="recipe-description"
                    name="description"
                    rows={2}
                    defaultValue={initial?.description}
                  />
                </div>
                <StarInput
                  value={rating}
                  onChange={(value) => {
                    setRating(value);
                    setDirty(true);
                  }}
                />
                <div className="recipes-fields">
                  {field("category", "Category", {
                    list: "recipe-categories",
                    defaultValue: initial?.category,
                  })}
                  {field("cuisine", "Cuisine", { defaultValue: initial?.cuisine })}
                  {field("totalTime", "Total (minutes)", {
                    type: "number",
                    min: 0,
                    step: "any",
                    inputMode: "decimal",
                    placeholder: "Prep and cook",
                    defaultValue: ownTotal(initial),
                  })}
                </div>
                <datalist id="recipe-categories">
                  {CATEGORIES.map((category) => (
                    <option key={category} value={category} />
                  ))}
                </datalist>
                {field("keywords", "Tags, separated by commas", {
                  placeholder: "Quick, Vegetarian",
                  defaultValue: initial?.keywords?.join(", "),
                })}
                <div className="recipes-fields">
                  {field("author", "Author", { defaultValue: initial?.author })}
                  {field("calories", "Calories per serving", {
                    placeholder: "420 kcal",
                    defaultValue: initial?.calories,
                  })}
                </div>
                {field("url", "Web page it came from", {
                  type: "url",
                  placeholder: "https://",
                  defaultValue: initial?.url,
                })}
                {!kept && !photo && (
                  <div>
                    <Label htmlFor="recipe-image">Web address of a picture</Label>
                    <Input
                      id="recipe-image"
                      type="url"
                      placeholder="https://"
                      value={address}
                      onChange={(event) => setAddress(event.target.value)}
                    />
                  </div>
                )}
              </div>
            </details>
          </div>
          <footer className="recipes-form-footer">
            {offline && <p role="status">You're offline. Keep this open and reconnect to save.</p>}
            <Button variant="outline" onClick={discard.close}>
              Cancel
            </Button>
            <Button type="submit" disabled={offline || saving || !!preparing}>
              {saving ? "Saving…" : preparing ? "Adding the photo…" : "Save recipe"}
            </Button>
          </footer>
        </form>
        {discard.question}
      </SheetContent>
    </Sheet>
  );
}
