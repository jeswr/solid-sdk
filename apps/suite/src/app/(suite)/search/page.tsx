// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Global search results (02-suite-shell §5). The query and scope come from the
 * URL; results come from the same source the TopBar search uses.
 */
import { type AppSlug, EmptyState } from "@jeswr/suite-ui";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { BootFrame } from "@/shell/boot-frame";
import { appRegistry } from "@/shell/registry";
import { SearchResultsView } from "@/shell/search/results-view";
import { useSearch } from "@/shell/search/use-search";
import { useAccounts } from "@/shell/session/accounts-provider";
import { SuiteShell } from "@/shell/suite-shell";

function scopeOf(value: string | null): AppSlug | undefined {
  return appRegistry.find((app) => app.slug === value)?.slug;
}

function SearchPage() {
  const params = useSearchParams();
  const router = useRouter();
  const query = params.get("q")?.trim() ?? "";
  const scope = scopeOf(params.get("scope"));
  const { active } = useAccounts();
  const { state, retry } = useSearch(query);
  return (
    <SuiteShell app="home" sidebar={null} pageTitle="Search" searchQuery={query}>
      {!query ? (
        <EmptyState
          title="Search your suite"
          body="Use the search at the top to find files, documents, tasks, people, apps and settings."
        />
      ) : (
        <SearchResultsView
          query={query}
          results={state.results}
          loading={state.loading}
          {...(state.indexing ? { indexing: true } : {})}
          {...(state.partial ? { partial: true } : {})}
          {...(scope ? { app: scope } : {})}
          onAppChange={(app) =>
            router.replace(
              `/search?${new URLSearchParams({ q: query, ...(app ? { scope: app } : {}) })}`,
            )
          }
          {...(state.error ? { error: state.error } : {})}
          onRetry={retry}
          {...(active ? { accountId: active.webId } : {})}
          onOpen={(result) => router.push(result.href)}
        />
      )}
    </SuiteShell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<BootFrame sidebar={false} />}>
      <SearchPage />
    </Suspense>
  );
}
