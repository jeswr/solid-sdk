// AUTHORED-BY Claude Opus 5.5
"use client";
import { unlockRefusal } from "@jeswr/suite-native";
import { useEffect, useRef, useState } from "react";
import { useAccounts } from "../session/accounts-provider";
import type { NativeUnlockState } from "../session/types";

/** What a refused or failed change says; the preference is unchanged in every case. */
function failureMessage(error: unknown): string {
  switch (unlockRefusal(error)) {
    case "lockout":
      return "Not changed: too many attempts. Try again later.";
    case "cancelled":
    case "background":
      return "Not changed: unlocking was cancelled.";
    default:
      return "Couldn't change this setting. Try again.";
  }
}

/**
 * MOB-P4 S12 (sst-e090): the device's unlock preference for stored sign-ins. Shown only in the
 * native app, where the secure store keeps it; native code asks the owner to confirm turning it
 * off, so a refusal leaves it on. On a device without a screen lock nothing can be gated, so the
 * toggle is shown off and disabled with the reason, rather than claiming protection it cannot
 * give.
 */
export function NativeUnlockSetting() {
  const { nativeUnlock } = useAccounts();
  const [state, setState] = useState<NativeUnlockState | undefined>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!nativeUnlock) return;
    let live = true;
    nativeUnlock.get().then(
      (value) => {
        if (live) setState(value);
      },
      () => {
        /* A native build without the preference has no setting to show. */
      },
    );
    return () => {
      live = false;
    };
  }, [nativeUnlock]);
  if (!nativeUnlock || state === undefined) return null;
  const { available } = state;
  const change = async (next: boolean) => {
    // The input stays focusable while a prompt is open (aria-disabled), so ignore it here; a
    // device that cannot gate has nothing to change.
    if (busy.current || !available) return;
    busy.current = true;
    setPending(true);
    setMessage("");
    try {
      await nativeUnlock.set(next);
      setState({ enabled: next, available });
    } catch (error) {
      setMessage(failureMessage(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  return (
    <>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={available && state.enabled}
          disabled={!available}
          aria-disabled={pending || undefined}
          aria-busy={pending || undefined}
          aria-describedby="settings-native-unlock-help"
          onChange={(event) => void change(event.target.checked)}
        />
        Unlock with Face ID, fingerprint or passcode
      </label>
      <p id="settings-native-unlock-help">
        {available
          ? "Solid Suite asks before it uses your sign-in on this device. Turning this off asks you to confirm."
          : "Set a screen lock on this device to use this."}
      </p>
      <p role="status">{message}</p>
    </>
  );
}
