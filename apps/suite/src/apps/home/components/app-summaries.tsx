// AUTHORED-BY Claude Opus 5.6
import Link from "next/link";
import type { AppSummary } from "../lib/model/app-summaries";

/** A card for each app that keeps its records to itself: what it holds, and the way to it. */
export function AppSummaries({ apps }: { apps: readonly AppSummary[] }) {
  if (!apps.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: preserve list semantics in Safari with list-style none
    <ul className="hm-grid" role="list" aria-label="In your apps">
      {apps.map(({ app, href, text }) => (
        <li key={app} className="hm-card hm-app-summary">
          <Link href={href} className="hm-card-open">
            {app}
          </Link>
          <p>{text ?? `Couldn't check what's here. Open ${app} to see it.`}</p>
        </li>
      ))}
    </ul>
  );
}
