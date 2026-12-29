// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import type { HealthFolderState } from "../lib/model/io";

export interface FolderRepairStore {
  inspectFolder(): Promise<HealthFolderState>;
  sealFolder(): Promise<void>;
}
type Step = HealthFolderState | { state: "checking" | "sealing" | "failed" };

/**
 * Shown when Health could not confirm its folder is private. A folder a first run made and could
 * not seal (setup failed, then the tab closed) is refused on every later run, because Health
 * never rewrites a folder it did not just make. When the folder is still empty and has no access
 * settings of its own, the owner can confirm sealing it here; anything else is left as it is.
 */
export function FolderRepair({ store, onSealed }: { store: FolderRepairStore; onSealed(): void }) {
  const [step, setStep] = useState<Step>({ state: "checking" });
  useEffect(() => {
    let live = true;
    void store.inspectFolder().then((state) => {
      if (live) setStep(state);
    });
    return () => {
      live = false;
    };
  }, [store]);
  async function seal() {
    setStep({ state: "sealing" });
    try {
      await store.sealFolder();
      onSealed();
    } catch {
      setStep({ state: "failed" });
    }
  }
  if (step.state === "repairable" || step.state === "sealing")
    return (
      <div className="hlt-folder-repair">
        <p>
          Your Health folder was made, but setting it to only-you access didn't finish. It is still
          empty, so Health can finish that now. Until then, anyone your pod lets open the folder
          above it may also open this one.
        </p>
        <Button onClick={seal} disabled={step.state === "sealing"}>
          {step.state === "sealing" ? "Making it private…" : "Make my Health folder private"}
        </Button>
      </div>
    );
  if (step.state === "failed")
    return (
      <p role="alert">
        We couldn't make your Health folder private. Check your storage permissions and try again.
      </p>
    );
  if (step.state === "not-repairable" && step.reason !== "unknown")
    return (
      <p>
        {step.reason === "own-policy"
          ? "Your Health folder has its own sharing settings, so Health won't change them."
          : "Your Health folder holds files Health didn't put there, so Health won't change who can open it."}{" "}
        Make it private to you in your pod's sharing settings, then try again.
      </p>
    );
  return null;
}
