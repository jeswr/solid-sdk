// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { FilterChips } from "@jeswr/suite-ui";
import { ChevronRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { useOnline } from "@/shell/lib/use-online";
import { ShellLink } from "@/shell/shell-link";
import { appLinkFor } from "../../lib/connect/app-links";
import {
  type ConnectorEntry,
  type ConnectorStatus,
  filterCatalogue,
  worksNow,
} from "../../lib/connect/catalogue";
import {
  type ConnectorConnection,
  demoResources,
  isConnected,
} from "../../lib/connect/connection-state";
import { relativeSync } from "../../lib/connect/copy";
import { setPendingFile } from "../../lib/connect/pending-file";
import { DOMAINS, UNCATEGORISED } from "../../lib/model/domains";
import { useConnectors } from "../../state/connectors";
import { useHomeSession } from "../home-app";
import { entries } from "./config";
import { DropFile } from "./drop-file";
import { placesFor, Recognised } from "./recognised";
import { ConnectorLogo } from "./shared";
import { useFileCheck } from "./use-file-check";

// Only kinds of data that some service here adds: a filter with no results helps nobody.
const domains = [...DOMAINS, UNCATEGORISED].filter(({ id }) =>
  entries.some((entry) => entry.domains.includes(id)),
);
const ACTIONS: Readonly<Record<ConnectorStatus, string>> = {
  connect: "Sign in",
  import: "Add a file",
  token: "Use an access key",
  setup: "Not set up",
  soon: "Coming soon",
  elsewhere: "Not in a browser",
};

export function ConnectCatalogue() {
  const session = useHomeSession();
  const [connections] = useConnectors(session.webId);
  const online = useOnline();
  const router = useRouter();
  const params = useSearchParams();
  const selected = (params.get("domain") ?? "")
    .split(",")
    .filter((id) => domains.some((domain) => domain.id === id));
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const checkHeading = useRef<HTMLHeadingElement>(null);
  const { check, look, clear } = useFileCheck();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = setInterval(() => setNow(Date.now()), 60000);
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "n" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],dialog,[role="dialog"]',
        )
      )
        return;
      try {
        if (localStorage.getItem("suite.settings.shortcuts") === "off") return;
      } catch {
        // Storage can be unavailable in restricted browser contexts.
      }
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearInterval(refresh);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  useEffect(() => {
    // The control that chose the file has just been replaced by the answer.
    if (check.state !== "none" && check.state !== "checking") checkHeading.current?.focus();
  }, [check.state]);
  const visible = filterCatalogue(entries, selected, search);
  const narrowed = selected.length > 0 || search.trim() !== "";
  const connected = visible.filter((entry) => {
    const connection = connections[entry.id];
    return !!connection && isConnected(connection);
  });
  const others = visible.filter((entry) => !connected.includes(entry));
  const ready = others.filter(worksNow);
  const waiting = others.filter((entry) => !worksNow(entry));
  const card = (entry: ConnectorEntry) => (
    <ServiceCard
      key={entry.id}
      entry={entry}
      connection={connections[entry.id]}
      online={online}
      now={now}
    />
  );
  return (
    <div className="hm-connect hm-connect-page">
      <header>
        <AppHeading>Connect services</AppHeading>
        <p>Bring your data from other services into your pod.</p>
      </header>
      {/* Always mounted, so going offline is announced when the note appears. */}
      <div role="status" aria-live="polite">
        {!online && (
          <p className="hm-connect-offline">You're offline. Reconnect to connect services.</p>
        )}
      </div>
      <section className="hm-connect-add" aria-label="Add a file">
        {check.state === "none" ? (
          <DropFile
            title="Drop a file you downloaded from another service"
            hint="We'll work out what it is. Nothing is added until you say so."
            disabled={!online}
            onFiles={(files) => void look(files)}
          />
        ) : (
          <Recognised
            check={check}
            headingRef={checkHeading}
            disabled={!online}
            onAdd={(file, match) => {
              setPendingFile({ file, match });
              router.push(`/connect/${match.adapterId}`);
            }}
            onCancel={clear}
          />
        )}
      </section>
      <div className="hm-connect-search">
        <label htmlFor="connector-search">Search services</label>
        <input
          id="connector-search"
          ref={input}
          type="search"
          placeholder="Search services"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <FilterChips
        label="Show services by kind of data"
        options={domains}
        value={selected}
        resultCount={visible.length}
        onChange={(value) => {
          const next = new URLSearchParams(params.toString());
          if (value.length) next.set("domain", value.join(","));
          else next.delete("domain");
          // Shallow update: the app router syncs useSearchParams with history.replaceState,
          // which (unlike router.replace) also works on a prerendered page opened with a query.
          window.history.replaceState(null, "", `/connect${next.size ? `?${next}` : ""}`);
        }}
      />
      <Services heading="Connected" entries={connected} card={card} />
      <Services heading="Add your data" entries={ready} card={card} />
      {waiting.length > 0 && (
        // A search that only matches services in here has to show them.
        <details key={String(narrowed)} open={narrowed} className="hm-connect-waiting">
          <summary>Not available here yet ({waiting.length})</summary>
          <p>
            This site has not been set up to sign in to these services. You can still see what they
            would add.
          </p>
          <div className="hm-connect-grid">{waiting.map(card)}</div>
        </details>
      )}
      {!visible.length && (
        <p role="status">
          No services match your search. Try another search or clear your filters.
        </p>
      )}
    </div>
  );
}

function Services({
  heading,
  entries,
  card,
}: {
  heading: string;
  entries: readonly ConnectorEntry[];
  card: (entry: ConnectorEntry) => ReactNode;
}) {
  if (!entries.length) return null;
  return (
    <section className="hm-connect-section">
      <h2>{heading}</h2>
      <div className="hm-connect-grid">{entries.map(card)}</div>
    </section>
  );
}

function ServiceCard({
  entry,
  connection,
  online,
  now,
}: {
  entry: ConnectorEntry;
  connection: ConnectorConnection | undefined;
  online: boolean;
  now: number;
}) {
  const connected = !!connection && isConnected(connection);
  const sample = connected && connection.mode === "demo" && demoResources(connection).length > 0;
  const app = connected ? appLinkFor(entry.id) : undefined;
  const action = !connected
    ? ACTIONS[entry.status]
    : sample && !worksNow(entry)
      ? "Manage sample data"
      : entry.status === "import"
        ? "Add another file"
        : "Sync again";
  return (
    <article
      className="hm-connect-card"
      data-connected={connected || undefined}
      aria-labelledby={`service-${entry.id}`}
    >
      <ConnectorLogo entry={entry} />
      <div className="hm-connect-card-text">
        <h3 id={`service-${entry.id}`}>{entry.name}</h3>
        {connected ? (
          <p className="hm-connect-sync">
            <span aria-hidden="true" className="hm-connect-dot" />
            {relativeSync(connection.lastSync, now)}
            {sample && " with sample data"}
          </p>
        ) : (
          <p className="hm-connect-description">{entry.whatYouGet}</p>
        )}
        <p className="hm-connect-places">In {placesFor(entry.id)}</p>
        {connection && connection.lastOutcome !== "ok" && (
          <p className="hm-connect-incomplete">Last sync incomplete</p>
        )}
      </div>
      <div className="hm-connect-card-action">
        {app && (
          <ShellLink className="hm-connect-open" href={app.href}>
            Open {app.label}
            <span className="hm-connect-sr-only"> for {entry.name}</span>
          </ShellLink>
        )}
        {online ? (
          <ShellLink className="hm-connect-card-link" href={`/connect/${entry.id}`}>
            <span className="hm-connect-action-label">{action}</span>
            <span className="hm-connect-sr-only"> — {entry.name}</span>
            <ChevronRight className="suite-rtl-mirror" aria-hidden="true" size={18} />
          </ShellLink>
        ) : (
          <button type="button" className="hm-connect-card-link" disabled>
            <span className="hm-connect-action-label">{action}</span>
            <span className="hm-connect-sr-only"> — {entry.name}</span>
          </button>
        )}
      </div>
    </article>
  );
}
