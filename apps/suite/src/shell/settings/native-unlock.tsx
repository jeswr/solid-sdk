// AUTHORED-BY Claude Opus 5.5
"use client";
import { isUnlockRefused } from "@jeswr/suite-native";
import { useEffect, useState } from "react";
import { useAccounts } from "../session/accounts-provider";

/**
 * MOB-P4 S12 (sst-e090): the device's unlock preference for stored sign-ins. Shown only in the
 * native app, where the secure store keeps it; native code asks the owner to confirm turning it
 * off, so a refusal leaves it on.
 */
export function NativeUnlockSetting() {
  const { nativeUnlock } = useAccounts();
  const [enabled, setEnabled] = useState<boolean | undefined>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  useEffect(() => {
    if (!nativeUnlock) return;
    let live = true;
    nativeUnlock.get().then(
      (value) => {
        if (live) setEnabled(value);
      },
      () => {
        /* A native build without the preference has no setting to show. */
      },
    );
    return () => {
      live = false;
    };
  }, [nativeUnlock]);
  if (!nativeUnlock || enabled === undefined) return null;
  const change = async (next: boolean) => {
    setPending(true);
    setMessage(undefined);
    try {
      await nativeUnlock.set(next);
      setEnabled(next);
    } catch (error) {
      setMessage(
        isUnlockRefused(error)
          ? "Not changed: unlocking was cancelled."
          : "Couldn't change this setting. Try again.",
      );
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={enabled}
          disabled={pending}
          aria-describedby="settings-native-unlock-help"
          onChange={(event) => void change(event.target.checked)}
        />
        Unlock with Face ID, fingerprint or passcode
      </label>
      <p id="settings-native-unlock-help">
        Solid Suite asks before it uses your sign-in on this device. Turning this off asks you to
        confirm.
      </p>
      {message && <p role="status">{message}</p>}
    </>
  );
}
