// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  Button,
  EmptyState,
  ErrorState,
  FilterChips,
  Input,
  LoadingSkeleton,
  ProvenanceBadge,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StartSomethingNew } from "@/components/templates/start-something-new";
import { SharedCard } from "@/lib/shared/shared-card";
import { AppHeading } from "@/shell/app-frame";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { OFFLINE_PAGE } from "@/shell/sync/offline-words";
import { shownCounts } from "../lib/model/app-summaries";
import { domainItemKey, isOwnItem, nameFromUrl } from "../lib/model/discovery";
import "@/lib/shared/shared.css";
import { encodeRef } from "../../../lib/refs";
import { DOMAINS, UNCATEGORISED, visibleDomains } from "../lib/model/domains";
import { useHomeCaps } from "../state/caps";
import { useConnectors } from "../state/connectors";
import {
  asOfTime,
  connectedSources,
  connectorsForDomain,
  parseTypes,
  relativeTime,
  sectionsFor,
  serializeTypes,
} from "../state/presentation";
import { mayMissToday, type TodayLists } from "../state/today";
import { readTodayCopy, removeTodayCopy, saveTodayCopy } from "../state/today-copy";
import { useDomainItems } from "../state/use-domain-items";
import { useDomainSearch } from "../state/use-domain-search";
import { useHomeAccess } from "../state/use-home-access";
import { AppSummaries } from "./app-summaries";
import { DomainIcon } from "./domain-icon";
import { DomainNavigation } from "./domain-navigation";
import { GetStarted } from "./get-started";
import { useHomeSession } from "./home-app";
import { HomeCard, HomeConnectionsContext } from "./home-card";
import { HomeHeader, HomePod } from "./home-header";
import { HomeToday } from "./home-today";
import { AddManuallySheet } from "./item/add-manually-sheet";
import { itemShortcut } from "./item/shortcuts";
import { useItemActions } from "./item/use-item-actions";
import { HomeAgentPermissions } from "./permissions/home-agent-permissions";
import { useHomeLabels } from "./use-home-labels";

/** One domain's records. The /home landing page also shows today, above the Personal records. */
export function HomePage({
  domain,
  landing = domain === "personal",
}: {
  domain: string;
  landing?: boolean;
}) {
  const t = useT();
  const labels = useHomeLabels();
  const session = useHomeSession();
  const loaded = useDomainItems(session);
  // One read of the connector records for the whole list, not one per card.
  const [connections] = useConnectors(session.webId);
  const access = useHomeAccess(session, loaded.updated);
  const { hidden } = useItemActions(session);
  const visibleItems = useMemo(
    () => loaded.items.filter((item) => !hidden.has(item.url)),
    [loaded.items, hidden],
  );
  const data = {
    ...loaded,
    items: visibleItems,
    counts: new Map(
      [...loaded.counts.keys()].map((id) => [
        id,
        visibleItems.filter((item) => item.domain.id === id).length,
      ]),
    ),
  };
  const entry = DOMAINS.find((candidate) => candidate.id === domain) ?? UNCATEGORISED;
  const search = useSearchParams();
  const pathname = usePathname();
  const selected = parseTypes(search.get("types"), entry);
  const [page, setPage] = useState({ domain, filter: search.get("types"), limit: 24 });
  const limit = page.domain === domain && page.filter === search.get("types") ? page.limit : 24;
  const items = data.items.filter((item) => item.domain.id === entry.id);
  const apps = data.apps.filter((app) => app.domain === entry.id);
  const caps = useHomeCaps(session);
  const [searchText, setSearchText] = useState({ domain, text: "" });
  const query = searchText.domain === domain ? searchText.text : "";
  const found = useDomainSearch({
    domain: entry,
    items,
    views: data.views,
    query,
    serverSearch: caps.serverSearch,
    storage: caps.storage,
    storageUrl: session.storageUrl,
    fetch: session.fetch,
  });
  const domainLabel = labels.domain(entry);
  const sections = sectionsFor(entry, found.items, selected, limit).map((section) => ({
    ...section,
    label: labels.type(section),
  }));
  const sources = connectedSources(items, session.storageUrl);
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const clock = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      clearInterval(clock);
    };
  }, []);
  // Settings > Offline governs the saved lists; nothing is saved while the settings load.
  const preferences = useOptionalPreferences();
  const keep = !preferences || (preferences.ready ? preferences.preferences.offline : undefined);
  const { loadedAt } = data;
  const saveToday = useCallback(
    (lists: TodayLists) => {
      if (keep && loadedAt) saveTodayCopy(session, { ...lists, savedAt: loadedAt });
    },
    [keep, loadedAt, session],
  );
  useEffect(() => {
    if (keep === false) removeTodayCopy(session);
  }, [keep, session]);
  const retry = () => void data.refresh();
  // Only once everything was read: a pod that is slow to answer isn't an empty one.
  const newcomer =
    landing &&
    online &&
    !mayMissToday(loaded) &&
    !data.apps.length &&
    !loaded.items.some((item) => isOwnItem(item, session.storageUrl, session.webId));
  const nothingRead = !online && !data.items.length && data.status !== "ready";
  const saved = useMemo(
    () => (landing && nothingRead ? readTodayCopy(session) : undefined),
    [landing, nothingRead, session],
  );
  const filter = (types: string[]) => {
    const query = new URLSearchParams(search.toString());
    const value = serializeTypes(types, entry);
    if (value === null) query.delete("types");
    else query.set("types", value);
    // Shallow update: the app router syncs useSearchParams with history.replaceState,
    // which (unlike router.replace) also works on a prerendered page opened with a query.
    window.history.replaceState(null, "", `${pathname}${query.size ? `?${query}` : ""}`);
  };
  const [adding, setAdding] = useState(search.get("add") === "1");
  const returnTarget = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const canAdd = entry.dataTypes.some((type) => type.manualForm);
  const openAdd = () => {
    returnTarget.current = document.activeElement as HTMLElement;
    setAdding(true);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "a" && canAdd && !adding && itemShortcut(event)) {
        event.preventDefault();
        returnTarget.current = document.activeElement as HTMLElement;
        setAdding(true);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [canAdd, adding]);
  const connect = `/connect?domain=${entry.id}`;
  return (
    <div className="hm-page">
      {data.refreshing ? (
        <div className="hm-progress" role="progressbar" aria-label="Updating your data" />
      ) : null}
      <span className="suite-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {data.updated ? `Updated${"\u200b".repeat(data.updated % 2)}` : ""}
      </span>
      {landing ? (
        <>
          <HomeHeader
            displayName={session.displayName}
            now={now}
            offline={!online}
            asOf={data.loadedAt ?? saved?.savedAt}
            todayOnly={!!saved}
          />
          {newcomer ? <GetStarted account={session} /> : null}
          <HomeToday
            items={data.items}
            status={data.status}
            partial={mayMissToday(loaded)}
            now={now}
            copy={saved}
            save={saveToday}
            onRetry={online ? retry : undefined}
          />
          {/* Nothing here is kept on the device, and the page has said there is no connection. */}
          {nothingRead ? null : <SharedCard />}
          <StartSomethingNew session={session} />
          <HomePod
            items={data.items}
            storageUrl={session.storageUrl}
            used={data.used}
            measuring={data.measuring}
            access={access}
            status={data.status}
            now={now}
            onRetry={retry}
          />
          <HomeAgentPermissions />
        </>
      ) : null}
      <DomainNavigation
        domains={visibleDomains(data.items)}
        active={entry.id}
        counts={shownCounts(data.counts, data.apps)}
      />
      <section className="hm-domain-content" aria-labelledby="hm-domain-heading">
        <div className="hm-domain-heading">
          <AppHeading id="hm-domain-heading" level={landing ? 2 : 1}>
            <DomainIcon name={entry.icon} size={24} />
            {domainLabel}
          </AppHeading>
          {canAdd ? (
            <Button ref={addButton} variant="outline" onClick={openAdd} disabled={!online}>
              Add manually
            </Button>
          ) : null}
        </div>
        {!online && data.items.length && !(landing && data.loadedAt) ? (
          <p className="hm-notice" role="status">
            <span>Showing saved copies</span>
            {data.loadedAt ? ` as of ${asOfTime(data.loadedAt)}` : null}
          </p>
        ) : null}
        {items.length || !apps.length ? (
          <FilterChips
            label={t("home.dataTypes", { domain: labels.domain(entry) })}
            options={entry.dataTypes}
            value={selected}
            onChange={filter}
            resultCount={
              found.items.filter(
                (item) => !entry.dataTypes.length || selected.includes(item.dataType?.id ?? ""),
              ).length
            }
          />
        ) : null}
        {items.length || query ? (
          <search className="hm-domain-search">
            <Input
              type="search"
              aria-label={
                found.mode === "server" ? `Search ${domainLabel}` : `Filter ${domainLabel}`
              }
              placeholder={found.mode === "server" ? `Search ${domainLabel}` : "Filter these items"}
              value={query}
              onChange={(event) => setSearchText({ domain, text: event.target.value })}
            />
            <span className="suite-sr-only" role="status" aria-live="polite">
              {query.trim() && !found.searching
                ? `${found.items.length + found.unloaded.length} ${found.items.length + found.unloaded.length === 1 ? "match" : "matches"}`
                : ""}
            </span>
            {found.failed ? (
              <p className="hm-notice" role="status">
                Search isn't available right now, so these items were filtered instead.
              </p>
            ) : null}
          </search>
        ) : null}
        {connectorsForDomain(entry.id).length ? (
          <div className="hm-sources">
            {sources.length ? <span className="hm-muted">Connected</span> : null}
            <TooltipProvider>
              {sources.map((source) => (
                <Tooltip key={source.id}>
                  <TooltipTrigger asChild>
                    <button type="button" className="hm-source">
                      <ProvenanceBadge source={source.label} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {source.label} · synced{" "}
                    {source.modified ? relativeTime(source.modified, now) : "time unknown"}
                  </TooltipContent>
                </Tooltip>
              ))}
            </TooltipProvider>
            <Button variant="secondary" asChild>
              <Link href={connect}>Connect more services</Link>
            </Button>
          </div>
        ) : null}
        {data.status === "offline" ? (
          <EmptyState variant="not-available-offline" body={OFFLINE_PAGE} onRetry={retry} />
        ) : data.status === "loading" ? (
          <LoadingSkeleton preset="grid" count={6} label="Loading your data" />
        ) : data.status === "error" ? (
          online ? (
            <ErrorState error="unreachable" actions={{ retry }} />
          ) : (
            <EmptyState variant="not-available-offline" body={OFFLINE_PAGE} onRetry={retry} />
          )
        ) : (
          <>
            {data.failures.length ? (
              <p className="hm-notice" role="status">
                Some items couldn't be loaded{" "}
                <Button variant="outline" onClick={retry}>
                  Retry
                </Button>
              </p>
            ) : null}
            {data.truncated ? (
              <p className="hm-notice">
                Showing the items loaded so far.{" "}
                <Button variant="outline" onClick={retry}>
                  Retry
                </Button>
              </p>
            ) : null}
            {data.limited.size ? (
              <p className="hm-notice" role="status">
                {limitNote(data.limited)}
              </p>
            ) : null}
            {!query.trim() ? <AppSummaries apps={apps} /> : null}
            {!items.length && apps.length ? null : !items.length ? (
              <EmptyState
                title={t("home.empty")}
                body="Connect a service or add something yourself."
                icon={<DomainIcon name={entry.icon} size={32} />}
                primaryAction={
                  <Button asChild>
                    <Link href={connect}>Connect a service</Link>
                  </Button>
                }
                secondaryAction={
                  entry.dataTypes.some((type) => type.manualForm) ? (
                    <Button variant="outline" onClick={openAdd} disabled={!online}>
                      Add manually
                    </Button>
                  ) : undefined
                }
              />
            ) : !sections.length && !found.unloaded.length ? (
              query.trim() ? (
                found.searching ? (
                  <LoadingSkeleton preset="grid" count={3} label="Searching" />
                ) : (
                  <EmptyState
                    variant="filtered-empty"
                    query={query.trim()}
                    onClearFilters={() => setSearchText({ domain, text: "" })}
                  />
                )
              ) : (
                <EmptyState
                  variant="filtered-empty"
                  title={t("home.noMatches")}
                  onClearFilters={() => filter(entry.dataTypes.map((type) => type.id))}
                />
              )
            ) : (
              sections
                .filter((section) => section.items.length)
                .map((section) => (
                  <section
                    key={section.id}
                    className="hm-section"
                    aria-labelledby={`hm-section-${section.id}`}
                  >
                    <div className="hm-section-heading">
                      <h3 id={`hm-section-${section.id}`}>{section.label}</h3>
                      {section.app ? (
                        <Link href={section.app.href}>Open in {section.app.label}</Link>
                      ) : null}
                    </div>
                    {/* biome-ignore lint/a11y/noRedundantRoles: preserve list semantics in Safari with list-style none */}
                    <ul className="hm-grid" role="list" aria-label={`${section.label} items`}>
                      <HomeConnectionsContext.Provider value={connections}>
                        {section.items.map((item) => (
                          <HomeCard
                            key={domainItemKey(item)}
                            item={item}
                            view={
                              data.views.get(item) as NonNullable<ReturnType<typeof data.views.get>>
                            }
                            storage={session.storageUrl}
                            webId={session.webId}
                          />
                        ))}
                      </HomeConnectionsContext.Provider>
                    </ul>
                  </section>
                ))
            )}
            {found.unloaded.length ? (
              <section className="hm-section" aria-labelledby="hm-section-more-matches">
                <div className="hm-section-heading">
                  <h3 id="hm-section-more-matches">More matches in your pod</h3>
                </div>
                <ul className="hm-search-more">
                  {found.unloaded.map((match) => (
                    <li key={match.url}>
                      <Link href={`/home/${entry.id}/i/${encodeRef(match.url)}`}>
                        {match.title.trim() && !/http/i.test(match.title)
                          ? match.title
                          : nameFromUrl(match.url)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {sections.some((section) => section.hasMore) ? (
              <Button
                variant="outline"
                onClick={() => setPage({ domain, filter: search.get("types"), limit: limit + 24 })}
              >
                Show more
              </Button>
            ) : null}
          </>
        )}
      </section>
      {canAdd ? (
        <AddManuallySheet
          key={domain}
          domain={entry}
          open={adding}
          onOpenChange={setAdding}
          returnFocus={() => {
            const target = returnTarget.current;
            if (target?.isConnected && target !== document.body) target.focus();
            else addButton.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

/** Plain-language note for documents that hold more records than Home lists at once. */
function limitNote(limited: ReadonlyMap<string, { shown: number; total: number }>): string {
  let shown = 0;
  let total = 0;
  for (const entry of limited.values()) {
    shown += entry.shown;
    total += entry.total;
  }
  const where = limited.size === 1 ? "one large import" : `${limited.size} large imports`;
  return `Showing ${shown.toLocaleString("en")} of ${total.toLocaleString("en")} records from ${where}.`;
}
