// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account, ChannelCapability } from "@jeswr/agent-model";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Switch,
  toast,
} from "@jeswr/suite-ui";
import { Mail, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { accountView } from "../lib/account-view";
import {
  type AccountPatch,
  AccountSettingsQueue,
  accountBinding,
  accountDescriptor,
  accountDescriptorConflict,
  accountLoginCommand,
  persistAccountPatch,
  providerName,
  readAccountSettings,
} from "../lib/accounts";
import { isLoaded } from "../lib/client";
import { collection, metadataOf } from "../lib/collections";
import { type Query, useAgentQuery, useAgentWorkspace } from "../lib/hooks";
import { mandateBoundaries } from "../lib/mandate-rules";
import { loadVerifiedMandate, mandateNamesBinding } from "../lib/mandates";
import { resourceSlug } from "../lib/paths";
import { loadedRecords, readDescriptors } from "../lib/readers";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { Command } from "./command";
import { DetailScreen, QueryRows, Screen, useNarrow } from "./states";
import { useAgentClock } from "./use-agent-clock";

const SWITCHES = [
  {
    name: "read",
    title: "Read messages",
    help: "It sees new messages as they arrive.",
  },
  {
    name: "triage",
    title: "Sort messages",
    help: "It works out what each one is about and which need you.",
  },
  {
    name: "draft",
    title: "Draft replies",
    help: "It writes replies for you to look over.",
  },
  {
    name: "send",
    title: "Send messages",
    help: "It sends what you approve, and anything your permissions let it send by itself.",
  },
] as const;
const LOGOS: Record<string, string> = {
  google: "google",
  google_workspace: "google",
  gmail: "google",
  microsoft: "microsoft",
  "graph-mail": "microsoft",
  "graph-teams": "microsoft",
  slack: "slack",
  matrix: "matrix",
  matrix_bridge: "matrix",
  matrix_bot: "matrix",
  github: "github",
  discord: "discord",
  atproto: "bluesky",
  bluesky: "bluesky",
  mastodon: "mastodon",
  apple: "apple",
  telegram: "telegram",
  x: "x",
  email_proxy: "email",
};

/** Never receives or renders daemon handles or resolved credentials. */
export function AccountCapabilities({
  descriptor,
}: {
  descriptor?: ChannelCapability | undefined;
}) {
  if (!descriptor)
    return (
      <p className="agent-muted">Your agent fills this in the first time it uses this account.</p>
    );
  const { perDay, perRecipient } = descriptor.rateLimit;
  const facts = [
    [
      "Messages it can look back through",
      descriptor.historyWindow === "P30D"
        ? "The last 30 days"
        : descriptor.historyWindow === "P0D"
          ? "None, only new ones"
          : "Some",
    ],
    ["Private from the service itself", descriptor.endToEndEncrypted ? "Yes" : "No"],
    ["Says when a message has arrived", descriptor.deliveryReceipts ? "Yes" : "No"],
    ["Can carry event and other details", descriptor.structuredPayload ? "Yes" : "No"],
    ["Most it can send", `${perDay} messages a day, ${perRecipient} to the same person`],
    [
      "Longest message",
      new Intl.NumberFormat("en-GB", {
        style: "unit",
        unit: descriptor.maxMessageBytes >= 1_000_000 ? "megabyte" : "kilobyte",
        maximumFractionDigits: 0,
      }).format(
        descriptor.maxMessageBytes / (descriptor.maxMessageBytes >= 1_000_000 ? 1_000_000 : 1000),
      ),
    ],
    [
      "Cost of each message",
      descriptor.costPerMessage === 0
        ? "Free"
        : `${descriptor.costPerMessage} (the service doesn't say in which currency)`,
    ],
  ] as const;
  return (
    <dl className="agent-facts">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const accountName = (account: Account) =>
  account.label ?? `${providerName(account.provider)} account`;

function AccountLogo({ account }: { account: Account }) {
  const Icon = account.channel === "email" ? Mail : MessagesSquare;
  return (
    <span className="agent-provider" aria-hidden="true">
      {Object.hasOwn(LOGOS, account.provider) ? (
        // biome-ignore lint/performance/noImgElement: a small static logo from this app's own files
        <img
          src={`/agent/providers/${LOGOS[account.provider]}.svg`}
          alt=""
          width={20}
          height={20}
        />
      ) : (
        <Icon size={20} />
      )}
    </span>
  );
}

/** Connecting happens where the agent runs, so this app never handles a password or token. */
function ConnectSheet({
  account,
  open,
  onOpenChange,
  returnTo,
}: {
  account: Account;
  open: boolean;
  onOpenChange(open: boolean): void;
  returnTo: RefObject<HTMLButtonElement | null>;
}) {
  const narrow = useNarrow();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={narrow ? "bottom" : "right"}
        className="agent-app agent-detail-sheet"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnTo.current?.focus();
        }}
      >
        <SheetTitle>Connect {accountName(account)}</SheetTitle>
        <SheetDescription>
          Accounts are connected on the computer where your agent runs, so this app never sees your
          passwords or tokens.
        </SheetDescription>
        <ol className="agent-steps">
          <li>
            <p>On that computer, run this command:</p>
            <Command command={accountLoginCommand(account)} />
          </li>
          <li>
            <p>Sign in to {providerName(account.provider)} when it asks you to.</p>
          </li>
          <li>
            <p>Come back here. The account shows as connected once your agent has checked it.</p>
          </li>
        </ol>
      </SheetContent>
    </Sheet>
  );
}

/** An account the agent could use: one line, and one thing to do. */
function AvailableAccount({ account }: { account: Account }) {
  const [connect, setConnect] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const label = accountName(account);
  return (
    <li data-agent-account>
      <AccountLogo account={account} />
      <div>
        <Link href={`/agent/accounts/${encodeURIComponent(resourceSlug(account.id) ?? "")}`}>
          {label}
        </Link>
        <span className="agent-muted">
          {[
            label.includes(providerName(account.provider)) ? "" : providerName(account.provider),
            accountView(account, undefined).state,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <Button
        ref={button}
        variant="outline"
        size="sm"
        aria-label={`Connect ${label}`}
        onClick={() => setConnect(true)}
      >
        Connect
      </Button>
      <ConnectSheet account={account} open={connect} onOpenChange={setConnect} returnTo={button} />
    </li>
  );
}

function AccountCard({
  account,
  descriptor,
  descriptorConflict = false,
  detail,
  now,
  sendAllowed,
  sendExplained,
}: {
  account: Account;
  descriptor?: ChannelCapability | undefined;
  descriptorConflict?: boolean;
  detail: boolean;
  now: number;
  /** Checked against the permissions at this moment. Nothing else enables the switch. */
  sendAllowed: boolean;
  /** The last answer for these permissions, so its explanation doesn't flicker on each check. */
  sendExplained: boolean;
}) {
  const { client, session } = useAgentWorkspace();
  const device = useApprovalDevice();
  const [, render] = useState(0);
  const [connect, setConnect] = useState(false);
  const [disconnect, setDisconnect] = useState(false);
  const [save, setSave] = useState("");
  const connectButton = useRef<HTMLButtonElement>(null);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const disconnectConfirmed = useRef(false);
  const labels = useId();
  const binding = accountBinding(account);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshed fields reconcile below without replacing pending edits
  const queue = useMemo(
    () =>
      new AccountSettingsQueue(
        { bindingState: account.bindingState, restrictions: account.restrictions },
        (patch) => persistAccountPatch(client, session, account.id, patch),
        () => render((n) => n + 1),
      ),
    [account.id, binding, client, session],
  );
  useEffect(() => {
    queue.reconcile(account);
    render((n) => n + 1);
  }, [account, queue]);
  useEffect(() => {
    if (save !== "Saved") return;
    const timer = setTimeout(() => setSave(""), 1500);
    return () => clearTimeout(timer);
  }, [save]);
  const bindingState = queue.value.bindingState;
  // The button to connect it again only appears, or moves, once the account is switched off.
  useEffect(() => {
    if (bindingState !== "disabled" || !disconnectConfirmed.current) return;
    disconnectConfirmed.current = false;
    connectButton.current?.focus();
  }, [bindingState]);
  const change = (patch: AccountPatch) =>
    void device.requireKey(() => {
      setSave("Saving…");
      void queue.change(patch).then(
        () => setSave("Saved"),
        () => {
          const message = "Couldn't save this change. Your previous settings have been restored.";
          setSave(message);
          toast.error(message);
        },
      );
    });
  const current = queue.value;
  const label = accountName(account);
  const view = accountView({ bindingState: current.bindingState }, descriptor, now);
  const conflicts = account.inventory?.identityConflicts.length ?? 0;
  const connected = view.group === "connected";
  const connectAgain = (
    <Button
      ref={connectButton}
      variant={view.tone === "good" ? "outline" : "default"}
      onClick={() => setConnect(true)}
    >
      {connected || current.bindingState === "disabled" ? "Connect again" : "Connect"}
    </Button>
  );
  return (
    <article className="agent-card" data-agent-account>
      <div className="agent-account-head">
        <AccountLogo account={account} />
        <div>
          {!detail && <h3>{label}</h3>}
          <p className="agent-account-state" data-tone={view.tone}>
            {view.state}
          </p>
          {(detail || !label.includes(providerName(account.provider))) && (
            <p className="agent-muted">
              {[providerName(account.provider), detail && account.organisation]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>
        {view.tone !== "bad" && (!connected || detail) && connectAgain}
      </div>
      {view.next && (
        <div className="agent-notice" data-tone={view.tone}>
          <p>{view.next}</p>
          {view.tone === "bad" && connectAgain}
        </div>
      )}
      {conflicts > 0 && (
        <div className="agent-notice" data-tone="warn">
          <p>
            <strong>Two different addresses are saved for this account.</strong> Your agent won't
            guess which one is yours.
          </p>
          <details>
            <summary>How to fix this</summary>
            <p>
              On your agent's computer, open its list of accounts, keep the address you recognise,
              then import the list again. Only you can make this choice.
            </p>
          </details>
        </div>
      )}
      {(detail || view.tone !== "bad") && (
        <fieldset className="agent-switches">
          <legend>What your agent may do here</legend>
          {SWITCHES.map(({ name, title, help }) => {
            const blocked = name === "send" && !sendAllowed;
            return (
              <div key={name}>
                <div>
                  <label htmlFor={`${labels}-${name}`}>{title}</label>
                  <p className="agent-muted" id={`${labels}-${name}-help`}>
                    {name === "send" && !sendExplained ? (
                      <>
                        Your permissions don't let your agent send from here yet.{" "}
                        <Link href="/agent/permissions">Change permissions</Link>
                      </>
                    ) : (
                      help
                    )}
                  </p>
                </div>
                <Switch
                  id={`${labels}-${name}`}
                  aria-label={`${title} for ${label}`}
                  aria-describedby={`${labels}-${name}-help`}
                  checked={current.restrictions[name]}
                  disabled={blocked}
                  onCheckedChange={(value) => change({ restrictions: { [name]: value } })}
                />
              </div>
            );
          })}
        </fieldset>
      )}
      <div role="status" aria-live="polite" className="agent-muted agent-save-state">
        {queue.busy ? "Saving…" : save}
      </div>
      {detail ? (
        <>
          <section className="agent-section">
            <h2>About this account</h2>
            {descriptorConflict ? (
              <p className="agent-notice">
                Your agent has saved details that don't agree for this account, so none are shown.
              </p>
            ) : (
              <AccountCapabilities descriptor={descriptor} />
            )}
          </section>
          <details>
            <summary>Technical details</summary>
            <dl className="agent-facts">
              <div>
                <dt>Service</dt>
                <dd>{binding}</dd>
              </div>
              {account.channelHandleHash && (
                <div>
                  <dt>Address fingerprint</dt>
                  <dd>
                    <code>{account.channelHandleHash}</code>
                  </dd>
                </div>
              )}
              <div>
                <dt>Access granted by the service</dt>
                <dd>
                  {descriptor?.grantedScopes === undefined ? (
                    "Your agent hasn't said"
                  ) : descriptor.grantedScopes.length === 0 ? (
                    "None"
                  ) : (
                    <ul className="agent-scopes">
                      {[...new Set(descriptor.grantedScopes)].map((scope) => (
                        <li key={scope}>
                          <code>{scope}</code>
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            </dl>
          </details>
          {current.bindingState !== "disabled" && (
            <div className="agent-card-foot">
              <Button
                ref={disconnectButton}
                variant="outline"
                onClick={() => {
                  disconnectConfirmed.current = false;
                  setDisconnect(true);
                }}
              >
                Disconnect
              </Button>
              <p className="agent-muted">Your agent stops using this account.</p>
            </div>
          )}
        </>
      ) : (
        <Link
          className="agent-more"
          aria-label={`Details for ${label}`}
          href={`/agent/accounts/${encodeURIComponent(resourceSlug(account.id) ?? "")}`}
        >
          Details
        </Link>
      )}
      <ConnectSheet
        account={account}
        open={connect}
        onOpenChange={setConnect}
        returnTo={connectButton}
      />
      <AlertDialog open={disconnect} onOpenChange={setDisconnect}>
        <AlertDialogContent
          className="agent-app"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (disconnectConfirmed.current ? connectButton : disconnectButton).current?.focus();
          }}
        >
          <AlertDialogTitle>Disconnect {label}?</AlertDialogTitle>
          <AlertDialogDescription>
            Your agent stops using this account. You can see it happen in Activity, and connect the
            account again whenever you like.
          </AlertDialogDescription>
          <div className="agent-row">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              onClick={() => {
                disconnectConfirmed.current = true;
                setDisconnect(false);
                change({ bindingState: "disabled" });
              }}
            >
              Disconnect
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}

export function AccountsScreen({ id }: { id?: string }) {
  const { client, session } = useAgentWorkspace();
  const query = useAgentQuery(client.workspace, (c) => readAccountSettings(c, session));
  const descriptors = useAgentQuery(client.paths.descriptors, readDescriptors);
  const mandate = useAgentQuery(client.workspace, (c) => loadVerifiedMandate(c, session));
  const policy = mandate.status === "ready" ? mandate.data : undefined;
  const boundaries = useMemo(() => mandateBoundaries(policy), [policy]);
  const now = useAgentClock(boundaries);
  const accountRows = query.status === "ready" ? query.data : undefined;
  const [evaluated, setEvaluated] = useState<{
    policy: typeof policy;
    accounts: typeof accountRows;
    now: number;
    allowed: Record<string, boolean>;
  }>();
  useEffect(() => {
    if (!accountRows) return;
    let active = true;
    void Promise.all(
      loadedRecords(accountRows).map(
        async (account) =>
          [account.id, await mandateNamesBinding(policy, account, new Date(now))] as const,
      ),
    ).then((entries) => {
      if (active)
        setEvaluated({ policy, accounts: accountRows, now, allowed: Object.fromEntries(entries) });
    });
    return () => {
      active = false;
    };
  }, [policy, accountRows, now]);
  // Keep cards mounted during notification reconciliation so pending field edits stay visible.
  const previous = useRef<
    { client: typeof client; query: Extract<typeof query, { status: "ready" }> } | undefined
  >(undefined);
  if (query.status === "ready") previous.current = { client, query };
  const visible: Query<typeof query extends Query<infer T> ? T : never> =
    query.status === "loading" && previous.current?.client === client
      ? previous.current.query
      : query;
  const selected =
    visible.status === "ready" && id
      ? {
          ...visible,
          data: collection(
            visible.data.filter((row) => !isLoaded(row) || resourceSlug(row.record.id) === id),
            metadataOf(visible.data),
          ),
        }
      : visible;
  const recorded = descriptors.status === "ready" ? loadedRecords(descriptors.data) : [];
  const card = (row: Account) => {
    const samePermissions = evaluated?.policy === policy && mandate.status !== "loading";
    return (
      <AccountCard
        key={`${session.webId}:${row.id}`}
        account={row}
        descriptor={accountDescriptor(row, recorded)}
        descriptorConflict={accountDescriptorConflict(row, recorded)}
        detail={!!id}
        now={now}
        sendAllowed={
          evaluated?.policy === policy &&
          evaluated?.accounts === accountRows &&
          evaluated?.now === now &&
          evaluated.allowed[row.id] === true
        }
        sendExplained={!samePermissions || evaluated?.allowed[row.id] !== false}
      />
    );
  };
  if (id) {
    const named =
      selected.status === "ready" ? loadedRecords(selected.data).map(accountName)[0] : undefined;
    return (
      <DetailScreen
        title={named ?? "Account"}
        back={{ href: "/agent/accounts", label: "Accounts" }}
      >
        <QueryRows query={selected} empty="This account isn't here any more">
          {(rows) => rows.map(card)}
        </QueryRows>
      </DetailScreen>
    );
  }
  return (
    <Screen title="Accounts" lead="Where your agent can read and write for you.">
      <QueryRows
        query={selected}
        empty={{
          title: "No accounts yet",
          body: "Once your agent is set up, the email and chat accounts it can use appear here.",
        }}
      >
        {(rows) => {
          // The ones that work come first; a broken one says what to do about it.
          const connected = rows
            .filter((row) => accountView(row, undefined).group === "connected")
            .sort(
              (a, b) => Number(a.bindingState === "error") - Number(b.bindingState === "error"),
            );
          const available = rows.filter((row) => !connected.includes(row));
          return (
            <>
              <section className="agent-section" aria-labelledby="agent-connected-accounts">
                <h2 id="agent-connected-accounts">Connected</h2>
                {connected.length ? (
                  <div className="agent-grid">{connected.map(card)}</div>
                ) : (
                  <p className="agent-muted">
                    Nothing yet. Connect one of the accounts below so your agent has something to
                    work with.
                  </p>
                )}
              </section>
              {available.length > 0 && (
                <section className="agent-section" aria-labelledby="agent-available-accounts">
                  <div>
                    <h2 id="agent-available-accounts">Accounts you could connect</h2>
                    <p className="agent-muted">
                      Your agent doesn't use these until you connect them.
                    </p>
                  </div>
                  <ul className="agent-available">
                    {available.map((row) => (
                      <AvailableAccount key={`${session.webId}:${row.id}`} account={row} />
                    ))}
                  </ul>
                </section>
              )}
            </>
          );
        }}
      </QueryRows>
    </Screen>
  );
}
