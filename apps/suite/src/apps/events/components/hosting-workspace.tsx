// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  type CoHostView,
  type HostingBookmark,
  type HostView,
  hostedDetails,
  hostingId,
  type Invitation,
} from "@jeswr/solid-events";
import { Button, toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { forgetForm, keepForm, keptForm } from "../lib/kept-form";
import { sessionGuard } from "../lib/reply-session";
import { type HostingAccount, hostingAccount, type OpenOffer } from "../state/hosting";
import { EventForm } from "./event-form";

export function invitationOf({ url, log }: HostView): Invitation {
  return { ...log.event, url, etag: log.eventEtag };
}
/** The list reads only this account's storage. A briefing has to be opened by
 * hand. Its two permissions and in-memory view last at most until leaving Events. */
export function useHostingWorkspace(session: PodSession, ready: boolean) {
  const account = useMemo(() => hostingAccount(session), [session]);
  const active = useMemo(() => sessionGuard(session), [session]);
  const { disabled: offline } = useNeedsConnection();
  const [rows, setRows] = useState<HostView[]>([]);
  const [loading, setLoading] = useState(!!account);
  const [failed, setFailed] = useState<string[]>([]);
  const [saved, setSaved] = useState<HostingBookmark[]>([]);
  const [missing, setMissing] = useState(false);
  const [views, setViews] = useState(new Map<string, CoHostView>());
  const [denied, setDenied] = useState(new Set<string>());
  const opened = useRef(new Map<string, OpenOffer>());
  const run = useRef(0);
  const mounted = useRef(false);
  const release = useCallback((url: string, error = false) => {
    opened.current.get(url)?.release();
    opened.current.delete(url);
    setViews((before) => {
      const next = new Map(before);
      next.delete(url);
      return next;
    });
    setDenied((before) => {
      const next = new Set(before);
      if (error) next.add(url);
      else next.delete(url);
      return next;
    });
  }, []);
  const show = useCallback(
    (view: CoHostView) => {
      if (!mounted.current || !active()) return;
      const url = view.contact.brief;
      setViews((before) => new Map(before).set(url, view));
      setDenied((before) => {
        const next = new Set(before);
        next.delete(url);
        return next;
      });
    },
    [active],
  );
  const check = useCallback(
    async (url: string, connection?: OpenOffer) => {
      if (connection) {
        if (!mounted.current || !active()) {
          connection.release();
          return;
        }
        opened.current.get(url)?.release();
        opened.current.set(url, connection);
      }
      const current = opened.current.get(url);
      if (!current) return;
      const previous = views.get(url);
      try {
        const result = await current.read();
        if (opened.current.get(url) === current && active() && mounted.current) {
          // Do not let an earlier focus check replace a confirmed send.
          setViews((before) =>
            connection || before.get(url) === previous ? new Map(before).set(url, result) : before,
          );
          setDenied((before) => {
            const next = new Set(before);
            next.delete(url);
            return next;
          });
        }
        return result;
      } catch {
        if (opened.current.get(url) === current) release(url, true);
      }
    },
    [active, release, views],
  );
  const refresh = useCallback(async () => {
    if (!account || !active()) return;
    const key = ++run.current;
    const [events, links] = await Promise.allSettled([account.repo.list(), account.links.scan()]);
    if (!active() || key !== run.current || !mounted.current) return;
    if (events.status === "fulfilled") {
      setRows(events.value.events);
      setFailed(events.value.unavailable);
    } else setFailed([""]);
    if (links.status === "fulfilled") {
      setSaved(links.value.saved);
      setMissing(links.value.unavailable);
    } else setMissing(true);
    setLoading(false);
  }, [account, active]);
  const update = useCallback(
    (url: string, card?: HostView) => {
      if (!active() || !mounted.current) return;
      run.current++;
      setRows((before) => [...before.filter((v) => v.url !== url), ...(card ? [card] : [])]);
      setFailed((before) => before.filter((v) => v !== url));
      setLoading(false);
    },
    [active],
  );
  useEffect(() => {
    mounted.current = true;
    const connections = opened.current;
    return () => {
      mounted.current = false;
      run.current++;
      for (const connection of connections.values()) connection.release();
      connections.clear();
    };
  }, []);
  useEffect(() => {
    if (!ready || !account) return;
    if (offline && session.mode !== "demo") {
      for (const url of [...opened.current.keys()]) release(url, true);
      setLoading(false);
      return;
    }
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [ready, account, session.mode, refresh, release, offline]);
  useEffect(() => {
    const recheck = () => {
      if (document.visibilityState === "hidden") return;
      for (const url of opened.current.keys()) void check(url);
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    const timer = setInterval(recheck, 45000);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      clearInterval(timer);
    };
  }, [check]);
  return {
    account,
    rows,
    loading,
    failed,
    missing,
    saved,
    refresh,
    update,
    views,
    check,
    show,
    release,
    denied,
    connection: (url: string) => opened.current.get(url),
    offline: offline && session.mode !== "demo",
  };
}
export type HostingWorkspace = ReturnType<typeof useHostingWorkspace>;
export function HostingListError({ work }: { work: HostingWorkspace }) {
  if (!work.failed.length && !work.missing) return null;
  return (
    <div className="ev-notice ev-host-line" role="status">
      <span>
        {work.failed.length
          ? "Some events you host together couldn’t be checked."
          : "Some saved co-host links couldn’t be checked."}
      </span>
      <Button size="sm" variant="outline" onClick={() => void work.refresh()}>
        Check again
      </Button>
    </div>
  );
}

export function HostedDraft({
  session,
  account,
  source,
  close,
  created,
}: {
  session: PodSession;
  account: HostingAccount;
  source: Invitation | true;
  close(): void;
  created(view: HostView): void;
}) {
  const key = `${session.webId}\0hosting-new`;
  const [start, setStart] = useState(() => {
    const kept = source === true ? keptForm(key) : undefined;
    return {
      id: kept?.id ?? hostingId(),
      template:
        kept?.template ?? (source === true ? undefined : hostedDetails(source, session.webId)),
      kept,
    };
  });
  const writing = useRef(false);
  const current = useMemo(() => sessionGuard(session), [session]);
  return (
    <EventForm
      key={start.id}
      session={session}
      template={start.template}
      together
      copy={source !== true}
      kept={
        start.kept
          ? {
              schedule: start.kept.schedule,
              onRestart: () => {
                forgetForm(key, start.id);
                setStart({ id: hostingId(), template: undefined, kept: undefined });
              },
            }
          : undefined
      }
      onClose={() => {
        if (!writing.current) forgetForm(key, start.id);
        close();
      }}
      onEdit={(form) => keepForm(key, { ...form, id: start.id })}
      onSave={async (data, _, open) => {
        writing.current = true;
        try {
          const card = await account.repo.create(data, start.id);
          if (!current()) return;
          forgetForm(key, start.id);
          if (open()) created(card);
          else toast("Your private draft is in Drafts.");
          return invitationOf(card);
        } finally {
          writing.current = false;
        }
      }}
    />
  );
}
