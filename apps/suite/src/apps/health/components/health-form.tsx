// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { type ComponentPropsWithoutRef, useEffect, useRef } from "react";

/** A successful save closes the sheet. Don't accept edits after taking the
 * snapshot that will be sent, or those edits would silently disappear. */
export function HealthForm({
  saving,
  children,
  ...props
}: ComponentPropsWithoutRef<"form"> & { saving: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const wasSaving = useRef(false);
  useEffect(() => {
    if (wasSaving.current && !saving) {
      const notices = form.current?.querySelectorAll(
        '[role="alert"]:not(:empty), .hlt-diary-failure',
      );
      // A confirmation question may still be above the save error.
      if (notices?.length) notices[notices.length - 1]?.scrollIntoView?.({ block: "center" });
    }
    wasSaving.current = saving;
  }, [saving]);
  return (
    <form {...props} ref={form} className="hlt-form">
      <fieldset disabled={saving} className="hlt-form-fields">
        {children}
      </fieldset>
    </form>
  );
}
