// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account } from "@jeswr/agent-model";
import { Button, Input } from "@jeswr/suite-ui";
import {
  Brain,
  Calendar,
  CircleCheck,
  CircleHelp,
  CreditCard,
  Mail,
  Plug,
  Signature,
} from "lucide-react";
import Link from "next/link";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLeftUnsaved } from "../../../shell/unsaved/use-left-unsaved";
import {
  approvalExplanation,
  approvalKind,
  failureLabel,
  formatMoney,
  type Outlook,
  proposalSentence,
} from "../lib/approval-details";
import type { Row } from "../lib/client";
import { collection, isComplete, metadataOf } from "../lib/collections";
import { saveTabState, tabState } from "../lib/device-state";
import { formatRelativeTime } from "../lib/format";
import {
  type Query,
  useAgentInvalidate,
  useAgentQuery,
  useAgentWorkspace,
  useBackoffPoll,
  useSteady,
} from "../lib/hooks";
import { mandateBoundaries } from "../lib/mandate-rules";
import {
  activateMandate,
  allowSimilar,
  canAllowSimilar,
  loadVerifiedMandate,
  PendingRevocation,
  proposalBadge,
} from "../lib/mandates";
import type { MemoryRequest } from "../lib/memory";
import { resourceSlug } from "../lib/paths";
import {
  canBulkApprove,
  conservativeReason,
  type PendingApproval,
  shownProposalDigest,
} from "../lib/queue";
import { loadedRecords, readAccounts } from "../lib/readers";
import { createAgentSigner } from "../lib/sign";
import { type ApprovalWork, useApprovalWork } from "../lib/use-queue";
import { whileSaving } from "../lib/while-saving";
import { AgentControl } from "./agent-control";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { ApprovedNote, useKeptPlace, useOutlook } from "./approved-note";
import { EarlierRequests } from "./earlier-requests";
import {
  lostPermissions,
  MemoryPermission,
  MemoryRequestCard,
  MemoryRequestDetail,
  useMemoryDecisions,
} from "./memories";
import { RequestPreview } from "./request-preview";
import { CollectionNotice, DetailScreen, QueryRows, Screen } from "./states";
import { OfflineBanner, useDaemonStatus } from "./status-pill";
import { useAgentClock } from "./use-agent-clock";

const UNCHECKED = {
  reason: "Your permissions couldn't be checked",
  rule: "Your permissions couldn't be checked",
};
/**
 * The shared approval queue (verified records only, complete trust collections) with each
 * row's badge and "allow similar" option evaluated against the verified current mandate.
 * Re-evaluated on the clock and at every policy boundary, so "Allowed" never outlives it.
 */
function useQueue(base: ApprovalWork["queue"]): ApprovalWork["queue"] {
  const { session } = useAgentWorkspace();
  const mandate = useAgentQuery(session.storageUrl, (c) => loadVerifiedMandate(c, session));
  const unchecked = mandate.status === "error";
  const policy = mandate.status === "ready" ? mandate.data : undefined;
  const boundaries = useMemo(() => mandateBoundaries(policy), [policy]);
  const now = useAgentClock(boundaries);
  const rows = base.status === "ready" ? base.data : undefined;
  const [evaluated, setEvaluated] = useState<{
    rows: typeof rows;
    policy: typeof policy;
    now: number;
    unchecked: boolean;
    data: Row<PendingApproval>[];
  }>();
  useEffect(() => {
    if (!rows || mandate.status === "loading") return;
    let active = true;
    void Promise.all(
      rows.map(async (row) =>
        "record" in row
          ? {
              ...row,
              record: {
                ...row.record,
                // The mandate's badge never relaxes the queue's own (prohibited, renewal) reason.
                reason: conservativeReason(
                  row.record.reason,
                  await proposalBadge(policy, row.record.proposal, new Date(now)),
                ),
                similarAllowed: await canAllowSimilar(policy, row.record.proposal, new Date(now)),
                explanation: unchecked
                  ? UNCHECKED
                  : await approvalExplanation(policy, row.record.proposal, new Date(now)),
              },
            }
          : row,
      ),
    ).then((data) => {
      if (active) setEvaluated({ rows, policy, now, unchecked, data });
    });
    return () => {
      active = false;
    };
  }, [rows, policy, now, mandate.status, unchecked]);
  if (base.status !== "ready") return base;
  if (!evaluated) return { status: "loading", reload: base.reload } as const;
  const settled = mandate.status !== "loading" && evaluated.unchecked === unchecked;
  if (settled && evaluated.rows === rows && evaluated.policy === policy && evaluated.now === now)
    return { ...base, data: collection(evaluated.data, metadataOf(base.data)) };
  // While a re-evaluation is in flight, keep the list mounted (typed confirmations, focus and
  // list position survive a clock tick) but never keep showing a stale "Allowed": carry over
  // earlier badges only for the same proposal and terms, downgraded, and nothing permissive.
  const previous = new Map(
    evaluated.data.flatMap((row) =>
      "record" in row
        ? [[`${row.record.proposal.id} ${shownProposalDigest(row.record.proposal)}`, row.record]]
        : [],
    ),
  );
  const data = (rows ?? []).map((row) => {
    if (!("record" in row)) return row;
    const earlier = previous.get(
      `${row.record.proposal.id} ${shownProposalDigest(row.record.proposal)}`,
    );
    const reason = conservativeReason(row.record.reason, earlier?.reason ?? row.record.reason);
    return {
      ...row,
      record: {
        ...row.record,
        reason: reason === "Allowed" ? "Ask first" : reason,
        similarAllowed: false,
        explanation: (settled && evaluated.policy === policy
          ? earlier?.explanation
          : undefined) ?? {
          reason: "Checking your permissions",
          rule: "Checking your permissions",
        },
      },
    };
  });
  return { ...base, data: collection(data, metadataOf(base.data)) };
}

const ICONS: Record<string, typeof Mail> = {
  send: Mail,
  remember: Brain,
  book: Calendar,
  pay: CreditCard,
  connect: Plug,
  sign: Signature,
};
const rowKey = (row: PendingApproval) => `${row.proposal.id} ${shownProposalDigest(row.proposal)}`;
const lapse = (row: PendingApproval) =>
  formatRelativeTime(row.expiresIn, 0, true)
    .replace("Expires", "Lapses")
    .replace("Expired", "Lapsed");

function RequestHeading({
  row,
  accounts,
  heading: Heading = "h3",
}: {
  row: PendingApproval;
  accounts: Account[];
  heading?: "h2" | "h3";
}) {
  const Icon = ICONS[approvalKind(row.proposal.intent.action)] ?? CircleHelp;
  const { title, detail } = proposalSentence(row.proposal, accounts);
  return (
    <div className="agent-request-head">
      <span className="agent-request-icon" aria-hidden="true">
        <Icon size={18} />
      </span>
      <div>
        <Heading>{title}</Heading>
        {detail && <p className="agent-muted">{detail}</p>}
      </div>
    </div>
  );
}

/** Why the person is being asked, or why this can't happen, and how long there is to decide. */
function RequestReason({ row }: { row: PendingApproval }) {
  return (
    <div className="agent-request-why">
      {row.needsNewApproval && row.state === "pending" && (
        <p>
          <strong>This changed after you decided, so it needs a new decision.</strong>
        </p>
      )}
      <p className="agent-muted">
        {row.explanation?.reason ?? "Checking your permissions"}.{" "}
        {row.state === "pending" && `${lapse(row)}.`}
      </p>
    </div>
  );
}

function DecisionState({ row, outlook }: { row: PendingApproval; outlook: Outlook }) {
  if (row.state === "pending") return null;
  return (
    <div className="agent-decided" data-state={row.state}>
      {row.state === "approved" ? (
        <>
          <p>
            <ApprovedNote
              subject={row.proposal.intent}
              outlook={outlook}
              overdue={row.overdue}
              control
            />
          </p>
          {outlook.agent !== "stopped" && <AgentControl stopped={false} link />}
        </>
      ) : row.state === "sent" ? (
        <p>{approvalKind(row.proposal.intent.action) === "send" ? "Sent" : "Done"}</p>
      ) : row.state === "failed" ? (
        <p>{failureLabel(row.proposal.intent.action, row.problem)}</p>
      ) : (
        <p>Declined. Your agent won't do this.</p>
      )}
    </div>
  );
}

function ApprovalDetail({
  row,
  outlook,
  accounts,
  decide,
  busy,
  similar,
}: {
  row: PendingApproval;
  outlook: Outlook;
  accounts: Account[];
  decide(row: PendingApproval, decision: "approve" | "deny"): void;
  busy: boolean;
  similar(row: PendingApproval): void;
}) {
  const [confirmation, setConfirmation] = useState("");
  const [copyState, setCopyState] = useState("");
  // Each re-check withdraws the option until it is confirmed again: disable it, don't remove it.
  const [offerSimilar, setOfferSimilar] = useState(false);
  useEffect(() => {
    if (row.similarAllowed) setOfferSimilar(true);
  }, [row.similarAllowed]);
  const never = row.reason === "Never";
  const { amount, action: kindOfAction } = row.proposal.intent;
  const needsConfirmation =
    amount.value > 0 ||
    ["pay", "Transfer", "https://jeswr.org/ns/agent#Transfer"].includes(kindOfAction);
  const action = useRef(decide);
  action.current = decide;
  // The shortcuts work from the moment the buttons can be seen, so an early key isn't lost.
  useLayoutEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        target.closest(
          "input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog]:not(.agent-detail-sheet),[role=alertdialog]",
        )
      )
        return;
      // A setup sheet may be open outside the detail's DOM subtree.
      if (
        document.querySelector(
          '[data-slot="sheet-content"]:not(.agent-approval-detail),[role="alertdialog"]',
        )
      )
        return;
      if (
        !busy &&
        row.state === "pending" &&
        (event.key === "d" || (event.key === "a" && row.reason !== "Never"))
      ) {
        event.preventDefault();
        action.current(row, event.key === "a" ? "approve" : "deny");
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [row, busy]);
  return (
    <article className="agent-card agent-request">
      <RequestHeading row={row} accounts={accounts} heading="h2" />
      <RequestPreview proposal={row.proposal} accounts={accounts} />
      <RequestReason row={row} />
      <div role="status">
        <DecisionState row={row} outlook={outlook} />
      </div>
      {row.state === "approved" && (
        <div className="agent-request-actions">
          <Button variant="outline" disabled={busy} onClick={() => decide(row, "deny")}>
            Decline after all
          </Button>
        </div>
      )}
      {row.state === "pending" && (
        <>
          {never && <NeverNote />}
          <div className="agent-request-actions" data-sticky>
            {!never && (
              <Button disabled={busy} onClick={() => decide(row, "approve")}>
                Approve
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => decide(row, "deny")}>
              Decline
            </Button>
            <span className="agent-shortcuts agent-muted">
              {never ? (
                <>
                  Press <kbd>D</kbd> to decline
                </>
              ) : (
                <>
                  Press <kbd>A</kbd> to approve or <kbd>D</kbd> to decline
                </>
              )}
            </span>
          </div>
          {offerSimilar && !never && (
            <section className="agent-similar" aria-label="Allow this for a while">
              <p>
                Expecting this again? For 7 days your agent can do the same thing for the same
                person, from the same account, without asking you
                {amount.value > 0
                  ? `, up to ${formatMoney(amount.value, amount.currency)} each time`
                  : ""}
                .
              </p>
              {needsConfirmation && (
                <label htmlFor="agent-similar-confirm">
                  Type CONFIRM to allow similar actions
                  <Input
                    id="agent-similar-confirm"
                    value={confirmation}
                    autoComplete="off"
                    onChange={(e) => setConfirmation(e.target.value)}
                  />
                </label>
              )}
              <Button
                variant="outline"
                disabled={
                  busy || !row.similarAllowed || (needsConfirmation && confirmation !== "CONFIRM")
                }
                onClick={() => similar(row)}
              >
                Approve and allow similar for 7 days
              </Button>
            </section>
          )}
        </>
      )}
      <details>
        <summary>Technical details</summary>
        <dl className="agent-facts">
          <dt>Permission that applies</dt>
          <dd>{row.explanation?.rule ?? "Checking your permissions"}</dd>
          <dt>Your signed decision</dt>
          <dd>
            {row.verification === "verified"
              ? "Signature checked"
              : row.verification === "unchecked"
                ? "None yet"
                : "Signature could not be verified"}
          </dd>
          <dt>Sent through</dt>
          <dd>{row.proposal.intent.binding}</dd>
          <dt>Recipient's fingerprint</dt>
          <dd>
            <code>{row.proposal.intent.recipientHash}</code>
          </dd>
          <dt>Fingerprint of these exact terms</dt>
          <dd>
            <code>{row.proposal.intent.termsDigest}</code>
          </dd>
        </dl>
        <p className="agent-muted">
          Your approval only counts for these exact terms and the text shown above. If anything
          changes, you are asked again.
        </p>
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(row.proposal.intent.termsDigest);
              setCopyState("Copied");
            } catch {
              setCopyState("Couldn't copy it. Select the text to copy it.");
            }
          }}
        >
          Copy the fingerprint
        </Button>
        <p role="status">{copyState}</p>
        {row.explanation?.ruleDetails && (
          <section aria-label="Permission rule">
            <pre>
              <code>{row.explanation.ruleDetails}</code>
            </pre>
          </section>
        )}
        <Link href="/agent/permissions">See your permissions</Link>
      </details>
    </article>
  );
}
function NeverNote() {
  return (
    <p className="agent-notice" data-tone="warn">
      Your agent can't do this, and approving isn't possible. To allow it, change what your agent
      may do in <Link href="/agent/permissions">Permissions</Link>.
    </p>
  );
}
/** Arrow keys step through the requests, wrapping at either end. */
function stepThroughRequests(event: ReactKeyboardEvent<HTMLAnchorElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const links = [
    ...(event.currentTarget
      .closest(".agent-page")
      ?.querySelectorAll<HTMLAnchorElement>("[data-agent-approval-link]") ?? []),
  ];
  const index = links.indexOf(event.currentTarget);
  links[(index + (event.key === "ArrowDown" ? 1 : links.length - 1)) % links.length]?.focus();
}
function RequestCard({
  row,
  outlook,
  accounts,
  busy,
  decide,
  selection,
}: {
  row: PendingApproval;
  outlook: Outlook;
  accounts: Account[];
  busy: boolean;
  decide(row: PendingApproval, decision: "approve" | "deny"): void;
  selection?: { checked: boolean; change(checked: boolean): void } | undefined;
}) {
  const { title, detail } = proposalSentence(row.proposal, accounts);
  const never = row.reason === "Never";
  const kept = useKeptPlace<HTMLDivElement>(row.state === "pending");
  const act = (decision: "approve" | "deny") => {
    kept.act();
    decide(row, decision);
  };
  return (
    <li className="agent-card agent-request" data-never={never || undefined}>
      {selection && (
        <label className="agent-check agent-select">
          <input
            type="checkbox"
            checked={selection.checked}
            onChange={(event) => selection.change(event.target.checked)}
          />
          Select <span className="sr-only">{[title, detail].filter(Boolean).join(", ")}</span>
        </label>
      )}
      <RequestHeading row={row} accounts={accounts} />
      <RequestPreview proposal={row.proposal} accounts={accounts} />
      <RequestReason row={row} />
      <div ref={kept.place} tabIndex={-1} className="agent-focus-target">
        <DecisionState row={row} outlook={outlook} />
      </div>
      <div className="agent-request-actions">
        {row.state === "pending" && (
          <>
            {!never && (
              <Button
                disabled={busy}
                aria-label={`Approve: ${title}`}
                onClick={() => act("approve")}
              >
                Approve
              </Button>
            )}
            <Button
              variant="outline"
              disabled={busy}
              aria-label={`Decline: ${title}`}
              onClick={() => act("deny")}
            >
              Decline
            </Button>
          </>
        )}
        <Link
          data-agent-approval-link
          data-agent-approval-id={row.proposal.id}
          aria-label={`Details: ${[title, detail].filter(Boolean).join(", ")}`}
          onClick={() => saveTabState("agent.approvals.returnFocus", row.proposal.id)}
          href={`/agent/approvals/${encodeURIComponent(resourceSlug(row.proposal.id) ?? "")}`}
          onKeyDown={stepThroughRequests}
        >
          Details
        </Link>
      </div>
    </li>
  );
}
export function ApprovalsScreen({ id }: { id?: string }) {
  const work = useApprovalWork({ follow: true });
  const query = useQueue(work.queue);
  const remember = useMemoryDecisions(
    work.memories.status === "ready" ? loadedRecords(work.memories.data) : [],
  );
  const status = useDaemonStatus();
  const { client, session } = useAgentWorkspace();
  const invalidate = useAgentInvalidate();
  const device = useApprovalDevice();
  const accounts = useSteady(
    useAgentQuery(client.paths.accounts, readAccounts),
    client.paths.accounts,
  );
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const [selectionNotice, setSelectionNotice] = useState("");
  const [optimistic, setOptimistic] = useState<
    Record<string, { digest: string; state: "approved" | "denied" }>
  >({});
  const [selecting, setSelecting] = useState(false);
  const [here, setHere] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState(false);
  const leftUnsaved = useLeftUnsaved(session);
  const [pendingRevocation, setPendingRevocation] = useState<PendingRevocation>();
  const latestQuery = useRef(query);
  latestQuery.current = query;
  useEffect(() => {
    if (query.status !== "ready") return;
    const proposals = new Map(
      loadedRecords(query.data).map((row) => [row.proposal.id, row.proposal]),
    );
    const stale = [...selected].filter(([id, digest]) => {
      const proposal = proposals.get(id);
      return !proposal || shownProposalDigest(proposal) !== digest;
    });
    if (!stale.length) return;
    if (stale.some(([id]) => proposals.has(id)))
      setSelectionNotice("A selected request changed. Please review it and select it again.");
    setSelected((current) => {
      const next = new Map(current);
      for (const [id] of stale) next.delete(id);
      return next;
    });
  }, [query, selected]);
  useEffect(() => {
    if (id || query.status !== "ready") return;
    const stored = tabState("agent.approvals.returnFocus");
    if (!stored) return;
    let frame = 0;
    let handle = 0;
    const restore = () => {
      const target = document.querySelector<HTMLElement>(
        `[data-agent-approval-id="${CSS.escape(stored)}"]`,
      );
      if (target && !document.querySelector('[role="dialog"]')) {
        target.focus();
        saveTabState("agent.approvals.returnFocus", undefined);
      } else if (++frame < 120) handle = requestAnimationFrame(restore);
    };
    handle = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(handle);
  }, [id, query.status]);
  const decide = (
    rows: PendingApproval[],
    decision: "approve" | "deny",
    similar = false,
    bulk = false,
  ) => {
    if (inFlight.current) return;
    void device.requireKey(() => {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      setError(false);
      const run = async () => {
        for (const row of rows) {
          const proposal = row.proposal;
          if (bulk) {
            const current = latestQuery.current;
            const latest =
              current.status === "ready"
                ? loadedRecords(current.data).find(
                    (candidate) => candidate.proposal.id === proposal.id,
                  )
                : undefined;
            if (
              !latest ||
              shownProposalDigest(latest.proposal) !== shownProposalDigest(proposal) ||
              !canBulkApprove([latest])
            )
              continue;
          }
          setOptimistic((current) => ({
            ...current,
            [proposal.id]: {
              digest: shownProposalDigest(proposal),
              state: decision === "approve" ? "approved" : "denied",
            },
          }));
          try {
            const mandate = await loadVerifiedMandate(client, session);
            if (decision === "approve" && (await proposalBadge(mandate, proposal)) === "Never")
              throw new Error("Your permissions never allow this");
            if (similar) {
              if (!mandate) throw new Error("Give your agent permissions first");
              if (!(await canAllowSimilar(mandate, proposal)))
                throw new Error("These permissions require confirmation");
              await activateMandate(
                client,
                session,
                allowSimilar(
                  mandate,
                  proposal,
                  `${client.paths.mandates}${crypto.randomUUID()}.trig`,
                ),
                new Date(),
                mandate,
              );
            }
            if (bulk) {
              const current = await client.read(proposal.id, "action-proposal");
              if (shownProposalDigest(current.record) !== shownProposalDigest(proposal)) {
                setSelectionNotice(
                  "A selected request changed. Please review it and select it again.",
                );
                continue;
              }
            }
            work.hold(await createAgentSigner(session, client).signApproval(proposal, decision));
          } catch (error) {
            if (error instanceof PendingRevocation) throw error;
            throw new Error("Approval couldn't be saved");
          } finally {
            setOptimistic((current) => {
              const next = { ...current };
              delete next[proposal.id];
              return next;
            });
          }
        }
        setSelected(new Map());
        if (bulk) setSelecting(false);
      };
      void whileSaving(run())
        .catch((error) => {
          if (error instanceof PendingRevocation) setPendingRevocation(error);
          else setError(true);
          leftUnsaved(
            error instanceof PendingRevocation
              ? lostPermissions(error)
              : {
                  app: "Agent",
                  what: "answer to your agent",
                  detail: "Open Approvals in Agent to see what is still waiting, and answer again.",
                },
          );
        })
        .finally(() => {
          inFlight.current = false;
          setBusy(false);
          query.reload();
        });
    });
  };
  const outlook = useOutlook(status, accounts);
  const own = accounts.status === "ready" ? loadedRecords(accounts.data) : [];
  const rows =
    query.status === "ready"
      ? loadedRecords(query.data).map((row) => {
          const local = optimistic[row.proposal.id];
          return busy &&
            isComplete(query.data) &&
            local &&
            local.digest === shownProposalDigest(row.proposal) &&
            row.state === "pending" &&
            !row.needsNewApproval
            ? { ...row, state: local.state, approvedAwaitingSend: local.state === "approved" }
            : row;
        })
      : [];
  const decisionNotice = [
    ["approved", "approved and waiting for the agent"],
    ["denied", "declined"],
    ["sent", "done"],
    ["failed", "not done"],
  ]
    .flatMap(([state, label]) => {
      const count = [...rows, ...remember.requests].filter((row) => row.state === state).length;
      return count ? [`${count} ${count === 1 ? "request" : "requests"} ${label}.`] : [];
    })
    .join(" ");
  const decideHere = (row: PendingApproval, decision: "approve" | "deny") => {
    // A decided card stays where it is, so the next one never slides under a second click.
    setHere((current) => new Set(current).add(rowKey(row)));
    decide([row], decision);
  };
  const waiting = rows.filter(
    (row) => row.reason !== "Never" && (row.state === "pending" || here.has(rowKey(row))),
  );
  const never = rows.filter(
    (row) => row.reason === "Never" && (row.state === "pending" || here.has(rowKey(row))),
  );
  const underWay = rows.filter((row) => row.state === "approved" && !here.has(rowKey(row)));
  const toRemember = remember.requests.filter(
    (request) => request.state === "pending" || remember.here.has(request.id),
  );
  const remembering = remember.requests.filter(
    (request) => request.state === "approved" && !remember.here.has(request.id),
  );
  const reloadAll = () => {
    query.reload();
    work.memories.reload();
  };
  const settling =
    work.memories.status === "ready"
      ? loadedRecords(work.memories.data)
          .filter(({ state }) => state === "approved")
          .map(({ id }) => id)
          .join(" ")
      : "";
  useBackoffPoll(settling || undefined, () => invalidate(client.paths.memoryPending, true));
  const all: Query<Row<PendingApproval | MemoryRequest>[]> =
    query.status !== "ready"
      ? query
      : work.memories.status === "loading"
        ? { status: "loading", reload: reloadAll }
        : {
            status: "ready",
            failed: query.failed || (work.memories.status === "ready" && work.memories.failed),
            reload: reloadAll,
            data: collection<PendingApproval | MemoryRequest>(
              [
                ...query.data,
                ...(work.memories.status === "ready"
                  ? work.memories.data.filter((row) => "error" in row)
                  : []),
                ...remember.requests.map((record) => ({
                  url: record.id,
                  etag: record.etag,
                  verified: "unchecked" as const,
                  record,
                })),
              ],
              metadataOf(query.data),
            ),
          };
  const open = waiting.filter((row) => row.state === "pending");
  // Several at once only ever means the same action for the same person.
  const several = open.some((row) =>
    open.some((other) => other !== row && canBulkApprove([row, other])),
  );
  const chosen = rows.filter(
    (row) => selected.get(row.proposal.id) === shownProposalDigest(row.proposal),
  );
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Map());
  };
  const card = (row: PendingApproval) => (
    <RequestCard
      key={row.proposal.id}
      row={row}
      outlook={outlook}
      accounts={own}
      busy={busy}
      decide={decideHere}
      selection={
        selecting && row.state === "pending" && row.reason !== "Never"
          ? {
              checked: selected.get(row.proposal.id) === shownProposalDigest(row.proposal),
              change(checked) {
                setSelectionNotice("");
                setSelected((current) => {
                  const next = new Map(current);
                  if (checked) next.set(row.proposal.id, shownProposalDigest(row.proposal));
                  else next.delete(row.proposal.id);
                  return next;
                });
              },
            }
          : undefined
      }
    />
  );
  // Requests to act and requests to remember are one list, newest first.
  const cards = [
    ...waiting.map((row) => ({ at: row.proposal.createdAt, node: card(row) })),
    ...toRemember.map((request) => ({
      at: request.at ?? "",
      node: (
        <MemoryRequestCard
          key={request.id}
          request={request}
          busy={remember.busy}
          outlook={outlook}
          decide={remember.decide}
          onOpen={() => saveTabState("agent.approvals.returnFocus", request.id)}
          onStep={stepThroughRequests}
        />
      ),
    })),
  ].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  const notices = (
    <>
      <OfflineBanner status={status} />
      {!id && (
        <p
          role="status"
          aria-live="polite"
          className={selectionNotice ? "agent-notice" : "sr-only"}
        >
          {[selectionNotice, decisionNotice].filter(Boolean).join(" ")}
        </p>
      )}
      {work.memories.status === "error" && (
        <div role="alert" className="agent-notice" data-tone="bad">
          <p>Couldn't check what your agent wants to remember.</p>
          <Button variant="outline" onClick={work.memories.reload}>
            Try again
          </Button>
        </div>
      )}
      {(error || remember.failed) && (
        <p role="alert" className="agent-notice" data-tone="bad">
          Couldn't save your decision. Try again.
        </p>
      )}
      {pendingRevocation && (
        <div role="alert" className="agent-notice" data-tone="bad">
          <p>{pendingRevocation.message}</p>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void pendingRevocation
                .retry()
                .then(
                  () => setPendingRevocation(undefined),
                  (error) => setPendingRevocation(error as PendingRevocation),
                )
                .finally(() => {
                  setBusy(false);
                  query.reload();
                });
            }}
          >
            Try again
          </Button>
        </div>
      )}
    </>
  );
  if (id)
    return (
      <DetailScreen
        title="Approval request"
        back={{ href: "/agent/approvals", label: "Approvals" }}
        className="agent-approval-detail"
      >
        {notices}
        <QueryRows query={all} empty="This request isn't waiting for you any more">
          {() => {
            const row = rows.find((row) => resourceSlug(row.proposal.id) === id);
            const request = remember.requests.find((request) => request.slug === id);
            if (!row && request)
              return (
                <>
                  <MemoryPermission memories={[request]} />
                  <MemoryRequestDetail
                    request={request}
                    busy={remember.busy}
                    outlook={outlook}
                    decide={remember.decide}
                  />
                </>
              );
            return row ? (
              <ApprovalDetail
                key={`${row.proposal.id}:${shownProposalDigest(row.proposal)}`}
                row={row}
                outlook={outlook}
                accounts={own}
                busy={busy}
                decide={(row, decision) => decide([row], decision)}
                similar={(row) => decide([row], "approve", true)}
              />
            ) : (
              <p>
                This request isn't waiting for you any more. You can find it under Earlier in{" "}
                <Link href="/agent/approvals">Approvals</Link>.
              </p>
            );
          }}
        </QueryRows>
      </DetailScreen>
    );
  return (
    <Screen
      title="Approvals"
      lead="Things your agent wants to do, and needs your say-so for."
      actions={
        several && !selecting ? (
          <Button variant="outline" onClick={() => setSelecting(true)}>
            Select several
          </Button>
        ) : undefined
      }
    >
      {notices}
      <QueryRows
        query={all}
        empty={{
          title: "Nothing waiting for you",
          body: "When your agent needs your say-so, the request appears here with exactly what it would do.",
        }}
      >
        {() => (
          <>
            {selecting && (
              <div className="agent-select-bar">
                <p>
                  {chosen.length === 0
                    ? `Choose requests that do the same thing for the same person.${toRemember.length ? " Things to remember are approved one at a time." : ""}`
                    : canBulkApprove(chosen)
                      ? `${chosen.length} selected`
                      : "These differ in what they do or who they are for. Approve them one at a time."}
                </p>
                <Button
                  disabled={busy || !canBulkApprove(chosen)}
                  onClick={() => decide(chosen, "approve", false, true)}
                >
                  Approve all
                </Button>
                <Button variant="outline" disabled={busy} onClick={stopSelecting}>
                  Done selecting
                </Button>
              </div>
            )}
            {work.memories.status === "ready" && <CollectionNotice rows={work.memories.data} />}
            <MemoryPermission memories={toRemember} />
            {cards.length > 0 && (
              <ul className="agent-requests" aria-label="Approval requests">
                {cards.map(({ node }) => node)}
              </ul>
            )}
            {!cards.length && all.status === "ready" && all.data.length > 0 && (
              <p className="agent-caught-up">
                <CircleCheck size={18} aria-hidden="true" /> You're all caught up. Nothing is
                waiting for you.
              </p>
            )}
            {never.length > 0 && (
              <section className="agent-section" aria-labelledby="agent-never-requests">
                <div>
                  <h2 id="agent-never-requests">Not allowed by your permissions</h2>
                  <p className="agent-muted">
                    Your agent asked for {never.length === 1 ? "this" : "these"}, but it can't
                    happen unless you change its <Link href="/agent/permissions">permissions</Link>.
                  </p>
                </div>
                <ul className="agent-requests" aria-label="Requests that aren't allowed">
                  {never.map(card)}
                </ul>
              </section>
            )}
            {underWay.length + remembering.length > 0 && (
              <section className="agent-section" aria-labelledby="agent-under-way">
                <h2 id="agent-under-way">Approved and on the way</h2>
                <ul className="agent-requests" aria-label="Approved requests">
                  {underWay.map((row) => (
                    <li key={row.proposal.id} className="agent-card agent-request">
                      <RequestHeading row={row} accounts={own} />
                      <DecisionState row={row} outlook={outlook} />
                      <Link
                        aria-label={`Details: ${Object.values(proposalSentence(row.proposal, own)).filter(Boolean).join(", ")}`}
                        href={`/agent/approvals/${encodeURIComponent(resourceSlug(row.proposal.id) ?? "")}`}
                      >
                        Details
                      </Link>
                    </li>
                  ))}
                  {remembering.map((request) => (
                    <MemoryRequestCard
                      key={request.id}
                      request={request}
                      busy={remember.busy}
                      outlook={outlook}
                      decide={remember.decide}
                      onOpen={() => saveTabState("agent.approvals.returnFocus", request.id)}
                      onStep={stepThroughRequests}
                    />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </QueryRows>
      <EarlierRequests
        accounts={own}
        hidden={new Set(rows.map(rowKey).filter((key) => here.has(key)))}
      />
    </Screen>
  );
}
