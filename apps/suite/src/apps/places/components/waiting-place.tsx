// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@jeswr/suite-ui";
import { brief, capital } from "../lib/format";
import type { Addition, Choice } from "../lib/offline";

/** An earlier save reached the pod. Never replace what changed there or discard what was typed here. */
export function WaitingPlace({
  entry,
  decide,
  disabled,
}: {
  entry: Addition;
  decide: (choice: Choice) => void;
  disabled: boolean;
}) {
  const { data } = entry;
  return (
    <div className="pl-notice">
      <span role="status">
        “{brief(data.name)}” changed elsewhere. Your copy is still on this device.
      </span>
      <Dialog>
        <DialogTrigger asChild>
          <Button size="sm" variant="outline">
            Review {brief(data.name)}
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Your copy of “{data.name}”</DialogTitle>
          <DialogDescription>
            The place in your pod has changed. You can keep both, or discard just this copy. Closing
            this window keeps the copy here.
          </DialogDescription>
          <div className="pl-notes">
            <p>
              {capital(data.category)} · {data.latitude}, {data.longitude}
            </p>
            {data.address && <p>{data.address}</p>}
            {data.lists?.length ? <p>Lists · {data.lists.join(", ")}</p> : null}
            {data.notes && <p>{data.notes}</p>}
          </div>
          <div className="pl-actions">
            <Button disabled={disabled} onClick={() => decide("separate")}>
              Save as separate place
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline">Discard device copy</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Discard your copy of “{data.name}”?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This removes the copy on this device. The place in your pod stays as it is.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep copy</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={() => decide("discard")}>
                    Discard copy
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
