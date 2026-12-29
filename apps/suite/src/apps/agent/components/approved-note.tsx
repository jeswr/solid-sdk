// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account } from "@jeswr/agent-model";
import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { overlayAccountControls } from "../lib/accounts";
import { approvedNote, type Outlook } from "../lib/approval-details";
import {
  type Query,
  useAgentClock,
  useAgentQuery,
  useAgentWorkspace,
  useSteady,
} from "../lib/hooks";
import { loadVerifiedMandate } from "../lib/mandates";
import { loadedRecords } from "../lib/readers";
import { AgentControl } from "./agent-control";
import type { useDaemonStatus } from "./status-pill";

/** Whether the agent could act on an approval now, read once for every card on the screen. */
export function useOutlook(
  status: ReturnType<typeof useDaemonStatus>,
  accounts: Query<Parameters<typeof loadedRecords<Account>>[0]>,
): Outlook {
  const { client, session } = useAgentWorkspace();
  const now = useAgentClock();
  const mandate = useSteady(
    useAgentQuery(client.paths.mandates, (c) => loadVerifiedMandate(c, session)),
    client.paths.mandates,
  );
  const { state, ownerHalted = false } = status;
  const controls =
    status.query.status === "ready" && status.query.data.controls.complete
      ? status.query.data.controls
      : undefined;
  const records = accounts.status === "ready" ? accounts.data : undefined;
  const permitted =
    mandate.status === "ready"
      ? mandate.data !== undefined && Date.parse(mandate.data.validUntil) > now
      : undefined;
  return useMemo(
    () => ({
      agent: state,
      ownerHalted,
      permitted,
      // A disconnect is a signed change beside the account, not part of its record.
      accounts:
        records &&
        controls &&
        loadedRecords(records).map((account) =>
          overlayAccountControls(account, loadedRecords(controls), session.webId, now),
        ),
    }),
    [state, ownerHalted, permitted, records, controls, session.webId, now],
  );
}

const FIXES = {
  permissions: { href: "/agent/permissions", label: "Choose its permissions" },
  accounts: { href: "/agent/accounts", label: "Open Accounts" },
};
/** What happens after an approval, and how to put right whatever stands in the way. */
export function ApprovedNote({
  subject,
  outlook,
  overdue = false,
  control = false,
}: {
  subject: Parameters<typeof approvedNote>[0];
  outlook: Outlook;
  overdue?: boolean | undefined;
  /** Offer to resume the agent here, where nothing else on the screen does. */
  control?: boolean;
}) {
  const { text, fix } = approvedNote(subject, outlook, overdue);
  const link = fix && fix !== "resume" ? FIXES[fix] : undefined;
  return (
    <>
      <span>
        {text}
        {link && (
          <>
            {" "}
            <Link href={link.href}>{link.label}</Link>
          </>
        )}
      </span>
      {control && fix === "resume" && (
        <AgentControl stopped={outlook.ownerHalted} localStop={!outlook.ownerHalted} link />
      )}
    </>
  );
}

/**
 * Keep the reader's place on a card. Its buttons go once a decision is made, and the focus would
 * go back to the top of the page with them. Call `act` for a decision made on this card.
 */
export function useKeptPlace<T extends HTMLElement>(undecided: boolean) {
  const place = useRef<T>(null);
  const acting = useRef(false);
  useEffect(() => {
    if (undecided || !acting.current) return;
    acting.current = false;
    place.current?.focus();
  }, [undecided]);
  const act = () => {
    acting.current = true;
  };
  return { place, act };
}
