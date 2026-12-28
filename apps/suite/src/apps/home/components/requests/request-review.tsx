// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Opus 5.5
"use client";

/**
 * Review one access request (03-home-permissions §2.5): the ConsentSheet content as a Dialog, so
 * the notifications tray can mount the same component. Built from the suite-ui sharing pieces
 * because the packaged ConsentSheet can't show the decision's own error message or leave out
 * counts the Home model doesn't know.
 */

import type { DecisionPreview, RequestDecision } from "@jeswr/pod-access/requests-solid";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DurationChips,
  ErrorState,
  ProvenanceBadge,
  type SharingDuration,
  toast,
} from "@jeswr/suite-ui";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EXPIRY_UNAVAILABLE } from "../../lib/permissions/caps";
import { permissionDate, relativePath as plainPath } from "../../lib/permissions/view";
import {
  type DurationSelection,
  endlessText,
  expiresAtFor,
  initialDuration,
} from "../../lib/requests/duration";
import {
  ADD_ONLY_TEXT,
  type AskedRole,
  accessText,
  approvedMessage,
  askedHeadline,
  askedRole,
  deniedMessage,
  EXPIRY_NOT_ENFORCED,
  finishedMessage,
  headline,
  initialSelection,
  isMixed,
  isShareable,
  MIXED_REQUEST,
  messageText,
  type ReadableRequest,
  type RequestCard,
  type ReviewError,
  recordedMessage,
  requestCards,
  requesterId,
  requesterName,
  reviewError,
  selectedDataTypes,
  sharedMessage,
} from "../../lib/requests/model";
import {
  type Asked,
  useAsked,
  useCardSummaries,
  useRequestCaps,
  useRequests,
} from "../../state/requests";
import { useHomeSession } from "../home-app";
import { PreviewPanel } from "./decision-preview";

export { EXPIRY_UNAVAILABLE } from "../../lib/permissions/caps";
/** Shown once an approval failed: it may already be pinned, so its choices can't change. */
export const FROZEN_NOTE =
  "Approving may have already started, so these choices stay as you sent them.";
export const FROZEN_DURATION = "Kept as you sent it";
/** The request's own status claims an approval; the requester could have written that. */
export const FINISHING_TEXT = "This request says an approval was started. Finish it, or deny it.";
/** FINISHING_TEXT once denying was refused for good: finishing is all that is left. */
export const FINISHING_ONLY_TEXT = "This request says an approval was started. Finish it.";
const RECORDED =
  "Approving this request already started with choices recorded then. Finish approving applies those recorded choices, which may differ from what you picked here";
/**
 * The editable cards may differ from the owner's pinned choices. Finish passes the listed
 * choices back to the SDK, and the toast uses the choices the SDK reports it applied.
 */
export const RECORDED_TEXT = `${RECORDED}, or deny it.`;
/** RECORDED_TEXT once denying was refused for good. */
export const RECORDED_ONLY_TEXT = `${RECORDED}.`;

export const SHARE_PREVIEW_TITLE = "What you'll share";
export const FINISH_PREVIEW_TITLE = "What finishing will share";
/** A preview went stale while it was being read: reading it again can succeed. */
const NOT_CHECKED = "What this would share couldn't be checked. Check again.";

export type ReviewOutcome = "approved" | "denied" | "already-decided" | "dismissed";

export interface RequestReviewProps {
  entry: ReadableRequest;
  /** Called once the sheet closes: after a decision, a lost race, or a dismissal. */
  onDone: (outcome: ReviewOutcome) => void;
}

function CardItem({
  card,
  choose,
  checked,
  disabled,
  onChange,
  count,
  sources,
}: {
  card: RequestCard;
  /** False when the card only says what was asked for: nothing can be shared. */
  choose: boolean;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  count?: number | undefined;
  sources: readonly string[];
}) {
  const id = useId();
  const shareable = isShareable(card);
  return (
    <li className="hm-request-card" data-shareable={shareable || undefined}>
      {choose ? (
        <div className="hm-request-check">
          <Checkbox
            id={id}
            checked={shareable && checked}
            disabled={disabled || !shareable}
            aria-describedby={`${id}-about`}
            onCheckedChange={(value) => onChange(value === true)}
          />
          <label htmlFor={id}>{card.label}</label>
        </div>
      ) : (
        <p className="hm-request-item-name">{card.label}</p>
      )}
      <div className="hm-request-card-about" id={`${id}-about`}>
        {card.classIri && <p className="hm-request-iri">{card.classIri}</p>}
        <p>{card.description}</p>
        <p>
          {shareable ? accessText(card.modes) : ADD_ONLY_TEXT}
          {count !== undefined && ` · ${count} ${count === 1 ? "item" : "items"}`}
        </p>
      </div>
      {sources.length > 0 && (
        <div className="hm-request-sources">
          {sources.map((source) => (
            <ProvenanceBadge key={source} source={source} />
          ))}
        </div>
      )}
    </li>
  );
}

const FOLDER_WARNING =
  "This is a folder. Everything in it now, and anything you add later, will be shared.";
const HISTORY_NOTE =
  "Its comments and earlier versions are shared too, with anything since removed from it.";
/** Things whose comments and versions are kept beside them and shared with them. */
const WITH_HISTORY: ReadonlySet<string> = new Set(["spreadsheet", "document"]);
/** Editing was refused, and something less can still be approved. */
export const VIEWER_INSTEAD = "They can't be given editing here, but you can choose Viewer.";
export const FEWER_INSTEAD = "Untick what they would edit to share the rest.";
const ROLES: readonly { role: AskedRole; label: string; about: string }[] = [
  { role: "viewer", label: "Viewer", about: "Can open it, but not change it" },
  { role: "editor", label: "Editor", about: "Can open and change it" },
];

/** The one file or folder asked for, as the owner knows it, and what to allow. */
function AskedItemPanel({
  asked,
  label,
  most,
  role,
  choose,
  disabled,
  onRole,
}: {
  asked: Asked;
  label: string;
  /** The most the request asks for: never more is offered. */
  most: AskedRole;
  role: AskedRole;
  /** False once nothing can be shared: there is no role to pick. */
  choose: boolean;
  disabled: boolean;
  onRole: (role: AskedRole) => void;
}) {
  const group = useId();
  const session = useHomeSession();
  const item = asked.status === "ready" ? asked.item : undefined;
  const address = plainPath(asked.url, session.storageUrl);
  const folder = asked.url.endsWith("/");
  const thing = item?.thing ?? (folder ? "folder" : "file");
  return (
    <div className="hm-request-asked">
      <div className="hm-request-item">
        <p className="hm-request-item-name">
          {item && !item.missing ? (
            <a href={item.href} target="_blank" rel="noreferrer">
              {item.name}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            label
          )}
        </p>
        <p className="hm-request-muted">
          {thing[0]?.toUpperCase()}
          {thing.slice(1)} at <span className="hm-request-target">{address}</span>
        </p>
      </div>
      {folder && thing !== "spreadsheet" && <p className="hm-request-warning">{FOLDER_WARNING}</p>}
      {WITH_HISTORY.has(thing) && <p className="hm-request-muted">{HISTORY_NOTE}</p>}
      {choose && most === "editor" && (
        <fieldset className="hm-request-roles" disabled={disabled}>
          <legend>Share as</legend>
          {ROLES.map((option) => (
            <label key={option.role} className="hm-request-role">
              <input
                type="radio"
                name={group}
                aria-describedby={`${group}-${option.role}`}
                checked={role === option.role}
                onChange={() => onRole(option.role)}
              />
              <span>
                <span>{option.label}</span>
                <span className="hm-request-muted" id={`${group}-${option.role}`} aria-hidden>
                  {option.about}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

/*
 * No "Change account" here: decisions run on Home's own pod session (useHomeSession), not on the
 * active shell account, so switching accounts would not change who answers. Offer it again once
 * useHomeSession follows the active suite account, and then remount the review (key it by the
 * account) whenever the account changes.
 */

/**
 * share: the editable choices; retry: the frozen payload again; finish: the pinned approval, sent
 * as the frozen payload when that is what this sheet pinned, otherwise with the listed choices.
 */
type Attempt = "share" | "retry" | "finish" | "deny";

interface FrozenApproval {
  /** The exact approval that failed; Try again resends it unchanged. */
  decision: { approve: true; dataTypes: string[]; expiresAt?: Date; role?: "viewer" };
  /** The card ids it was built from, for the success message. */
  selected: string[];
  /** Whether resending it can succeed: its own last failure's, never a later denial's. */
  retry: boolean;
}

/**
 * Whose choices a pinned approval holds. "frozen": possibly this sheet's own failed approval, so
 * finishing resends that exact payload (the SDK refuses it if the pin differs). "recorded": choices
 * from the owner's decision record, so finishing uses the listing and the editable cards are hidden.
 */
type PinnedChoices = "frozen" | "recorded";

type ShownError = Extract<ReviewError, { kind: "error" }> & { attempt: Attempt };

/**
 * The approval the sheet's approve button would send. Its preview is read before the button is
 * enabled and is cached under `key`, so an expiry is computed once and the decision sent is
 * exactly the one previewed.
 */
interface ApprovalPlan {
  key: string;
  build(): FrozenApproval | undefined;
}

/** A preview read for one plan and check; the decision is sent with it as the expected pin. */
interface CheckedApproval {
  key: string;
  check: number;
  approval: FrozenApproval | undefined;
  decision: RequestDecision;
  preview?: DecisionPreview;
  error?: string;
  retry?: boolean;
}

function DenyButton({
  name,
  label,
  prominent = false,
  disabled,
  onDeny,
}: {
  name: string;
  label: string;
  prominent?: boolean;
  disabled: boolean;
  onDeny: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant={prominent ? "default" : "outline"} disabled={disabled}>
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Deny this request?</AlertDialogTitle>
          <AlertDialogDescription>
            {name} won't get access to your data. You can still share with them later. If this
            storage can't keep a list of decisions, the request is deleted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep reviewing</AlertDialogCancel>
          <AlertDialogAction onClick={onDeny}>Deny</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RequestReview({ entry, onDone }: RequestReviewProps) {
  const requests = useRequests();
  const caps = useRequestCaps();
  const name = requesterName(entry);
  const message = messageText(entry.message);
  // The request claims an interrupted approval: resume whatever the owner's records pinned.
  const finishing = entry.status === "approving";
  const cards = useMemo(() => requestCards(entry), [entry]);
  const summaries = useCardSummaries(finishing ? [] : cards);
  const asked = useAsked(entry);
  const most = askedRole(entry);
  const [role, setRole] = useState<AskedRole>(most);
  const item =
    asked?.status === "ready" ? asked.item.name : asked ? (cards[0]?.label ?? "this") : undefined;
  const [selected, setSelected] = useState<string[]>(() => initialSelection(cards));
  const [duration, setDuration] = useState<DurationSelection>(() =>
    caps.grantExpiry
      ? initialDuration(entry, new Date())
      : { value: "until-revoked", customDate: "" },
  );
  const [saving, setSaving] = useState(false);
  const mixed = isMixed(entry);
  const [error, setError] = useState<ShownError | undefined>(() =>
    mixed
      ? {
          kind: "error",
          category: "unknown",
          message: MIXED_REQUEST,
          retry: false,
          deny: true,
          attempt: "share",
        }
      : undefined,
  );
  // After any failed approval the decision may already be pinned: its choices never change again.
  const [frozen, setFrozen] = useState<FrozenApproval>();
  // The SDK reported an approval already pinned: only finishing it can succeed.
  const [pinned, setPinned] = useState<PinnedChoices>();
  // Finishing was refused for good (e.g. the request was denied): it can't be offered again.
  const [finishRefused, setFinishRefused] = useState(false);
  // The SDK refused approving outright (a claimed approval with no record): only Deny is left.
  const [denyOnly, setDenyOnly] = useState(mixed);
  // Denying was refused for good (e.g. approving already started): Deny isn't offered again.
  const [denyRefused, setDenyRefused] = useState(false);
  // Bumped to read the preview again: after a failed approval, or when the owner asks.
  const [check, setCheck] = useState(0);
  const [checked, setChecked] = useState<CheckedApproval>();
  // The preview the owner confirmed before decide found the access had changed.
  const [previous, setPrevious] = useState<{ key: string; preview: DecisionPreview }>();
  const done = useRef(false);
  // One decision at a time, even for clicks that land before the disabled state renders.
  const busy = useRef(false);
  const allId = useId();

  const shareable = cards.filter(isShareable);
  const expiresAt = caps.grantExpiry && !finishing ? expiresAtFor(duration, new Date()) : undefined;
  const finish = (outcome: ReviewOutcome) => {
    if (done.current) return;
    done.current = true;
    onDone(outcome);
  };
  // The choices can't change once an approval failed or is known to be pinned.
  const fixed = frozen !== undefined || pinned !== undefined;
  // A concurrent pin can first appear in the inbox refresh after Share was refused.
  const pin =
    entry.recorded ??
    requests.pending.find(
      (listed) => listed.id === entry.id && listed.requester === entry.requester,
    )?.recorded;
  const finishDecision: RequestDecision = {
    approve: true,
    ...(pin && { dataTypes: pin.dataTypes }),
    ...(pin?.role && { role: pin.role }),
    ...(pin?.expiresAt && { expiresAt: pin.expiresAt }),
  };
  const shareTypes = selectedDataTypes(cards, selected);
  // A choice-less finish resumes the pinned decision exactly as it was recorded; the frozen
  // choices are accepted only if they match the pin, so what the cards show is what is applied.
  let plan: ApprovalPlan | undefined;
  if (denyOnly) plan = undefined;
  else if (!finishing && !fixed) {
    if (shareTypes.length && expiresAt !== null)
      plan = {
        key: JSON.stringify(["share", shareTypes, caps.grantExpiry ? duration : null, role]),
        build: () => {
          const sentExpiry = caps.grantExpiry ? expiresAtFor(duration, new Date()) : undefined;
          return {
            decision: {
              approve: true,
              dataTypes: shareTypes,
              // The request stays the most that can be given: the owner may only choose less.
              ...(role !== most ? { role: "viewer" as const } : {}),
              ...(sentExpiry ? { expiresAt: sentExpiry } : {}),
            },
            selected: [...selected],
            retry: true,
          };
        },
      };
  } else if (finishing || pinned) {
    if (!finishRefused)
      plan =
        pinned === "frozen" && frozen
          ? { key: "finish-frozen", build: () => frozen }
          : { key: JSON.stringify(["finish", pin ?? null]), build: () => undefined };
  } else if (frozen?.retry) plan = { key: "retry", build: () => frozen };
  const planKey = plan?.key;
  const current =
    plan && checked && checked.key === planKey && checked.check === check ? checked : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the plan key and check are the identity.
  useEffect(() => {
    if (!plan) return;
    const controller = new AbortController();
    const approval = plan.build();
    const decision: RequestDecision = approval ? approval.decision : finishDecision;
    const base = { key: plan.key, check, approval, decision };
    requests.preview(entry, decision, controller.signal).then(
      (preview) => {
        if (!controller.signal.aborted) setChecked({ ...base, preview });
      },
      (caught: unknown) => {
        if (controller.signal.aborted) return;
        const failure = reviewError(caught, true, navigator.onLine);
        if (failure.kind === "conflict") {
          toast.info("This request was already decided");
          finish("already-decided");
          return;
        }
        if (failure.kind === "preview-changed") {
          setChecked({ ...base, error: NOT_CHECKED, retry: true });
          return;
        }
        // The same refusals decide() would hit: the actions left change the same way.
        if (failure.finish) setPinned((value) => value ?? "recorded");
        // Refused for editing only: the choices stay, so that the owner can allow less.
        const fewer = asked ? role === "editor" : shareable.length > 1;
        if (failure.less && !fixed && !finishing && fewer) {
          const instead = asked ? VIEWER_INSTEAD : FEWER_INSTEAD;
          setChecked({ ...base, error: `${failure.less} ${instead}` });
          return;
        }
        if (failure.deny) {
          // Deny-only unmounts the preview panel that holds this message, so the reason stays
          // in the sheet's own announced error region instead.
          setDenyOnly(true);
          setError({ ...failure, attempt: "share" });
        }
        setChecked({ ...base, error: failure.message, retry: failure.retry });
      },
    );
    return () => controller.abort();
  }, [planKey, check]);

  const run = async (attempt: Attempt) => {
    if (busy.current) return;
    let approval: FrozenApproval | undefined;
    let decision: RequestDecision = { approve: false };
    let expected: DecisionPreview | undefined;
    if (attempt !== "deny") {
      // Only the decision that was previewed is ever sent, pinned to that preview.
      if (!current?.preview) return;
      approval = current.approval;
      decision = current.decision;
      expected = current.preview;
    }
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const result = await requests.decide(entry, decision, expected);
      // An approval reports the choices it applied, which another tab may have made: word the
      // message from those, not from what this sheet sent.
      const recorded = attempt === "deny" ? undefined : result.choices;
      let message =
        attempt === "deny"
          ? deniedMessage(name, result.notified, result.receiptUrl !== undefined)
          : asked && item
            ? sharedMessage(
                name,
                recorded?.targetRoles[asked.url] ?? approval?.decision.role ?? most,
                item,
                result.notified,
              )
            : recorded
              ? recordedMessage(name, cards, recorded, result.notified)
              : approval
                ? approvedMessage(name, cards, approval.selected, result.notified)
                : finishedMessage(name, result.notified);
      // With no result choices or listed pin, an interrupted approval's end date is unknown.
      const endDate = recorded
        ? recorded.expiresAt !== undefined
        : decision.expiresAt !== undefined || (attempt === "finish" && !approval && !pin);
      if (endDate && !result.expiryEnforced) message = `${message} ${EXPIRY_NOT_ENFORCED}`;
      toast.success(message);
      finish(attempt === "deny" ? "denied" : "approved");
    } catch (caught) {
      const failure = reviewError(caught, attempt !== "deny", navigator.onLine);
      if (failure.kind === "conflict") {
        toast.info("This request was already decided");
        finish("already-decided");
        return;
      }
      if (failure.kind === "preview-changed") {
        // Nothing was written: show what changed and ask again with a fresh preview.
        if (expected && current) setPrevious({ key: current.key, preview: expected });
        setCheck((value) => value + 1);
        busy.current = false;
        setSaving(false);
        return;
      }
      if (attempt !== "deny") setCheck((value) => value + 1);
      if (approval) setFrozen({ ...approval, retry: failure.retry });
      // A pin refused while sending choices holds other choices. A refused denial may have hit
      // this sheet's own frozen approval, if it could have pinned; finishing then resends it.
      if (failure.finish) setPinned(attempt === "deny" && frozen?.retry ? "frozen" : "recorded");
      else if (attempt === "finish" && !failure.retry) setFinishRefused(true);
      if (attempt === "deny" && !failure.retry) setDenyRefused(true);
      if (failure.deny) setDenyOnly(true);
      setError({ ...failure, attempt });
      busy.current = false;
      setSaving(false);
    }
  };

  const chosen = selected.filter((id) => shareable.some((card) => card.id === id));
  const allChecked = shareable.length > 0 && chosen.length === shareable.length;
  // The editable cards don't represent an approval pinned outside this sheet.
  const unknownChoices = finishing || pinned === "recorded";
  const locked = saving || fixed;
  // What was recorded, not what was asked for, is what finishing gives.
  const shownRole = unknownChoices
    ? (current?.preview?.targets.find(({ url }) => url === asked?.url)?.role ?? pin?.role ?? most)
    : role;
  const endless = caps.grantExpiry || denyOnly ? undefined : endlessText(entry, permissionDate);
  const durationProps = !caps.grantExpiry
    ? { disabled: true as const, reason: EXPIRY_UNAVAILABLE }
    : fixed
      ? { disabled: true as const, reason: FROZEN_DURATION }
      : {};
  // Only a failed denial is retried from the error; approvals answer from the footer.
  const retryDenial = error?.attempt === "deny" && error.retry ? () => void run("deny") : undefined;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) finish("dismissed");
      }}
    >
      <DialogContent
        className="hm-request-sheet"
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {item ? askedHeadline(name, most, item) : headline(name, entry.purpose)}
          </DialogTitle>
          <DialogDescription>
            {finishing
              ? denyRefused
                ? FINISHING_ONLY_TEXT
                : FINISHING_TEXT
              : pinned === "recorded"
                ? denyRefused
                  ? RECORDED_ONLY_TEXT
                  : RECORDED_TEXT
                : denyOnly
                  ? "Nothing has been shared."
                  : asked
                    ? "You can stop sharing at any time."
                    : "Choose what to share. You can revoke access at any time."}
          </DialogDescription>
          <p className="hm-request-id">Request from {requesterId(entry)}</p>
          {message && (
            <p className="hm-request-message">
              {name} wrote: “{message}”
            </p>
          )}
        </DialogHeader>
        {asked && (
          <>
            {fixed && <p className="hm-request-muted">{FROZEN_NOTE}</p>}
            <AskedItemPanel
              asked={asked}
              label={item as string}
              most={most}
              role={shownRole}
              choose={!denyOnly}
              disabled={locked || unknownChoices}
              onRole={setRole}
            />
          </>
        )}
        {!unknownChoices && !asked && (
          <>
            {fixed && <p className="hm-request-muted">{FROZEN_NOTE}</p>}
            {!denyOnly && (
              <div className="hm-request-check hm-request-all">
                <Checkbox
                  id={allId}
                  checked={allChecked ? true : chosen.length ? "indeterminate" : false}
                  disabled={locked || shareable.length === 0}
                  onCheckedChange={(value) =>
                    setSelected(value === true ? shareable.map((card) => card.id) : [])
                  }
                />
                <label htmlFor={allId}>Select all</label>
              </div>
            )}
            <ul className="hm-request-cards" aria-label="Data requested">
              {cards.map((card) => (
                <CardItem
                  key={card.id}
                  card={card}
                  choose={!denyOnly}
                  checked={selected.includes(card.id)}
                  disabled={locked}
                  count={summaries[card.id]?.count}
                  sources={summaries[card.id]?.sources ?? []}
                  onChange={(checked) =>
                    setSelected((current) =>
                      checked
                        ? [...current.filter((id) => id !== card.id), card.id]
                        : current.filter((id) => id !== card.id),
                    )
                  }
                />
              ))}
            </ul>
          </>
        )}
        {!unknownChoices && !denyOnly && (!asked || caps.grantExpiry) && (
          <DurationChips
            value={duration.value}
            onChange={(value: SharingDuration) => setDuration((current) => ({ ...current, value }))}
            customDate={duration.customDate}
            onCustomDateChange={(customDate) =>
              setDuration((current) => ({ ...current, customDate }))
            }
            {...durationProps}
          />
        )}
        {endless && <p className="hm-request-warning">{endless}</p>}
        {plan && (
          <PreviewPanel
            title={finishing || pinned ? FINISH_PREVIEW_TITLE : SHARE_PREVIEW_TITLE}
            preview={current?.preview}
            error={current?.error}
            onRetry={current?.retry ? () => setCheck((value) => value + 1) : undefined}
            previous={previous && previous.key === planKey ? previous.preview : undefined}
            asked={asked?.url}
            requested={entry.resources}
          />
        )}
        {/* A request that can only be denied didn't go wrong: say why, not that something failed. */}
        {error && denyOnly && error.deny && (
          <p role="alert" className="hm-request-warning">
            {error.message}
          </p>
        )}
        {error && !(denyOnly && error.deny) && (
          <ErrorState
            key={error.message}
            error={error.category}
            actions={error.category === "unreachable" && retryDenial ? { retry: retryDenial } : {}}
          >
            <p className="hm-request-error">{error.message}</p>
            {retryDenial && error.category !== "unreachable" && (
              <Button variant="outline" disabled={saving} onClick={retryDenial}>
                Retry
              </Button>
            )}
          </ErrorState>
        )}
        <DialogFooter className="hm-request-actions" data-equal-weight="">
          {!finishing && !fixed ? (
            <>
              <DenyButton
                name={name}
                label={asked || denyOnly ? "Deny" : "Cancel"}
                prominent={denyOnly}
                disabled={saving || denyRefused}
                onDeny={() => void run("deny")}
              />
              {!denyOnly && (
                <Button
                  variant={asked ? "default" : "outline"}
                  disabled={saving || !current?.preview}
                  aria-busy={saving || undefined}
                  onClick={() => void run("share")}
                >
                  {asked ? "Approve" : "Share"}
                </Button>
              )}
            </>
          ) : (
            <>
              {finishing && (
                <Button variant="outline" disabled={saving} onClick={() => finish("dismissed")}>
                  Not now
                </Button>
              )}
              <DenyButton
                name={name}
                label="Deny"
                prominent={denyOnly}
                disabled={saving || denyRefused}
                onDeny={() => void run("deny")}
              />
              {denyOnly ? null : finishing || pinned ? (
                <Button
                  variant="outline"
                  disabled={saving || finishRefused || !current?.preview}
                  aria-busy={saving || undefined}
                  onClick={() => void run("finish")}
                >
                  Finish approving
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={saving || frozen?.retry === false || !current?.preview}
                  aria-busy={saving || undefined}
                  onClick={() => void run("retry")}
                >
                  Try again
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
