// AUTHORED-BY Claude Fable 5.2
"use client";
/** Download dock (04-drive §4.12): each ZIP being built, its progress, and Cancel. */

import { FileTypeIcon, IconButton, Progress } from "@jeswr/suite-ui";
import { Check, X } from "lucide-react";
import { useDrive } from "../state/drive-context";
import {
  cancelZipDownload,
  clearZipDownloads,
  useZipDownloads,
  type ZipJob,
} from "../state/zip-downloads";

function note(job: ZipJob): string | undefined {
  switch (job.status) {
    case "preparing":
      return "Finding files…";
    case "zipping":
      return `${job.done} of ${job.total} files`;
    case "cancelled":
      return "Cancelled";
    case "failed":
      return job.error;
    case "done":
      return job.skipped
        ? `${job.skipped} ${job.skipped === 1 ? "file" : "files"} couldn't be added`
        : undefined;
  }
}

export function DownloadDock() {
  const { client } = useDrive();
  const jobs = useZipDownloads(client);
  if (jobs.length === 0) return null;
  const busy = jobs.filter((job) => job.status === "preparing" || job.status === "zipping");
  const title =
    busy.length > 0
      ? `Preparing ${busy.length} ${busy.length === 1 ? "download" : "downloads"}`
      : "Downloads";
  return (
    <section className="drv-dock" aria-label="Downloads">
      <header>
        <h2 aria-live="polite">{title}</h2>
        {busy.length === 0 ? (
          <IconButton
            label="Close downloads"
            variant="ghost"
            onClick={() => clearZipDownloads(client)}
          >
            <X aria-hidden="true" size={18} />
          </IconButton>
        ) : null}
      </header>
      <ul>
        {jobs.map((job) => {
          const working = job.status === "preparing" || job.status === "zipping";
          const text = note(job);
          return (
            <li key={job.id} data-status={job.status}>
              <FileTypeIcon name={job.name} contentType="application/zip" size={20} decorative />
              <span className="drv-dock-name">
                {job.name}
                {text ? <span className="drv-dock-error">{text}</span> : null}
              </span>
              {working ? (
                <>
                  <Progress
                    className="drv-dock-progress"
                    aria-label={`Preparing ${job.name}`}
                    {...(job.status === "zipping" && job.total > 0
                      ? { value: job.done, max: job.total }
                      : {})}
                  />
                  <IconButton
                    label={`Cancel ${job.name}`}
                    variant="ghost"
                    onClick={() => cancelZipDownload(job.id)}
                  >
                    <X aria-hidden="true" size={16} />
                  </IconButton>
                </>
              ) : null}
              {job.status === "done" ? (
                <Check aria-label="Downloaded" size={18} className="drv-dock-ok" />
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
