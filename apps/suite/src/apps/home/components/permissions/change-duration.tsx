// AUTHORED-BY Claude Opus 5.5
"use client";

/**
 * "Change duration" on one permission line (03-home-permissions §2.3, §6 `grantExpiry`): a dialog
 * with the shared DurationChips preselecting the line's current expiry. Shown only when the
 * storage's expiry support is known; disabled, with the reason, when it can't be used.
 */

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DurationChips,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import type { PermissionLine } from "../../lib/permissions";
import { durationChangeBlocked } from "../../lib/permissions/caps";
import { LwsExpiryChangeError } from "../../lib/permissions/lws";
import { durationLabel, type LabelCaps } from "../../lib/permissions/view";
import { type DurationSelection, expiresAtFor, initialDuration } from "../../lib/requests/duration";
import { DisabledHint } from "./permission-access";

export function ChangeDuration({
  line,
  label,
  name,
  caps,
  reason: lineReason,
  onChange,
}: {
  line: PermissionLine;
  /** The line's data type label, e.g. "Files". */
  label: string;
  /** The agent's display name. */
  name: string;
  caps: LabelCaps;
  /** Why the line itself can't change now (offline, saving, unsupported), or "". */
  reason: string;
  onChange?: ((line: PermissionLine, expiresAt: string | undefined) => Promise<void>) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<DurationSelection>(() =>
    initialDuration(line.expiresAt ? { expiresAt: line.expiresAt } : {}, new Date()),
  );
  const [saving, setSaving] = useState(false);
  const blocked = durationChangeBlocked(caps, onChange !== undefined);
  if (blocked === undefined) return null;
  const reason = blocked || lineReason;
  const expiresAt = expiresAtFor(selection, new Date());
  const save = async () => {
    if (!onChange || expiresAt === null) return;
    setSaving(true);
    try {
      await onChange(line, expiresAt?.toISOString());
      setOpen(false);
      toast.success(`Changed how long ${name} can use your ${label}`);
    } catch (error) {
      // A change that stopped part-way says what actually holds, so the owner can review it.
      toast.error(`Couldn't change access for ${name}`, {
        duration: Infinity,
        ...(error instanceof LwsExpiryChangeError ? { description: error.message } : {}),
      });
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <DisabledHint reason={reason}>
        <Button
          variant="ghost"
          size="sm"
          disabled={!!reason}
          aria-label={`Change duration of ${label} for ${name}`}
          onClick={() => {
            setSelection(
              initialDuration(line.expiresAt ? { expiresAt: line.expiresAt } : {}, new Date()),
            );
            setOpen(true);
          }}
        >
          Change duration
        </Button>
      </DisabledHint>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              How long can {name} use your {label}?
            </DialogTitle>
            <DialogDescription>Now: {durationLabel(line, caps)}</DialogDescription>
          </DialogHeader>
          <DurationChips
            value={selection.value}
            onChange={(value) => setSelection((current) => ({ ...current, value }))}
            customDate={selection.customDate}
            onCustomDateChange={(customDate) =>
              setSelection((current) => ({ ...current, customDate }))
            }
            {...(saving ? { disabled: true as const, reason: "Saving access changes" } : {})}
          />
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={saving || expiresAt === null} onClick={() => void save()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
