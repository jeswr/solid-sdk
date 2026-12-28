// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { toast } from "@jeswr/suite-ui";

/** Whether part of the suite's own code could not be loaded. */
export function codeMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "ChunkLoadError" ||
      ("code" in error && error.code === "CSS_CHUNK_LOAD_FAILED") ||
      (error.cause !== undefined && codeMissing(error.cause)))
  );
}

/**
 * Tell the person that something failed. Code that loads when it is first used can be gone from
 * the server once the suite is updated, and then only a reload helps, not another try.
 */
export function toastFailure(error: unknown, message: string) {
  if (!codeMissing(error)) toast.error(message);
  else if (navigator.onLine === false)
    toast.error("You're offline, and this part of the suite isn't on this device yet.");
  else
    toast.error("This part of the suite couldn't be loaded. Reload the page and try again.", {
      action: { label: "Reload", onClick: () => location.reload() },
    });
}
