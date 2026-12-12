"use client";

/**
 * App detail — per-category access with per-category revoke, plus a clear
 * danger-zone "Remove all access" (DESIGN.md §4 screen 6, R4). Revokes are
 * optimistic with rollback; confirmations reassure, not scare (§6), and
 * per-category revokes offer an Undo (re-grant with the same modes).
 *
 * Addressed as `/connected-apps/app?id=<agent id URL>` — a query parameter
 * rather than a path segment so the page prerenders under `output: "export"`
 * (agent ids are arbitrary URLs, unknowable at build time).
 */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppWindow, ChevronRight, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { categoryIcon } from "@/components/category-icon";
import { EmptyState, ErrorState } from "@/components/states";
import { AppHomepageLink, ModeBadges } from "@/components/permissions-ui";
import {
  usePermissionsBackend,
  useConnectedApp,
} from "@/components/use-permissions";
import { SharingError } from "@/lib/errors";
import {
  ALL_DATA,
  canRestoreGrants,
  describeModes,
  grantsForAgent,
  grantsForCategory,
  type CategoryAccess,
} from "@/lib/permissions";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from "@jeswr/suite-ui";

/** A refusal explains itself; anything else is most likely the network. */
function revokeFailure(error: unknown): string {
  return error instanceof SharingError
    ? error.message
    : "Some access may already have been removed. Check the current access and try again.";
}

export default function ConnectedAppPage() {
  // useSearchParams requires a Suspense boundary in a prerendered page.
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <ConnectedAppDetail />
    </Suspense>
  );
}

function ConnectedAppDetail() {
  // `?id=` is the app's agent id URL (URLSearchParams decodes it). A missing
  // id falls through to the "no access" empty state below.
  const permissionsBackend = usePermissionsBackend();
  const agentId = useSearchParams().get("id") ?? "";
  const { app, loading, error, reload, getFreshModel } = useConnectedApp(agentId);
  const router = useRouter();

  // Optimistic per-category removals (rolled back on failure).
  const [removedCategories, setRemovedCategories] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // A reload can reveal remaining grants, including a partially applied Undo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `app` is the trigger; a reload must clear optimistic category hides.
  useEffect(() => {
    setRemovedCategories(new Set());
  }, [app]);

  const categories = (app?.categories ?? []).filter(
    (c) => !removedCategories.has(c.category.id),
  );

  async function revokeCategory(access: CategoryAccess) {
    if (!app) return;
    const categoryId = access.category.id;
    const label = access.category.label.toLowerCase();
    setRemovedCategories((r) => new Set(r).add(categoryId));
    try {
      // SECURITY: revoke against FRESH ACL state, never the (possibly cached)
      // rendered snapshot — a grant added after the cache was written must
      // still be revoked. getFreshModel re-discovers live; the backend write
      // is independently authoritative under If-Match.
      const fresh = await getFreshModel();
      const grants = grantsForCategory(fresh.apps, app.agentId, categoryId, app.kind);
      await permissionsBackend.revokeGrants(app.agentId, grants, app.kind);
      // Undo re-creates exactly the grants that were revoked (per location, per
      // mode set), so it is only offered when every one is role-shaped with a
      // scope the role layer can write back (never a category-wide
      // approximation, and never for a WebID rule when the app was an origin),
      // and not for whole-pod access: a stock CSS root's own ACL has a partial
      // scope that role writes refuse, so the restore would fail.
      const canRestore =
        app.kind === "agent" && categoryId !== ALL_DATA.id && canRestoreGrants(grants);
      toast.success(
        `${app.name} can no longer ${describeModes(access.modes)} your ${label}.`,
        {
          description: "You can grant access again anytime.",
          action: canRestore ? {
            label: "Undo",
            onClick: () => {
              // Re-grant against a FRESH context too (the owner WebID / pod
              // root / category targets, re-discovered live).
              getFreshModel()
                .then((m) => permissionsBackend.restoreGrants(m.ctx, app.agentId, grants))
                .then(() => {
                  // Un-hide the optimistically removed row before reloading.
                  setRemovedCategories((r) => {
                    const next = new Set(r);
                    next.delete(categoryId);
                    return next;
                  });
                  toast.success(`${app.name} can access your ${label} again.`);
                  reload();
                })
                .catch(() => {
                  toast.error(`Couldn't restore access to your ${label}.`, {
                    description: "Some of it may have been restored. The current access is shown.",
                  });
                  reload();
                });
            },
          } : undefined,
        },
      );
      reload();
    } catch (e) {
      setRemovedCategories((r) => {
        const next = new Set(r);
        next.delete(categoryId);
        return next;
      });
      toast.error(`Couldn't revoke access to your ${label}.`, {
        description: revokeFailure(e),
      });
      // Earlier documents may already have been written: show the live state.
      reload();
    }
  }

  async function removeAllAccess() {
    if (!app) return;
    setBusy(true);
    try {
      // SECURITY: revoke against FRESH grants (see revokeCategory).
      const fresh = await getFreshModel();
      const grants = grantsForAgent(fresh.apps, app.agentId, app.kind);
      await permissionsBackend.revokeGrants(app.agentId, grants, app.kind);
      toast.success(`${app.name} can no longer access anything in your pod.`, {
        description: "You can grant access again anytime.",
      });
      router.push("/connected-apps");
    } catch (e) {
      toast.error(`Couldn't remove ${app.name}'s access.`, {
        description: revokeFailure(e),
      });
      reload();
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <ol className="flex items-center gap-1">
          <li>
            <Link
              href="/connected-apps"
              className="hover:text-foreground hover:underline"
            >
              Connected apps
            </Link>
          </li>
          <ChevronRight className="size-4" aria-hidden="true" />
          <li aria-current="page" className="truncate font-medium text-foreground">
            {app?.name ?? "App"}
          </li>
        </ol>
      </nav>

      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : loading ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading app access">
          <Skeleton className="h-16 w-72 rounded-xl" />
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-2xl" />
          ))}
        </div>
      ) : !app || categories.length === 0 ? (
        <EmptyState
          icon={AppWindow}
          title="This app has no access"
          description="It can't see or change anything in your pod. If you expected it here, it may have been revoked already."
          action={
            <Button variant="outline" asChild>
              <Link href="/connected-apps">Back to Connected apps</Link>
            </Button>
          }
        />
      ) : (
        <>
          <header>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
                {app.name}
              </h1>
              <AppHomepageLink app={app} />
            </div>
            <p className="measure mt-1 text-muted-foreground text-pretty">
              Everything {app.name} can currently reach in your pod, category by
              category. Revoking takes effect immediately.
            </p>
          </header>

          <section aria-label="Access by category">
            <ul className="flex flex-col gap-3">
              {categories.map((access) => {
                const Icon = categoryIcon(access.category.icon);
                return (
                  <li
                    key={access.category.id}
                    className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span
                        aria-hidden="true"
                        className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"
                      >
                        <Icon className="size-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium">{access.category.label}</p>
                        <p className="text-sm text-muted-foreground text-pretty">
                          {app.name} can {describeModes(access.modes)} your{" "}
                          {access.category.label.toLowerCase()}.
                        </p>
                        <div className="mt-2">
                          <ModeBadges modes={access.modes} />
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => revokeCategory(access)}
                    >
                      Revoke
                      <span className="sr-only">
                        {" "}
                        {app.name}&apos;s access to {access.category.label}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>

          <Card className="border-destructive/40">
            <CardHeader>
              <CardTitle className="text-base">Remove all access</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground text-pretty">
                {app.name} will no longer be able to see or change anything in
                your pod. Your data stays exactly where it is.
              </p>
              <Button variant="destructive" disabled={busy} onClick={removeAllAccess}>
                Remove all access
              </Button>
            </CardContent>
          </Card>

          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />
            You can grant access again anytime from the consent screen or here.
          </p>
        </>
      )}
    </div>
  );
}
