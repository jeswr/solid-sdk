// AUTHORED-BY Claude Opus 5.6
import type { StoredPage } from "@jeswr/solid-publish";
import { toast } from "@jeswr/suite-ui";
import { type PublishWorkspace, UNDO_TIME } from "../state/workspace";

/** Deletes a draft without asking, as it can be undone for a moment. Whether it really went. */
export function deleteDraft(
  workspace: PublishWorkspace,
  siteUrl: string,
  page: StoredPage,
): Promise<boolean> {
  const { deleted, undo } = workspace.deleteDraft(siteUrl, page.url);
  toast.success(`Deleted “${page.data.title}”`, {
    action: { label: "Undo", onClick: undo },
    duration: UNDO_TIME,
  });
  return deleted;
}
