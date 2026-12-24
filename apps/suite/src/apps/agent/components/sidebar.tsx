// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { CountBadge } from "@jeswr/suite-ui";
import {
  Activity,
  Brain,
  CheckCheck,
  Contact,
  Inbox,
  MessageSquare,
  Settings,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { waitingForOwner } from "../lib/memory";
import { loadedRecords } from "../lib/readers";
import { useApprovalWork } from "../lib/use-queue";
import { StatusPill, useDaemonStatus } from "./status-pill";

const NAV = [
  ["chat", "Chat", MessageSquare],
  ["approvals", "Approvals", CheckCheck],
  ["memory", "Memory", Brain],
  ["permissions", "Permissions", ShieldCheck],
  ["accounts", "Accounts", Contact],
  ["inbox", "Inbox", Inbox],
  ["activity", "Activity", Activity],
  ["settings", "Settings", Settings],
] as const;
export function AgentSidebar() {
  const pathname = usePathname();
  const status = useDaemonStatus();
  const { queue, memories } = useApprovalWork();
  const waiting = waitingForOwner(
    queue.status === "ready" ? loadedRecords(queue.data) : [],
    memories.status === "ready" ? loadedRecords(memories.data) : [],
  );
  return (
    <div className="agent-app agent-sidebar">
      <StatusPill status={status} />
      <nav aria-label="Agent">
        <ul>
          {NAV.map(([slug, label, Icon]) => (
            <li key={slug}>
              <Link
                href={`/agent/${slug}`}
                aria-current={pathname.startsWith(`/agent/${slug}`) ? "page" : undefined}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
                {slug === "approvals" && queue.status === "ready" && (
                  <CountBadge
                    count={waiting.requests.length + waiting.memories.length}
                    label="waiting for approval"
                  />
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {status.demo && (
        <p className="agent-demo">This is a demo agent. Its messages and people are made up.</p>
      )}
    </div>
  );
}
