// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { type StoredPage, type StoredSite, TRASH_DAYS } from "@jeswr/solid-publish";
import { toast } from "@jeswr/suite-ui";
import { nameOf } from "../lib/editor";
import type { PublishWorkspace, Undo } from "../state/workspace";

/**
 * Nothing asks first, as everything can be brought back. Taking something down is several
 * requests, and until the last one readers can still open it, so nothing says that it is gone
 * before it is. Answers whether it went.
 */
async function tell(work: Promise<Undo | undefined>, name: string, open: boolean) {
  const notice = open
    ? toast.loading("Deleting… Readers can still open it for a moment.")
    : undefined;
  const undo = await work;
  if (!undo) {
    if (notice !== undefined) toast.dismiss(notice);
    return false;
  }
  const bringBack = async () => {
    const working = open ? toast.loading("Bringing it back…") : undefined;
    if (await undo())
      toast.success(`“${name}” is back`, working === undefined ? {} : { id: working });
    else if (working !== undefined) toast.dismiss(working);
  };
  toast.success(`Deleted “${name}”`, {
    ...(notice === undefined ? {} : { id: notice }),
    description: `It stays in Trash for at least ${TRASH_DAYS} days.`,
    action: { label: "Undo", onClick: () => void bringBack() },
  });
  return true;
}
export const deletePage = (workspace: PublishWorkspace, siteUrl: string, page: StoredPage) =>
  tell(
    workspace.trashPage(siteUrl, page.url, page),
    nameOf(page),
    page.data.status === "published",
  );
export const deleteSite = (workspace: PublishWorkspace, site: StoredSite) =>
  tell(workspace.trashSite(site.url, site), site.data.name, Boolean(site.data.publicUrl));
