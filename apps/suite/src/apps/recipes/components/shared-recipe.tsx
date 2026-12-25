// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RecipeData, readSharedPicture, readSharedRecipe } from "@jeswr/solid-recipe";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { BookmarkPlus, Printer } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { plainFileHref } from "@/apps/drive/lib/files/urls";
import { useForeignOwner } from "@/apps/drive/state/foreign-owner";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { AddressRefused, OtherPodFailure, WrongItem } from "@/components/other-pod-failure";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { nameAgreement } from "@/lib/other-pods/agreements";
import { rememberOpenedItem } from "@/lib/other-pods/opened-items";
import type { PodSession } from "@/lib/session/pod-session";
import type { RecipesRoute } from "../lib/address";
import {
  boundRecipe,
  copyRecipe,
  isElsewhere,
  mayOpen,
  openedKey,
  sharedFetch,
} from "../lib/shared-recipe";
import { isRecipePicture } from "../lib/sharing";
import { createPictures, type RecipePictures } from "../state/pictures";
import { RecipeReaderProvider } from "../state/recipes-context";
import { SourceLink, Stars } from "./bits";
import { RecipeView } from "./recipe-view";
import { shrinkPicture } from "./shrink-picture";
import type { Go } from "./use-route";

/** The part of a session that naming a pod's owner needs, for a reader without an account. */
const NOBODY = {
  mode: "solid",
  webId: "https://nobody.invalid/#me",
  storageUrl: "https://nobody.invalid/",
} as unknown as PodSession;
const statusOf = (error: unknown) =>
  error instanceof Error && "status" in error ? error.status : undefined;

/**
 * Someone else's recipe, to read, cook from and copy. Only its own pod is asked, and without the
 * reader's account until they agree.
 */
export function SharedRecipe({
  url,
  session,
  route,
  go,
  back,
  signIn,
  offline = false,
  onLeaveCooking = () => go({ cook: false }, { replace: true }),
  onSave,
  children,
}: {
  url: string;
  /** Absent for a reader without an account. */
  session: PodSession | undefined;
  route: RecipesRoute;
  go: Go;
  /** The way back to the reader's own recipes. */
  back: ReactNode;
  /** For a reader without an account: a link to sign in, with this label. */
  signIn?: ((label: string) => ReactNode) | undefined;
  offline?: boolean;
  onLeaveCooking?: () => void;
  /** Keeps a private copy. Settles once it is saved or has failed. */
  onSave?: ((data: RecipeData, picture: Blob | undefined) => Promise<void>) | undefined;
  /** Shown above the recipe, with this reader's timers. */
  children?: ReactNode;
}) {
  const allowed = mayOpen(session, url);
  const fetch = useMemo(() => sharedFetch(session), [session]);
  const [recipe, setRecipe] = useState<RecipeData>();
  const [failure, setFailure] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again.
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    setFailure(undefined);
    readSharedRecipe(fetch, url).then(
      (found) => {
        if (!live) return;
        if (found) setRecipe(boundRecipe(found));
        else setFailure(new WrongItem());
      },
      (error: unknown) => live && setFailure(error),
    );
    return () => {
      live = false;
    };
  }, [fetch, url, allowed, attempt]);
  const again = () => setAttempt((count) => count + 1);

  const owner = useForeignOwner(session ?? NOBODY, url, allowed && !!recipe);
  const { webId } = session ?? {};
  const name = recipe?.name;
  useEffect(() => {
    if (!webId || name === undefined) return;
    rememberOpenedItem(() => localStorage, openedKey(webId), {
      url,
      name,
      ...(owner ? { owner } : {}),
      opened: Date.now(),
    });
  }, [webId, url, name, owner]);
  useEffect(() => {
    if (session && name !== undefined) nameAgreement(session, url, name);
  }, [session, url, name]);

  const image = recipe?.image;
  const beside = isRecipePicture(url, image);
  const outside = !!image && !beside && !(session && !isElsewhere(session, image));
  const [web, setWeb] = useState(false);
  const [pictures, setPictures] = useState<RecipePictures>();
  /** Counts consents to open the picture with the account. */
  const [granted, setGranted] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a consent asks for the picture again.
  useEffect(() => {
    const opened = createPictures({
      ownsPicture: (address) => isRecipePicture(url, address),
      readPicture: (address) => readSharedPicture(fetch, address),
    });
    setPictures(opened);
    return opened.dispose;
  }, [url, fetch, granted]);
  const [refusal, setRefusal] = useState<unknown>();
  useEffect(() => {
    if (!beside || !pictures) return;
    let live = true;
    setRefusal(undefined);
    pictures.show(image).catch((error: unknown) => live && setRefusal(error));
    return () => {
      live = false;
    };
  }, [beside, image, pictures]);
  const reader = useMemo(
    () => pictures && { webId: webId ?? "anonymous", pictures, web },
    [webId, pictures, web],
  );

  const [saving, setSaving] = useState(false);
  const { host } = URL.canParse(url) ? new URL(url) : { host: "" };
  if (!recipe || !reader) {
    const error = allowed ? failure : new AddressRefused();
    if (error === undefined) return <LoadingSkeleton preset="grid" label="Opening the recipe" />;
    if (isDemoAddress(url) && session?.mode !== "demo")
      return (
        <EmptyState
          headingLevel={2}
          title="This recipe is part of the demo"
          body="The demo exists only in the browser it was opened in, so its links don't work elsewhere."
          primaryAction={back}
        />
      );
    if (session)
      return (
        <OtherPodFailure
          session={session}
          url={url}
          error={error}
          kind="recipe"
          back={back}
          onGranted={again}
          onRetry={again}
        >
          <Button asChild variant="outline">
            <Link href={plainFileHref(url)}>Open in Drive</Link>
          </Button>
        </OtherPodFailure>
      );
    const status = statusOf(error);
    if (status === 401 || status === 403)
      return (
        <EmptyState
          headingLevel={2}
          title="This recipe is private"
          body="If it was shared with you, sign in to open it with your account."
          primaryAction={signIn?.("Sign in")}
        />
      );
    if (error instanceof AddressRefused)
      return (
        <EmptyState
          headingLevel={2}
          title="This link can't be opened"
          body="Links to other people's recipes start with https:// and a public address. Ask for a new link."
        />
      );
    if (error instanceof WrongItem || status === 404 || status === 410)
      return (
        <EmptyState
          headingLevel={2}
          title={
            error instanceof WrongItem ? "This isn't a recipe" : "This recipe isn't here any more"
          }
          body={
            error instanceof WrongItem
              ? "The link leads to a file that can't be shown here."
              : "It may have been moved or deleted."
          }
        />
      );
    return <ErrorState error="unreachable" actions={{ retry: again }} />;
  }

  const save = async () => {
    if (!session || !onSave) return;
    setSaving(true);
    try {
      let picture: Blob | undefined;
      if (beside)
        try {
          picture = await shrinkPicture(await readSharedPicture(fetch, image));
        } catch {
          toast.warning("The recipe's picture couldn't be copied, so your copy has none.");
        }
      await onSave(copyRecipe(session, { url, data: recipe }, window.location.origin), picture);
    } finally {
      setSaving(false);
    }
  };
  const grant = beside && image ? sharedLinkGrant(session, image, refusal) : undefined;
  return (
    <RecipeReaderProvider value={reader}>
      {children}
      <article className="recipes-detail">
        <div className="recipes-detail-bar">
          {back}
          <span className="recipes-bar-actions">
            <Button variant="outline" onClick={() => window.print()}>
              <Printer aria-hidden="true" />
              Print
            </Button>
          </span>
        </div>
        <p className="recipes-notice">
          <strong>{owner ?? host}</strong>
          {owner && ` (${host})`} shared this recipe. You can cook from it, but not change it.
        </p>
        <RecipeView
          record={{ url, data: recipe }}
          route={route}
          go={go}
          rating={
            recipe.rating !== undefined && (
              <p className="recipes-muted">
                Their rating <Stars value={recipe.rating} />
              </p>
            )
          }
          actions={
            session ? (
              <Button
                variant="outline"
                disabled={saving || offline || !onSave}
                onClick={() => void save()}
              >
                <BookmarkPlus aria-hidden="true" />
                {saving ? "Saving…" : "Save to my recipes"}
              </Button>
            ) : (
              signIn?.("Sign in to save it")
            )
          }
          note={
            <>
              {session && grant && image && (
                <OpenSharedLink
                  grant={grant}
                  addresses={[image]}
                  kind="picture"
                  keep={{ session, item: { url, kind: "recipe" } }}
                  onGranted={() => setGranted((count) => count + 1)}
                />
              )}
              {outside && !web && (
                <p className="recipes-muted recipes-no-print">
                  Its picture is on {new URL(image).host}. Loading it lets that site see that you
                  looked.{" "}
                  <Button variant="link" onClick={() => setWeb(true)}>
                    Load the picture
                  </Button>
                </p>
              )}
            </>
          }
          tags={
            !!recipe.keywords?.length && (
              <p className="recipes-muted recipes-no-print">{recipe.keywords.join(" · ")}</p>
            )
          }
          source={recipe.url && <SourceLink url={recipe.url} />}
          notes={
            recipe.note && (
              <section className="recipes-notes" aria-labelledby="recipe-notes-heading">
                <h2 id="recipe-notes-heading">Their notes</h2>
                <p dir="auto" className="recipes-note">
                  {recipe.note}
                </p>
              </section>
            )
          }
          onLeaveCooking={onLeaveCooking}
        />
      </article>
    </RecipeReaderProvider>
  );
}
