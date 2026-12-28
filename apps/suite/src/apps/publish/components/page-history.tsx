// AUTHORED-BY GPT-6.3 Astra
"use client";

import type { PageData, StoredPage, StoredSite } from "@jeswr/solid-publish";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  LoadingSkeleton,
  VersionHistoryPanel,
} from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { useDateFormat } from "@/lib/use-date-format";
import { nameOf, working } from "../lib/editor";
import { previewPages } from "../lib/preview";
import { usePublish } from "../state/publish-context";
import { useSiteHtml } from "./site-preview";

/** A version is for reading. Its links never leave the history or contact another site. */
function Reading({ site, page, close }: { site: StoredSite; page: PageData; close: () => void }) {
  const { repository } = usePublish();
  const html = useSiteHtml(
    {
      site: { ...site.data, look: site.look?.data },
      siteUrl: site.url,
      publicUrl: repository.publicUrl(site),
      pages: previewPages([], { url: "", data: page }),
    },
    page.slug,
  );
  return html ? (
    <iframe
      key={html}
      title="Selected version"
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={html}
      onLoad={(event) => {
        const doc = event.currentTarget.contentDocument;
        for (const link of doc?.querySelectorAll("a") ?? []) link.removeAttribute("href");
        doc?.addEventListener("keydown", (event) => {
          if (event.key === "Escape") close();
        });
      }}
    />
  ) : (
    <p role="alert">This version couldn't be shown.</p>
  );
}

export function PageHistory({
  site,
  page,
  close,
  returnFocus,
  restore,
}: {
  site: StoredSite;
  page: StoredPage;
  close: () => void;
  returnFocus: () => void;
  restore: (data: PageData) => Promise<boolean>;
}) {
  const { repository } = usePublish();
  const { formatDay, formatTime, formatDateTime } = useDateFormat();
  const [earlier, setEarlier] = useState<StoredPage[]>([]);
  const [picked, setPicked] = useState(page.url);
  const [more, setMore] = useState<string>();
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [problem, setProblem] = useState(false);
  const request = useRef(0);
  const selected = earlier.find(({ url }) => url === picked) ?? page;
  const data = working(selected);
  const current = selected === page;
  function leave() {
    if (!restoring) close();
  }
  async function load(before?: string) {
    const token = ++request.current;
    setBusy(true);
    setFailed(false);
    try {
      const list = await repository.listVersions(site, page, before);
      if (request.current !== token) return;
      setEarlier((all) => (before ? [...all, ...list.items] : list.items));
      setMore(list.more);
      if (list.invalid.length) setMissing(true);
    } catch {
      if (request.current === token) setFailed(true);
    } finally {
      if (request.current === token) setBusy(false);
    }
  }
  // The editor opens a fresh dialog for the exact saved page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keep the selection while the workspace refreshes
  useEffect(() => {
    void load();
    return () => {
      request.current++;
    };
  }, []);
  async function bringBack() {
    setRestoring(true);
    setProblem(false);
    if (await restore(data)) return;
    setProblem(true);
    setRestoring(false);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) leave();
      }}
    >
      <DialogContent
        className="pub-history"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <header className="pub-history-head">
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>
            Only you can see these versions. Restoring keeps the page address and leaves the public
            site unchanged.
          </DialogDescription>
        </header>
        <div className="pub-history-main">
          <div className="pub-history-list" aria-busy={busy} inert={restoring}>
            <VersionHistoryPanel
              versions={[page, ...earlier].map((entry) => {
                const words = working(entry);
                return {
                  id: entry.url,
                  current: entry === page,
                  time: formatTime(words.modified),
                  author: words.status === "published" ? "Published" : "Draft",
                  name: nameOf(entry),
                  group: formatDay(words.modified),
                };
              })}
              selectedId={picked}
              onSelect={(id) => {
                setPicked(id);
                setProblem(false);
              }}
            />
            {busy && <LoadingSkeleton label="Opening versions…" preset="list" count={2} />}
            {failed && (
              <p role="alert" className="pub-error">
                Couldn't open earlier versions. Check your connection.
              </p>
            )}
            {missing && (
              <p role="status" className="pub-muted">
                Some versions couldn't be read.
              </p>
            )}
            {!busy && (failed || more) && (
              <Button variant="outline" size="sm" onClick={() => void load(more)}>
                {failed ? "Try again" : "Show older versions"}
              </Button>
            )}
            {!busy && !failed && !missing && earlier.length === 0 && (
              <p className="pub-muted" role="status">
                No earlier versions yet. They appear here as you edit.
              </p>
            )}
          </div>
          <div className="pub-history-reading">
            <Reading site={site} page={data} close={leave} />
          </div>
        </div>
        <div className="pub-history-foot">
          <div>
            <p role="status" className="pub-muted">
              {current ? "Current version" : "Saved"} · {formatDateTime(data.modified)}
            </p>
            {problem && (
              <p role="alert" className="pub-error">
                Couldn't restore this version. Check your connection and the current draft.
              </p>
            )}
          </div>
          <Button variant="outline" disabled={restoring} onClick={close}>
            Close
          </Button>
          <Button disabled={current || restoring} onClick={() => void bringBack()}>
            {restoring ? "Restoring…" : "Restore as draft"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
