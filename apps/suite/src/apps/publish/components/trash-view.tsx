// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { erasedAfter, type StoredPage, type StoredSite, TRASH_DAYS } from "@jeswr/solid-publish";
import { Button, EmptyState, toast } from "@jeswr/suite-ui";
import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { pageIdOf, siteKeyOf } from "../lib/address";
import { nameOf } from "../lib/editor";
import { usePublish } from "../state/publish-context";
import { Confirm, type Question } from "./confirm";
import { goTo } from "./place";

/** What was deleted, which can come back until its time is up. */
export function TrashView() {
  const { snapshot, workspace } = usePublish();
  const offline = useNeedsConnection();
  const heading = useRef<HTMLHeadingElement>(null);
  const [question, setQuestion] = useState<Question>();
  // What was on the button's row is gone after either, so the keyboard goes on from the top.
  const top = () => heading.current?.focus();

  async function restoreSite({ url, data }: StoredSite) {
    top();
    if (!(await workspace.restoreSite(url))) return;
    toast.success(`“${data.name}” is back`, {
      description: "Nobody else can read it until you make it public.",
      action: { label: "Open", onClick: () => goTo({ site: siteKeyOf(url) }) },
    });
  }
  async function restorePage(site: StoredSite, page: StoredPage) {
    top();
    if (!(await workspace.restorePage(site.url, page.url))) return;
    toast.success(`“${nameOf(page)}” is back`, {
      description: "It is a private draft.",
      action: {
        label: "Open",
        onClick: () => goTo({ site: siteKeyOf(site.url), page: pageIdOf(page.url) }),
      },
    });
  }
  function askToErase(name: string, body: string, erase: () => Promise<boolean>) {
    setQuestion({
      title: `Delete “${name}” forever?`,
      body: `${body} This can't be undone.`,
      action: "Delete forever",
      run: async () => {
        if (await erase()) toast.success(`Deleted “${name}” for good`);
      },
    });
  }
  const items = [
    ...snapshot.trash.sites.map((site) => ({
      url: site.url,
      name: site.data.name,
      erasing: site.erasing,
      kind: "Site",
      deleted: site.data.deleted as Date,
      restore: () => void restoreSite(site),
      erase: () =>
        askToErase(site.data.name, "The site, its pages and their pictures are deleted.", () =>
          workspace.eraseSite(site.url),
        ),
    })),
    ...snapshot.sites.flatMap((site) =>
      (snapshot.trash.pages[site.url] ?? []).map((page) => ({
        url: page.url,
        name: nameOf(page),
        erasing: page.erasing,
        kind: `${page.data.kind === "post" ? "Post" : "Page"} in ${site.data.name}`,
        deleted: page.data.deleted as Date,
        restore: () => void restorePage(site, page),
        erase: () =>
          askToErase(nameOf(page), `The ${page.data.kind} and its pictures are deleted.`, () =>
            workspace.erasePage(site.url, page.url),
          ),
      })),
    ),
  ].sort((a, b) => Number(b.deleted) - Number(a.deleted));
  return (
    <>
      <AppHeading ref={heading} tabIndex={-1} className="pub-heading">
        Trash
      </AppHeading>
      <p className="pub-muted">
        What you delete stays here for {TRASH_DAYS} days. Only you can see it.
      </p>
      {items.length === 0 ? (
        <EmptyState
          title="Trash is empty"
          body="A site, post or page you delete can be brought back from here."
          icon={<Trash2 aria-hidden="true" />}
        />
      ) : (
        <ul className="pub-page-list pub-trash" aria-label="Trash">
          {items.map((item) => (
            <li key={item.url}>
              <div className="pub-page-info">
                <h2>{item.name}</h2>
                <p className="pub-muted">
                  {item.kind} ·{" "}
                  {item.erasing
                    ? "Deletion started. Finish deleting this item."
                    : `Kept until ${formatDay(erasedAfter(item.deleted))}`}
                </p>
              </div>
              <div className="pub-actions">
                {!item.erasing && (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Restore ${item.name}`}
                    disabled={offline.disabled}
                    onClick={item.restore}
                  >
                    Restore
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${item.erasing ? "Finish deleting" : "Delete forever"}: ${item.name}`}
                  disabled={offline.disabled}
                  onClick={item.erase}
                >
                  {item.erasing ? "Finish deleting" : "Delete forever"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Confirm question={question} close={() => setQuestion(undefined)} after={top} />
    </>
  );
}
