// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";

/**
 * Toasts outlive the page and even the sign-in that raised them. One that comes after a wait can
 * name a person or offer Undo, so it is dropped once its own account's session has ended.
 */
export function sessionToast(session: { active?(): boolean } | undefined) {
  const live = () => session?.active?.() !== false;
  return Object.assign(
    (...said: Parameters<typeof toast>) => {
      if (live()) toast(...said);
    },
    {
      success: (...said: Parameters<typeof toast.success>) => {
        if (live()) toast.success(...said);
      },
      error: (...said: Parameters<typeof toast.error>) => {
        if (live()) toast.error(...said);
      },
    },
  );
}
