"use client";
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { useCallback, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { resolveTracker, type TrackerLocation } from "@/lib/profile";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@jeswr/suite-ui";
import { AlertCircle, Loader2 } from "lucide-react";

const schema = z.object({
  webId: z
    .string()
    .trim()
    .min(1, "Enter a WebID")
    .refine((v) => /^https?:\/\//.test(v), "Must be a WebID (http(s) URL)"),
});
type FormValues = z.infer<typeof schema>;

export function OpenTrackerDialog({
  open,
  onOpenChange,
  onOpen,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpen: (tracker: TrackerLocation) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<TrackerLocation | null>(null);
  const lookup = useRef(0);
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { webId: "" } });

  const stopLookup = useCallback(() => {
    lookup.current++;
  }, []);
  useEffect(() => (open ? stopLookup : undefined), [open, stopLookup]);

  const close = () => {
    stopLookup();
    setPending(null);
    setError(null);
    onOpenChange(false);
  };

  const submit = async (values: FormValues) => {
    const attempt = ++lookup.current;
    setError(null);
    try {
      const webId = values.webId.trim();
      const tracker = pending ?? (await resolveTracker(webId));
      if (attempt !== lookup.current) return;
      // A profile can point at a separate site. Confirm that exact choice,
      // without looking up the address again after the person agrees.
      if (!pending && new URL(tracker.trackerUrl).origin !== new URL(webId).origin) {
        setPending(tracker);
        return;
      }
      onOpen(tracker);
      close();
      form.reset({ webId: "" });
    } catch {
      if (attempt !== lookup.current) return;
      setPending(null);
      setError("Couldn't open that tracker. Check the address and try again.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md sm:w-md!">
        <DialogHeader>
          <DialogTitle>Open someone&apos;s tracker</DialogTitle>
          <DialogDescription>
            {pending
              ? `This tracker is on ${new URL(pending.trackerUrl).origin}. That site will know who you are. Continue?`
              : "Enter their WebID to open a shared tracker. Their site will know who you are."}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(event) => void form.handleSubmit(submit)(event)}
          className="space-y-3"
          noValidate
        >
          <div className="space-y-1.5">
            <Label htmlFor="open-webid">Their WebID</Label>
            <Input
              id="open-webid"
              type="url"
              readOnly={!!pending || form.formState.isSubmitting}
              autoFocus
              placeholder="https://…/profile/card#me"
              aria-invalid={!!form.formState.errors.webId}
              {...form.register("webId")}
            />
            {form.formState.errors.webId && (
              <p className="text-sm text-destructive">{form.formState.errors.webId.message}</p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {pending ? "Continue" : "Open tracker"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
