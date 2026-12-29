// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";

export function PrivacyRepair({ makePrivate }: { makePrivate: () => void }) {
  const online = useConnectionState() === "online";
  const [confirming, setConfirming] = useState(false);
  const explanation =
    "This removes other people's access to the journal folder and its inherited entries.";
  return (
    <>
      <p>{online ? explanation : "Reconnect to change who can read your journal."}</p>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogTrigger asChild>
          <Button disabled={!online}>Make my journal private</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Make your journal private?</DialogTitle>
            <DialogDescription>{explanation}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              disabled={!online}
              onClick={() => {
                setConfirming(false);
                makePrivate();
              }}
            >
              Make private
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
