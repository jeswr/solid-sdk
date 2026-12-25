// AUTHORED-BY Claude Opus 5.6
"use client";
/** What an album or playlist page says about its sharing, and what can be done about it there. */
import { Button, IconButton, Progress } from "@jeswr/suite-ui";
import { Share2, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PrivateContainerError } from "@/lib/private-container-error";
import { useRoutePathname } from "@/lib/route-params";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { importProblem } from "../lib/data/import";
import { ShownError } from "../lib/errors";
import { albumHref, playlistHref } from "../lib/navigation";
import { audienceOf } from "../lib/shared/access";
import type { SharedProgress } from "../lib/shared/reconcile";
import { UnfinishedEndingError } from "../lib/shared/sharing";
import { songs } from "../lib/words";
import { useMusic } from "../state/music-context";
import { type ShareTarget, useShared, useSharing } from "../state/sharing-context";
import { ConfirmRemoval, type ControlledDialog } from "./track-dialogs";

const PROBLEMS: Partial<Record<ReturnType<typeof importProblem>, string>> = {
  offline: "Your pod can’t be reached. Check your connection and try again.",
  full: "Your pod is full. Free some space and try again.",
  denied: "Your pod refused this. Sign in again, then try once more.",
};
export function problemOf(error: unknown): string {
  if (error instanceof UnfinishedEndingError) return problemOf(error.cause);
  if (error instanceof ShownError || error instanceof PrivateContainerError) return error.message;
  return PROBLEMS[importProblem(error)] ?? "Something went wrong. Try again.";
}
/** What an ending that failed means for the people it was shared with, and why it failed. */
export function endingProblem(error: unknown, name = "a list that you shared"): string {
  const what = name.startsWith("a list") ? name : `“${name}”`;
  const closed = error instanceof UnfinishedEndingError && error.closed;
  return `${
    closed
      ? `Nobody else can open ${what} any more, but some of its copies couldn’t be deleted yet.`
      : `People may still be able to open ${what}.`
  } ${problemOf(error)}`;
}
const soFar = ({ done, total }: SharedProgress) =>
  done >= total ? "" : `${done.toLocaleString()} of ${songs(total)} can be played so far.`;

/** "Shared with 2 people", from the folder's own access rules. */
function useAudience(folder: string | undefined): string | undefined {
  const state = usePodSessionState();
  const session: PodSession | undefined = state.status === "ready" ? state.session : undefined;
  const { version } = useSharing();
  const [text, setText] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again after a change of access
  useEffect(() => {
    if (!folder || !session) return;
    const stop = new AbortController();
    void import("@/shell/share/verified-wac-adapter")
      .then(({ VerifiedWacSharingAdapter }) =>
        audienceOf(new VerifiedWacSharingAdapter(session), folder, session.webId, stop.signal),
      )
      .then((found) => found ?? "Shared with nobody at the moment")
      .catch(() => "Shared")
      .then((found) => {
        if (!stop.signal.aborted) setText(found);
      });
    return () => stop.abort();
  }, [folder, session, version]);
  return text;
}

export function SharingStatus({ target }: { target: ShareTarget }) {
  const { keeper, share } = useSharing();
  const { folder, link, job } = useShared(target.id);
  const { snapshot } = useMusic();
  const audience = useAudience(folder);
  const [ending, setEnding] = useState(false);
  const stop = useRef<HTMLButtonElement>(null);
  const { progress } = job ?? {};
  if (job?.state === "ending" || job?.state === "stuck")
    return (
      <div className="mus-sharing">
        <p role={job.state === "stuck" ? "alert" : "status"}>
          {job.state === "ending"
            ? "Ending the sharing and deleting the copies…"
            : endingProblem(job.error, target.name)}
        </p>
        {job.state === "stuck" && (
          <Button
            variant="outline"
            onClick={() => void keeper.end(target.id, target.name).catch(() => {})}
          >
            Try again
          </Button>
        )}
      </div>
    );
  if (!folder) return null;
  const busy = job?.state === "copying" && progress && progress.done < progress.total;
  const offline = Boolean(snapshot?.offline);
  return (
    <section className="mus-sharing" aria-label="Sharing">
      <Share2 size={16} aria-hidden="true" />
      <div className="mus-sharing-text">
        <p>{audience ?? "Shared"}</p>
        {busy ? (
          <>
            <p className="mus-muted" role="status">
              Copying the songs. {soFar(progress)}
            </p>
            <span className="mus-sharing-progress">
              <Progress
                value={progress.done}
                max={Math.max(1, progress.total)}
                aria-label="Songs copied so far"
              />
              <IconButton
                label="Stop copying"
                variant="ghost"
                onClick={() => void keeper.stop(target.id).catch(() => {})}
              >
                <Square size={14} aria-hidden="true" fill="currentColor" />
              </IconButton>
            </span>
          </>
        ) : job?.state === "failed" ? (
          <p role="alert">
            {problemOf(job.error)} {progress && soFar(progress)}
          </p>
        ) : link?.paused && progress && progress.done < progress.total ? (
          <p className="mus-muted" role="status">
            Copying has stopped. {soFar(progress)}
          </p>
        ) : job?.missing ? (
          <p className="mus-muted">
            {job.missing === 1
              ? "1 song can’t be played, because its file is missing."
              : `${job.missing} songs can’t be played, because their files are missing.`}
          </p>
        ) : null}
      </div>
      <div className="mus-sharing-actions">
        {busy ? null : job?.state === "failed" ? (
          <Button variant="outline" disabled={offline} onClick={() => keeper.retry(target.id)}>
            Try again
          </Button>
        ) : link?.paused ? (
          <Button
            variant="outline"
            disabled={offline}
            onClick={() => void keeper.resume(target.id).catch(() => {})}
          >
            Continue copying
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => share(target)}>
          Manage access
        </Button>
        <Button ref={stop} variant="ghost" onClick={() => setEnding(true)}>
          Stop sharing
        </Button>
      </div>
      {ending && (
        <EndSharing
          target={target}
          open
          onOpenChange={setEnding}
          // The button goes with the sharing; the page itself is the place to go on then.
          returnFocus={() => stop.current ?? document.querySelector<HTMLElement>("h1") ?? undefined}
        />
      )}
    </section>
  );
}

/** Ending it can't be taken back, so it asks, and says what goes. */
export function EndSharing({ target, ...dialog }: ControlledDialog & { target: ShareTarget }) {
  const { keeper, changed } = useSharing();
  return (
    <ConfirmRemoval
      {...dialog}
      title={`Stop sharing ${target.name}?`}
      description={`The people you shared it with can’t open it any more, and the copies made for them are deleted. Your own ${target.kind} and its songs stay as they are.`}
      action="Stop sharing"
      remove={async () => {
        const { toast } = await import("@jeswr/suite-ui");
        try {
          await keeper.end(target.id, target.name);
        } catch (error) {
          toast.error(endingProblem(error, target.name));
          return false;
        }
        changed();
        toast.success(`“${target.name}” is no longer shared`);
        return true;
      }}
    />
  );
}
/** Deleting a list that others can open. The usual Undo would only bring back half of it. */
export function DeleteShared({
  target,
  remove,
  ...dialog
}: ControlledDialog & { target: ShareTarget; remove: () => void }) {
  return (
    <ConfirmRemoval
      {...dialog}
      title={`Delete ${target.name}?`}
      description={`The people you shared it with can’t open it any more, and the copies made for them are deleted. You can undo deleting the ${target.kind}, but not the end of its sharing. ${
        target.kind === "album"
          ? "Its songs leave your library too."
          : "Its songs stay in your library."
      }`}
      action="Delete"
      remove={async () => {
        remove();
        return true;
      }}
    />
  );
}

/** On other pages: that songs are still being copied, with the way to the list. */
export function CopyingStatus() {
  const { jobs, sharing, keeper } = useSharing();
  const { snapshot } = useMusic();
  const pathname = useRoutePathname();
  if (!sharing || !snapshot) return null;
  const lists = [
    ...snapshot.playlists.map(({ id, name }) => ({ id, name, href: playlistHref(id) })),
    ...snapshot.library.albums.map(({ id, title }) => ({ id, name: title, href: albumHref(id) })),
  ];
  // A list that was deleted has no page any more that could say this.
  const left = Object.entries(jobs).find(
    ([id, job]) => job.state === "stuck" && !lists.some((list) => list.id === id),
  );
  if (left) {
    const [id, { error, name }] = left;
    return (
      <div className="mus-sharing">
        <p role="alert">{endingProblem(error, name)}</p>
        <Button variant="outline" onClick={() => void keeper.end(id).catch(() => {})}>
          Try again
        </Button>
      </div>
    );
  }
  const shown = lists.find(({ id }) => {
    const job = jobs[id];
    return (
      (job?.state === "copying" && job.progress && job.progress.done < job.progress.total) ||
      job?.state === "failed" ||
      job?.state === "stuck"
    );
  });
  const job = shown && jobs[shown.id];
  if (!shown || !job || pathname === shown.href) return null;
  const { progress } = job;
  return (
    <Link className="mus-adding" href={shown.href}>
      <Share2 size={16} aria-hidden="true" />
      <span>
        {job.state === "copying"
          ? `Copying “${shown.name}” to share: ${progress?.done} of ${progress?.total}`
          : `Sharing “${shown.name}” needs your attention`}
      </span>
      {job.state === "copying" && progress && (
        <Progress value={progress.done} max={progress.total} aria-hidden="true" />
      )}
    </Link>
  );
}
