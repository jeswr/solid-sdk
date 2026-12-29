// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useDateLocale, useT } from "@jeswr/suite-i18n/react";
import { Button, LoadingSkeleton, PodMeter } from "@jeswr/suite-ui";
import Link from "next/link";
import { AppHeading } from "@/shell/app-frame";
import type { DomainItem } from "../lib/model/discovery";
import { isSettingsFile, sortItems } from "../lib/model/discovery";
import { PROFILE_PUBLIC } from "../lib/permissions/profile-place";
import {
  asOfTime,
  firstName,
  greetingPeriod,
  itemTitle,
  relativeTime,
} from "../state/presentation";
import type { HomeAccess } from "../state/use-home-access";

/** The greeting that titles the page. */
export function HomeHeader({
  displayName,
  now,
  offline = false,
  asOf,
  todayOnly = false,
}: {
  displayName: string;
  now: number;
  /** The browser is offline: what's shown is the copy read at `asOf`. */
  offline?: boolean;
  /** When the shown copy was read from the pod (ms). */
  asOf?: number | undefined;
  /** Only the events and tasks were kept on this device. */
  todayOnly?: boolean;
}) {
  const t = useT();
  const locale = useDateLocale();
  const today = new Date(now);
  const period = greetingPeriod(today);
  const name = firstName(displayName);
  return (
    <header className="hm-header">
      <AppHeading>{name ? t(`home.${period}`, { name }) : t(`home.${period}NoName`)}</AppHeading>
      <p className="hm-muted">
        {today.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}
      </p>
      {offline && asOf !== undefined ? (
        <p className="hm-muted">
          You're offline. {todayOnly ? "These are your events and tasks" : "This is your pod"} as of{" "}
          {asOfTime(asOf, now)}.
        </p>
      ) : null}
    </header>
  );
}

export interface HomePodProps {
  items: readonly DomainItem[];
  storageUrl: string;
  used: number | undefined;
  /** The storage total is still being counted. */
  measuring?: boolean;
  status: "loading" | "ready" | "error" | "offline";
  now: number;
  quota?: number;
  access?: HomeAccess | undefined;
  onRetry: () => void;
}

/** Public items beyond what every account has public. */
const sharedPublicly = (access: Exclude<HomeAccess, "failed">) =>
  access.publicItems - (access.publicSetUp ?? 0);

const sharedWithNobody = (access: Exclude<HomeAccess, "failed">) =>
  access.apps + access.people + sharedPublicly(access) === 0;

function accessHeadline(access: HomeAccess | undefined): string {
  if (!access || access === "failed") return "See who has access";
  if (sharedWithNobody(access))
    return access.partial
      ? "See who has access"
      : access.publicItems
        ? "You haven't shared anything"
        : "Only you have access";
  const apps = `${access.apps} ${access.apps === 1 ? "app" : "apps"}`;
  const people = `${access.people} ${access.people === 1 ? "person" : "people"}`;
  return `${access.partial ? "At least " : ""}${apps} and ${people} have access`;
}

/** How full the pod is and who can see into it. */
export function HomePod({
  items,
  storageUrl,
  used,
  measuring = false,
  status,
  now,
  quota,
  access,
  onRetry,
}: HomePodProps) {
  const t = useT();
  const latest = sortItems(
    items.filter((item) => item.modified && !isSettingsFile(item, storageUrl)),
  )[0];
  return (
    <section className="hm-pod" aria-label={t("home.pod")}>
      <h2>{t("home.pod")}</h2>
      {status === "loading" ? (
        <LoadingSkeleton preset="detail" count={3} label="Loading your pod" />
      ) : (
        <div className="hm-pod-columns">
          <div>
            {status === "error" || status === "offline" ? (
              <>
                <p>
                  {status === "offline"
                    ? "Storage is unavailable offline"
                    : "Couldn't read your storage"}
                </p>
                <Button variant="outline" onClick={onRetry}>
                  Retry
                </Button>
              </>
            ) : used === undefined ? (
              <p>{measuring ? "Checking storage usage…" : "Storage usage unavailable"}</p>
            ) : (
              <PodMeter used={used} {...(quota === undefined ? {} : { quota })} />
            )}
          </div>
          <div className="hm-access">
            <Link href="/permissions">{accessHeadline(access)}</Link>
            {access && access !== "failed" && sharedPublicly(access) > 0 ? (
              <p className="hm-warning">
                Anyone with the link can see {access.partial ? "at least " : ""}
                {sharedPublicly(access)} {sharedPublicly(access) === 1 ? "item" : "items"}
              </p>
            ) : access && access !== "failed" && access.publicItems > 0 ? (
              <p className="hm-muted">
                {access.publicProfile
                  ? PROFILE_PUBLIC
                  : "The only public parts of your pod are ones it was set up with."}
              </p>
            ) : null}
            {!access ? (
              <p className="hm-muted">Checking who has access…</p>
            ) : access === "failed" ? (
              <p className="hm-muted">Couldn't check who has access.</p>
            ) : access.partial ? (
              <p className="hm-muted">
                {sharedWithNobody(access)
                  ? "Nobody else has access to the parts checked so far."
                  : "Part of your pod hasn't been checked."}
              </p>
            ) : null}
          </div>
          <div className="hm-last-change">
            {latest?.modified ? (
              <p>
                Last change {relativeTime(latest.modified, now)} · {itemTitle(latest)}
              </p>
            ) : (
              <p>No changes yet</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
