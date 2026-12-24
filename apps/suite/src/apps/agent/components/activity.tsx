// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@jeswr/suite-ui";
import {
  Activity,
  Brain,
  CheckCheck,
  CircleAlert,
  Ellipsis,
  FileCheck,
  FileInput,
  FileText,
  KeyRound,
  ListFilter,
  Mail,
  Shield,
  Square,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDateFormat } from "../../../lib/use-date-format";
import { ShareDialog } from "../../../shell/share";
import { providerName } from "../lib/accounts";
import {
  ACTIVITY_GROUPS,
  type ActivityContext,
  type ActivityFilter,
  type ActivityGroup,
  activityGroup,
  activitySentence,
  filterActivity,
  filterCount,
  NO_FILTER,
  withDays,
} from "../lib/activity";
import {
  AUDIT_SCOPE,
  type AuditEntry,
  auditJsonLd,
  HEAD_MISSING,
  type RangeCheck,
  readAuditHead,
  verifyLatestRange,
} from "../lib/audit";
import { isLoaded } from "../lib/client";
import { saveTabState, tabState } from "../lib/device-state";
import { formatTime, formatWhen } from "../lib/format";
import { useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { resourceSlug } from "../lib/paths";
import {
  loadedRecords,
  readAccounts,
  readApprovals,
  readAudit,
  readControl,
  readProposals,
} from "../lib/readers";
import { AUDIT_SHARE_ROLES, auditShareCapabilities, auditSharingAdapter } from "../lib/share-audit";
import { createAgentVerifier } from "../lib/verify";
import { useMobileSheet } from "./responsive-sheet";
import { QueryRows, Screen } from "./states";

const ICONS = {
  ingest: FileInput,
  proposal: FileText,
  decision: Shield,
  "approval-seen": KeyRound,
  transmission: Mail,
  receipt: CheckCheck,
  control: Square,
  "mandate-change": FileCheck,
  "model-call": Brain,
  "tool-call": Activity,
  conversation: FileText,
  "gate-decision": Shield,
  "record-anchor": FileCheck,
  "tamper-suspected": CircleAlert,
  "personal-data-read": Shield,
  "ledger-checkpoint": Activity,
};
function verdictText(check: RangeCheck): string {
  if (check.ok)
    return "Everything shown here checks out. Nothing has been changed or taken out since your agent wrote it.";
  if (check.problem === HEAD_MISSING)
    return "This can't be checked, because your agent's index of its history is missing.";
  return `Entry ${check.firstBadSeq ?? "shown here"} doesn't match what your agent wrote. It may have been changed since.`;
}
function Verdict({ check }: { check: RangeCheck }) {
  return (
    <div role="status" className="agent-notice" data-tone={check.ok ? "good" : "bad"}>
      <p>{verdictText(check)}</p>
      <p className="agent-muted">
        This only covers what is shown here. It can't tell whether something was never written down.
      </p>
    </div>
  );
}
const ROW_HEIGHT = 56;
const DAY_HEIGHT = 48;
const OVERSCAN = 10;
const VISIBLE_ROWS = 9;
/** Short histories are part of the page; long ones scroll in their own window. */
const WINDOW_FROM = 80;
const FOCUS_KEY = "agent.activity.returnFocus";
interface TimelineRow {
  seq: number;
  at: string;
  kind: AuditEntry["record"]["type"];
  group: ActivityGroup;
  line: string;
  time: string;
  day?: string | undefined;
  top: number;
  height: number;
}
const ActivityRow = memo(function ActivityRow({
  row,
  index,
  count,
  windowed,
}: {
  row: TimelineRow;
  index: number;
  count: number;
  windowed: boolean;
}) {
  const Icon = ICONS[row.kind];
  return (
    <li
      aria-posinset={index + 1}
      aria-setsize={count}
      style={
        windowed
          ? { position: "absolute", top: row.top, height: row.height, width: "100%" }
          : undefined
      }
    >
      {row.day && <h3 className="agent-timeline-day">{row.day}</h3>}
      <Link
        className="agent-timeline-row"
        data-seq={row.seq}
        data-group={row.group}
        href={`/agent/activity/${row.seq}`}
        prefetch={false}
      >
        <Icon size={18} aria-hidden="true" />
        <span className="agent-timeline-summary">{row.line}</span>
        <time dateTime={row.at}>{row.time}</time>
      </Link>
    </li>
  );
});
const NO_CONTEXT: ActivityContext = { proposals: new Map(), accounts: [] };
/** Known row heights and a bounded DOM keep scrolling independent of how much is loaded. */
export const ActivityTimeline = memo(function ActivityTimeline({
  entries,
  context = NO_CONTEXT,
  restoreFocus,
  onRestored,
}: {
  entries: readonly AuditEntry[];
  /** The requests and accounts that let a line say who and what it was about. */
  context?: ActivityContext;
  /** Bring this record's row into the window and focus it (after the drawer closes). */
  restoreFocus?: number | undefined;
  onRestored?: () => void;
}) {
  const { locale } = useDateFormat();
  const windowed = entries.length > WINDOW_FROM;
  const { rows, height } = useMemo(() => {
    // The day and time formatters read the reader's settings, so a change there rebuilds the rows.
    void locale;
    let top = 0;
    const rows = withDays(entries).map(({ entry, day }): TimelineRow => {
      const height = ROW_HEIGHT + (day ? DAY_HEIGHT : 0);
      const row = {
        seq: entry.seq,
        at: entry.at,
        kind: entry.record.type,
        group: activityGroup(entry),
        line: activitySentence(entry, context),
        time: formatTime(entry.at),
        day,
        top,
        height,
      };
      top += height;
      return row;
    });
    return { rows, height: top };
  }, [entries, context, locale]);
  /** The first row at or below a scroll position, a few rows early. */
  const firstRow = useCallback(
    (offset: number) => {
      let low = 0;
      let high = rows.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        const row = rows[middle] as TimelineRow;
        if (row.top + row.height <= offset) low = middle + 1;
        else high = middle;
      }
      return Math.max(0, low - OVERSCAN);
    },
    [rows],
  );
  const [start, setStart] = useState(0);
  const scrollTop = useRef(0);
  const frame = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    },
    [],
  );
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (restoreFocus === undefined) return;
    const index = rows.findIndex((row) => row.seq === restoreFocus);
    const scroller = section.current;
    if (index >= 0 && scroller) {
      // The list remounts at the top: scroll the row into the virtual window first.
      const top = rows[Math.max(0, index - 1)]?.top ?? 0;
      scroller.scrollTop = top;
      scrollTop.current = top;
      setStart(firstRow(top));
    }
    // The drawer's exit animation keeps its focus trap mounted for a few frames, so retry
    // until no dialog remains and focus has held on the row for consecutive frames.
    let frame = 0;
    let held = 0;
    let handle = 0;
    const attempt = () => {
      const last = ++frame >= 120;
      const target =
        (index >= 0
          ? section.current?.querySelector<HTMLElement>(
              `.agent-timeline-row[data-seq="${restoreFocus}"]`,
            )
          : null) ?? (index < 0 || last ? document.getElementById("agent-timeline-heading") : null);
      if (target && !document.querySelector('[role="dialog"]') && document.activeElement !== target)
        // Only a windowed list has already been scrolled to the row.
        target.focus({ preventScroll: windowed });
      held = target && document.activeElement === target ? held + 1 : 0;
      if (held >= 3 || last) {
        onRestored?.();
        return;
      }
      handle = requestAnimationFrame(attempt);
    };
    handle = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(handle);
  }, [restoreFocus, rows, onRestored, firstRow, windowed]);
  const visible = windowed ? rows.slice(start, start + VISIBLE_ROWS + 2 * OVERSCAN) : rows;
  const first = windowed ? start : 0;
  return (
    <section
      ref={section}
      className="agent-timeline"
      aria-label="Activity timeline"
      data-windowed={windowed || undefined}
      tabIndex={windowed ? 0 : undefined}
      onScroll={(event) => {
        scrollTop.current = event.currentTarget.scrollTop;
        if (frame.current === undefined)
          frame.current = requestAnimationFrame(() => {
            frame.current = undefined;
            setStart(firstRow(scrollTop.current));
          });
      }}
    >
      <ol
        aria-label="What your agent did, newest first"
        style={windowed ? { height, position: "relative" } : undefined}
      >
        {visible.map((row, index) => (
          <ActivityRow
            key={row.seq}
            row={row}
            index={first + index}
            count={rows.length}
            windowed={windowed}
          />
        ))}
      </ol>
    </section>
  );
});
function ProvenanceChain({
  entry,
  entries,
  proposals,
}: {
  entry: AuditEntry;
  entries: AuditEntry[];
  proposals: string[];
}) {
  const { client } = useAgentWorkspace();
  if (entry.record.type === "ledger-checkpoint") return null;
  const r = entry.record;
  const proposal = r.proposal ?? (r.type === "proposal" ? r.id : undefined);
  const related = entries.filter(
    (e) =>
      e.record.type !== "ledger-checkpoint" &&
      proposal &&
      (e.record.proposal === proposal || e.record.id === proposal),
  );
  const find = (kind: string) => {
    const found = related.find((e) => e.record.type === kind);
    return found?.record.type !== "ledger-checkpoint" ? found?.record.id : undefined;
  };
  const refs = [
    proposal,
    r.decisionRecord ?? find("decision"),
    r.mandate,
    r.approval,
    r.transmission ?? (r.type === "transmission" ? r.id : undefined),
    r.receipt ?? find("receipt"),
  ];
  const labels = [
    "What it asked to do",
    "The permission check",
    "The permissions you gave it",
    "Your approval",
    "What it did",
    "Confirmation it went through",
  ];
  const href = (ref: string | undefined, index: number): string | undefined => {
    if (!ref) return undefined;
    if (index === 2)
      return ref.startsWith(client.paths.mandates) ? "/agent/permissions/history" : undefined;
    if (
      index === 3 &&
      ref.startsWith(client.paths.approvals) &&
      proposal &&
      proposals.includes(proposal)
    ) {
      const slug = resourceSlug(proposal);
      return slug ? `/agent/approvals/${encodeURIComponent(slug)}` : undefined;
    }
    if (index === 0 && proposals.includes(ref)) {
      const slug = resourceSlug(ref);
      return slug ? `/agent/approvals/${encodeURIComponent(slug)}` : undefined;
    }
    const kind = [
      "proposal",
      "decision",
      "mandate-change",
      "approval-seen",
      "transmission",
      "receipt",
    ][index];
    const linked = entries.find(
      (e) =>
        e.record.type !== "ledger-checkpoint" &&
        e.record.type === kind &&
        (e.record.id === ref || (index === 3 && e.record.approval === ref)),
    );
    return linked ? `/agent/activity/${linked.seq}` : undefined;
  };
  return (
    <ol className="agent-prov" aria-label="How this came about, step by step">
      {labels.map((label, index) => {
        const target = href(refs[index], index);
        return (
          <li key={label} data-missing={!target || undefined}>
            {target ? (
              <Link href={target}>{label}</Link>
            ) : (
              <>
                {label} <span className="agent-muted">Not recorded here</span>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
function RecordDetail({ entry, entries }: { entry: AuditEntry; entries: AuditEntry[] }) {
  const { client } = useAgentWorkspace();
  const approvals = useSteady(
    useAgentQuery(client.paths.approvals, (c) => readApprovals(c)),
    client.paths.approvals,
  );
  const proposals = useSteady(
    useAgentQuery(client.paths.proposals, readProposals),
    client.paths.proposals,
  );
  const { record } = entry;
  const gateRecord = record.type === "gate-decision" || record.type === "record-anchor";
  const approval = record.type === "ledger-checkpoint" ? undefined : record.approval;
  const key =
    approvals.status === "ready"
      ? loadedRecords(approvals.data).find((a) => a.id === approval)?.signingKeyFragment
      : undefined;
  const settled =
    record.type !== "ledger-checkpoint" && record.reason !== undefined ? record.reason : undefined;
  return (
    <>
      <dl className="agent-facts">
        <div>
          <dt>When</dt>
          <dd>{formatWhen(entry.at)}</dd>
        </div>
        {settled === "expired" && (
          <div>
            <dt>Why it ended</dt>
            <dd>Nobody answered in time</dd>
          </div>
        )}
      </dl>
      {!gateRecord && record.type !== "ledger-checkpoint" && record.proposal && (
        <>
          <h2>How this came about</h2>
          <ProvenanceChain
            entry={entry}
            entries={entries}
            proposals={
              proposals.status === "ready" ? loadedRecords(proposals.data).map((p) => p.id) : []
            }
          />
        </>
      )}
      <details>
        <summary>Technical details</summary>
        <dl className="agent-facts">
          <div>
            <dt>Entry</dt>
            <dd>{entry.seq}</dd>
          </div>
          {key && (
            <div>
              <dt>Approved with key</dt>
              <dd>{key}</dd>
            </div>
          )}
          <div>
            <dt>Previous hash</dt>
            <dd>{entry.prev}</dd>
          </div>
          <div>
            <dt>Entry hash</dt>
            <dd>{entry.hash}</dd>
          </div>
        </dl>
        <pre>{JSON.stringify(entry.record, null, 2)}</pre>
      </details>
    </>
  );
}
/** One control for everything that narrows the history. */
function FilterControl({
  value,
  onChange,
  accounts,
}: {
  value: ActivityFilter;
  onChange(next: ActivityFilter): void;
  accounts: readonly { id: string; label: string }[];
}) {
  const count = filterCount(value);
  const toggle = <T,>(items: readonly T[], item: T) =>
    items.includes(item) ? items.filter((other) => other !== item) : [...items, item];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline">
          <ListFilter size={16} aria-hidden="true" />
          {count ? `Filter (${count})` : "Filter"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="agent-app agent-filter" aria-label="Filter activity">
        <fieldset>
          <legend>Show only</legend>
          {ACTIVITY_GROUPS.map(({ id, label }) => (
            <label className="agent-check" key={id}>
              <input
                type="checkbox"
                checked={value.groups.includes(id)}
                onChange={() => onChange({ ...value, groups: toggle(value.groups, id) })}
              />
              {label}
            </label>
          ))}
        </fieldset>
        {accounts.length > 1 && (
          <fieldset>
            <legend>Account</legend>
            {accounts.map(({ id, label }) => (
              <label className="agent-check" key={id}>
                <input
                  type="checkbox"
                  checked={value.accounts.includes(id)}
                  onChange={() => onChange({ ...value, accounts: toggle(value.accounts, id) })}
                />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        <fieldset className="agent-fields">
          <legend className="sr-only">Dates</legend>
          <div>
            <Label htmlFor="activity-from">From</Label>
            <Input
              id="activity-from"
              type="date"
              value={value.from}
              onChange={(e) => onChange({ ...value, from: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="activity-until">Until</Label>
            <Input
              id="activity-until"
              type="date"
              value={value.until}
              onChange={(e) => onChange({ ...value, until: e.target.value })}
            />
          </div>
        </fieldset>
        <Button variant="outline" disabled={!count} onClick={() => onChange(NO_FILTER)}>
          Clear filter
        </Button>
      </PopoverContent>
    </Popover>
  );
}
/**
 * AUTHORED-BY Claude Opus 5.5: "Share with an auditor" (A-021) through the suite's share dialog.
 * One dialog grants view access on the four containers an audit reads, and removes all four.
 */
function AuditorShare({ onClose }: { onClose: () => void }) {
  const { client, session } = useAgentWorkspace();
  const adapter = useMemo(() => auditSharingAdapter(session, client.paths), [session, client]);
  const targets = useMemo(() => adapter.targets.map((target) => target.url), [adapter]);
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={adapter.url}
      name="your agent's records with an auditor"
      kind="folder"
      adapter={adapter}
      caps={auditShareCapabilities}
      roles={AUDIT_SHARE_ROLES}
      groupSession={session}
      groupTargets={targets}
      groupsRemoveOnly
      suiteHref={adapter.url}
      selfWebId={session.webId}
      notice={
        <div className="su-stack">
          <p>
            An auditor you add here can read your agent's activity records, its permissions, the
            proposals it prepared and your approvals. They can view these, not change them, and they
            can't act for your agent. They check the records with the audit tool, signed in with
            their own account.
          </p>
          <p>
            This includes the full text of every message your agent proposed and who each was for,
            and every approval and denial you gave, including ones made after you share.
          </p>
          <p>Removing an auditor removes all of this access. Only share with someone you trust.</p>
        </div>
      }
    />
  );
}
export function ActivityScreen({ seq }: { seq?: string }) {
  const { client, session } = useAgentWorkspace();
  const router = useRouter();
  const mobile = useMobileSheet();
  const [filter, setFilter] = useState(NO_FILTER);
  const [limit, setLimit] = useState(500);
  const [share, setShare] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const [check, setCheck] = useState<{ rows: unknown; result: RangeCheck }>();
  const latest = useAgentQuery(client.paths.audit, async (c) =>
    readAudit(c, {
      limit,
      // With what followed soon after: a confirmation always comes after the thing it confirms.
      ...(seq && /^[1-9]\d{0,5}$/.test(seq) ? { before: Number(seq) + 51 } : {}),
    }),
  );
  const query = useSteady(latest, client.paths.audit);
  // Watch the actual container as well as local range changes.
  const head = useAgentQuery(client.paths.audit, readAuditHead);
  const allAccounts = useSteady(
    useAgentQuery(client.paths.accounts, readAccounts),
    client.paths.accounts,
  );
  const allProposals = useSteady(
    useAgentQuery(client.paths.proposals, readProposals),
    client.paths.proposals,
  );
  const context = useMemo(
    (): ActivityContext => ({
      proposals: new Map(
        allProposals.status === "ready"
          ? loadedRecords(allProposals.data).map((p) => [p.id, p])
          : [],
      ),
      accounts: allAccounts.status === "ready" ? loadedRecords(allAccounts.data) : [],
    }),
    [allProposals, allAccounts],
  );
  const controls = useAgentQuery(session.storageUrl, (c) =>
    readControl(c, createAgentVerifier(session)),
  );
  const entries = useMemo(
    () => (query.status === "ready" ? loadedRecords(query.data) : []),
    [query],
  );
  // Pick up the row to refocus whenever the list shows again after the record drawer closes.
  const [returnTo, setReturnTo] = useState<number>();
  useEffect(() => {
    if (seq) return;
    const stored = tabState(FOCUS_KEY);
    if (stored && /^[1-9]\d{0,5}$/.test(stored)) setReturnTo(Number(stored));
  }, [seq]);
  const restored = useCallback(() => {
    saveTabState(FOCUS_KEY, undefined);
    setReturnTo(undefined);
  }, []);
  const shown = useMemo(() => filterActivity(entries, filter), [entries, filter]);
  const selected = entries.find((e) => String(e.seq) === seq);
  const runCheck = () => {
    const failed = query.status === "ready" ? query.data.find((row) => !isLoaded(row)) : undefined;
    const result: RangeCheck = failed
      ? {
          ok: false,
          firstBadSeq: Number(failed.url.split("/").at(-1)?.replace(".ttl", "")),
          problem: "Unreadable record",
          scope: AUDIT_SCOPE,
        }
      : verifyLatestRange(
          entries.toReversed(),
          head.status === "ready" ? head.data : undefined,
          seq ? Number(seq) : head.data?.seq,
        );
    setCheck({ rows: query.status === "ready" ? query.data : undefined, result });
  };
  const exportRange = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(auditJsonLd(entries, client.paths.audit), null, 2)], {
        type: "application/ld+json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "agent-audit.jsonld";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const validCheck =
    check && query.status === "ready" && check.rows === query.data ? check.result : undefined;
  // Only a list and a last entry that were both just read may be checked against each other.
  const ready = latest.status === "ready" && head.status === "ready";
  const unverified =
    controls.status === "ready"
      ? controls.data.filter((row) => !isLoaded(row) || row.verified !== "verified").length
      : 0;
  const accounts = context.accounts.flatMap((a) => {
    const id = resourceSlug(a.id);
    return id ? [{ id, label: a.label ?? providerName(a.provider) }] : [];
  });
  return (
    <Screen
      title="Activity"
      lead="What your agent has done, newest first."
      actions={
        <>
          <FilterControl value={filter} onChange={setFilter} accounts={accounts} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={more} variant="outline" aria-label="More">
                <Ellipsis size={16} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={!ready} onSelect={runCheck}>
                Check these are complete
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!entries.length} onSelect={exportRange}>
                Export
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setShare(true)}>
                Share with an auditor
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      {!seq && validCheck && <Verdict check={validCheck} />}
      {unverified > 0 && (
        <p className="agent-notice" data-tone="warn">
          {unverified === 1
            ? "One instruction to your agent couldn't be checked as yours, so it has no effect."
            : `${unverified} instructions to your agent couldn't be checked as yours, so they have no effect.`}
        </p>
      )}
      <h2 id="agent-timeline-heading" tabIndex={-1} className="sr-only">
        What your agent did
      </h2>
      <p role="status" className={filterCount(filter) ? "agent-muted" : "sr-only"}>
        {filterCount(filter) > 0 &&
          query.status === "ready" &&
          `Showing ${shown.length} of ${entries.length}`}
      </p>
      <QueryRows
        query={query}
        empty={{
          title: "Nothing yet",
          body: "Everything your agent does is written down here, with what let it do it.",
        }}
      >
        {() => (
          <>
            {shown.length ? (
              <ActivityTimeline
                key={JSON.stringify(filter)}
                entries={shown}
                context={context}
                restoreFocus={returnTo}
                onRestored={restored}
              />
            ) : (
              entries.length > 0 && (
                <div className="agent-empty">
                  <h3>Nothing matches this filter</h3>
                  <Button variant="outline" onClick={() => setFilter(NO_FILTER)}>
                    Clear filter
                  </Button>
                </div>
              )
            )}
            {entries.length === limit && limit < 5000 && (
              <Button
                variant="outline"
                onClick={() => {
                  setLimit((n) => Math.min(5000, n + 500));
                  query.reload();
                }}
              >
                Show earlier activity
              </Button>
            )}
          </>
        )}
      </QueryRows>
      <Sheet
        open={seq !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            if (seq) saveTabState(FOCUS_KEY, seq);
            router.push("/agent/activity");
          }
        }}
      >
        <SheetContent
          side={mobile ? "bottom" : "right"}
          className="agent-app agent-detail-sheet"
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <SheetTitle asChild>
            <h1>{selected ? activitySentence(selected, context) : `Entry ${seq}`}</h1>
          </SheetTitle>
          <SheetDescription className="sr-only">
            What your agent did, what let it, and the details it wrote down
          </SheetDescription>
          {selected ? (
            <RecordDetail entry={selected} entries={entries} />
          ) : (
            <p>
              {query.status === "loading"
                ? "Loading…"
                : "This entry couldn't be read, or is older than what is loaded here."}
            </p>
          )}
          <Button variant="outline" disabled={!ready} onClick={runCheck}>
            Check this is unchanged
          </Button>
          {validCheck && <Verdict check={validCheck} />}
        </SheetContent>
      </Sheet>
      {share && (
        <AuditorShare
          onClose={() => {
            setShare(false);
            // The menu item that opened this is gone, so go back to its menu.
            requestAnimationFrame(() => more.current?.focus());
          }}
        />
      )}
    </Screen>
  );
}
