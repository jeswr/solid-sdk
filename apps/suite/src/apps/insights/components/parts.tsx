// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import type { Series } from "@jeswr/suite-insights";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { ArrowRight, Link2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDay } from "@/lib/dates";
import { APPS, recordsLink } from "../lib/apps";
import { inSentence } from "../lib/metrics";
import type { Link as Found, goesWith } from "../lib/presentation";
import type { Source } from "../lib/sources";

/** Everything there is to say about one kind of record, each link a press away from its chart. */
export function GoesWith({
  subject,
  around: { links, none, tooFew },
  shown,
  onChoose,
}: {
  subject: Series;
  around: ReturnType<typeof goesWith>;
  shown(link: Found): boolean;
  onChoose(link: Found): void;
}) {
  const title = `What goes with ${inSentence(subject.label)}`;
  /** The one link there is needs no list when it is the one already on the page. */
  const listed = links.length > 1 || !links.every(shown);
  if (!listed && none.length + tooFew.length === 0) return null;
  const names = (series: readonly Series[]) => list(series.map((s) => inSentence(s.label)));
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      {listed && (
        <ul className="ins-notices">
          {links.map((link) => (
            <li key={link.partner.id}>
              <Link2 size={18} aria-hidden="true" />
              <button
                type="button"
                data-slot="insights"
                aria-current={shown(link) ? "true" : undefined}
                onClick={() => onChoose(link)}
              >
                {link.title}
                <span className="ins-muted">{shown(link) ? "Shown above" : link.verdict}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {none.length > 0 && (
        <p className="ins-muted">
          No clear link with {names(none)}, on the same day or a day apart.
        </p>
      )}
      {tooFew.length > 0 && (
        <p className="ins-muted">Too few days yet to compare with {names(tooFew)}.</p>
      )}
    </section>
  );
}

const list = (names: string[]) => new Intl.ListFormat().format(names);

/** What to do in each app that has nothing for Insights yet, with a link that leads there. */
export function Starters({ sources }: { sources: readonly Source[] }) {
  const idle = sources.filter((source) => source.status === "empty" && APPS[source.id]);
  if (!idle.length)
    return sources.some((source) => source.status === "off") ? (
      <p>
        <Link href="/insights/sources">Turn on another source</Link>
      </p>
    ) : null;
  return (
    <ul className="ins-starters" aria-label="Apps to start with">
      {idle.map(({ id, label }) => (
        <li key={id}>
          <Link href={APPS[id]?.start as string}>
            <strong>{label}</strong>
            <span>{APPS[id]?.task}</span>
            <ArrowRight className="suite-rtl-mirror" size={16} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Shown when nothing can be told yet: why, and the quickest way on from there. */
export function NothingYet({ sources }: { sources: readonly Source[] }) {
  const recorded = sources.filter((source) => source.status === "found");
  const seeSources = (
    <Button asChild>
      <Link href="/insights/sources">See sources</Link>
    </Button>
  );
  if (
    recorded.some((s) => s.series.some((m) => m.suppressed)) &&
    recorded.every((s) => s.days === 0)
  )
    return (
      <EmptyState
        title="No measures showing"
        body="Choose the measures you want to see in Sources."
        primaryAction={seeSources}
      />
    );
  if (recorded.length)
    return (
      <EmptyState
        title="Come back tomorrow"
        body={`You have today's records in ${list(recorded.map((s) => s.label))}. Insights counts whole days, so it starts with them tomorrow.`}
        primaryAction={seeSources}
      />
    );
  if (sources.length > 0 && sources.every((source) => source.status === "off"))
    return (
      <EmptyState
        title="Every source is off"
        body="Turn on at least one app for Insights to read."
        primaryAction={seeSources}
      />
    );
  return (
    <>
      <EmptyState
        title="Nothing to go on yet"
        body="Insights shows your week, what changes and what goes together, from what you record in other apps. Start with one of these. The first numbers show the day after."
      />
      <Starters sources={sources} />
    </>
  );
}

/** Said where two kinds of record are needed and there is one. */
export function OneIsNotEnough({ only, sources }: { only: Series; sources: readonly Source[] }) {
  return (
    <>
      <p className="ins-muted">
        This needs two kinds of record, and so far there is only {inSentence(only.label)}. Two weeks
        of days with both is the least it takes.
      </p>
      <Starters sources={sources} />
    </>
  );
}

/** The day chosen on a chart, told in words, with the way to the records themselves. */
export function ChosenDay({
  day,
  children,
  records,
}: {
  day: string | undefined;
  children?: ReactNode;
  records: readonly { series: Series; day?: string | undefined }[];
}) {
  const links = new Map(
    records.map(({ series, day: at }) => {
      const { href, label, day: exact } = recordsLink(series.id, at);
      const text =
        at && exact
          ? `See ${formatDay(at)} in ${label}`
          : `Open ${inSentence(series.label)} in ${label}`;
      return [href, text] as const;
    }),
  );
  return (
    <div className="ins-day">
      {day ? (
        <p>
          <strong>{formatDay(day)}</strong> {children}
        </p>
      ) : (
        <p className="ins-muted">Choose a day on the chart to read it.</p>
      )}
      <p className="ins-day-links">
        {[...links].map(([href, text]) => (
          <Link key={href} href={href}>
            {text}
            <ArrowRight className="suite-rtl-mirror" size={14} aria-hidden="true" />
          </Link>
        ))}
      </p>
    </div>
  );
}
