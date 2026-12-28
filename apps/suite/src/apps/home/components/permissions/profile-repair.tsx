// AUTHORED-BY Claude Opus 5.6
"use client";

import { Button, toast } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/types";
import { makeProfileReadable, profileReadable } from "../../lib/permissions/public-profile";

const FAILED =
  "Your profile couldn't be made readable again. Your server may be turning you away because it can't read your profile either. Ask whoever runs your server to let everyone read it.";

/**
 * Offers to let everyone read the account's profile again, where the server refuses to show it to
 * someone who isn't signed in. `check`: ask again when this changes.
 */
export function ProfileRepair({
  session,
  check,
}: {
  session: Pick<PodSession, "fetch" | "webId" | "storageUrl" | "mode">;
  check?: unknown;
}) {
  const { fetch, webId, storageUrl, mode } = session;
  const [closed, setClosed] = useState(false);
  const [saving, setSaving] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `check` asks again
  useEffect(() => {
    // The demo's pod is only in this browser: there is no server to ask.
    if (mode === "demo") return;
    let live = true;
    void profileReadable({ webId, storageUrl }).then((readable) => {
      if (live) setClosed(readable === false);
    });
    return () => {
      live = false;
    };
  }, [webId, storageUrl, mode, check]);
  if (!closed) return null;
  const repair = async () => {
    setSaving(true);
    try {
      await makeProfileReadable({ fetch, webId, storageUrl });
      if ((await profileReadable({ webId, storageUrl })) !== true) throw new Error("Still closed");
      setClosed(false);
      toast.success("Everyone can read your profile again");
    } catch {
      toast.error(FAILED, { duration: Number.POSITIVE_INFINITY });
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="su-stack hm-permission-notice" aria-label="Your profile isn't public">
      <p role="status">
        Your profile isn't public, so apps and your server may not be able to sign you in.
      </p>
      <Button disabled={saving} onClick={() => void repair()}>
        Make your profile readable again
      </Button>
    </section>
  );
}
