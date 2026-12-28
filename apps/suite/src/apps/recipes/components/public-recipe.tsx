// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, EmptyState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { routeHref } from "../lib/address";
import { SHARED_PATH } from "../lib/shared-recipe";
import { SharedRecipe } from "./shared-recipe";
import { Timers, useAlarms } from "./timers";
import { type Go, useRecipesRoute } from "./use-route";

/** The timers of someone without an account, which stay on this device. */
function Kitchen({ cooking, go }: { cooking: boolean; go: Go }) {
  useAlarms();
  return cooking ? null : <Timers onOpen={(recipe) => go({ recipe, cook: true, factor: 1 })} />;
}

function PublicRecipe() {
  const [route, go] = useRecipesRoute(SHARED_PATH);
  const router = useRouter();
  const { status } = usePodSessionState();
  const inApp = routeHref(route);
  // Someone with an account gets the same recipe in Recipes, where they can save a copy.
  const signedIn = status === "ready" && !!route.recipe;
  useEffect(() => {
    if (signedIn) router.replace(inApp);
  }, [signedIn, inApp, router]);
  if (status === "loading" || signedIn)
    return <LoadingSkeleton preset="grid" label="Opening the recipe" />;
  const signIn = (label: string) => (
    <Button asChild variant="outline">
      <Link href={`/signin?next=${encodeURIComponent(inApp)}`}>{label}</Link>
    </Button>
  );
  return (
    <div className="recipes-app recipes-public">
      <header className="recipes-no-print">
        <Link href="/recipes">Recipes</Link>
        {signIn("Sign in")}
      </header>
      <main id="main-content" tabIndex={-1}>
        {route.recipe ? (
          <SharedRecipe
            key={route.recipe}
            url={route.recipe}
            session={undefined}
            route={route}
            go={go}
            back={null}
            signIn={signIn}
          >
            <Kitchen cooking={route.cook} go={go} />
          </SharedRecipe>
        ) : (
          <EmptyState
            headingLevel={2}
            title="This link is incomplete"
            body="Open the whole link that you were sent, or ask for it again."
          />
        )}
      </main>
      <Toaster />
    </div>
  );
}
export function PublicRecipePage() {
  return (
    <PodSessionProvider>
      <Suspense
        fallback={
          <main id="main-content" tabIndex={-1}>
            <LoadingSkeleton preset="grid" label="Opening the recipe" />
          </main>
        }
      >
        <PublicRecipe />
      </Suspense>
    </PodSessionProvider>
  );
}
