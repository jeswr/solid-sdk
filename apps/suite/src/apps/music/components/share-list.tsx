// AUTHORED-BY Claude Opus 5.6
"use client";
/** Choosing who can open a playlist or album, in the suite's own share dialog. */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  formatBytes,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { useBackLayer } from "@/shell/lib/back-layer";
import { ShareDialog, wacShareCapabilities } from "@/shell/share";
import { VerifiedWacSharingAdapter } from "@/shell/share/verified-wac-adapter";
import { audienceOf, canTell, tellPeople } from "../lib/shared/access";
import { sharedHref } from "../lib/shared/address";
import { filesOf } from "../lib/shared/list";
import { copySize } from "../lib/shared/wanted";
import { songs } from "../lib/words";
import { type ShareTarget, useShared, useSharing } from "../state/sharing-context";
import { problemOf } from "./sharing-status";

class ListSharingAdapter extends VerifiedWacSharingAdapter {
  constructor(
    private readonly teller: PodSession,
    private readonly name: string,
  ) {
    super(teller);
  }
  async notify(url: string, people: string[], message?: string): Promise<void> {
    await tellPeople(this.teller, { url, name: this.name }, people, message);
  }
}

export function ShareList({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const state = usePodSessionState();
  return state.status === "ready" ? (
    <Prepared session={state.session} target={target} onClose={onClose} />
  ) : null;
}

type Props = { session: PodSession; target: ShareTarget; onClose: () => void };
/** The folder comes first, closed to everyone else, so that there is something to give access to. */
function Prepared({ session, target, onClose }: Props) {
  const { keeper } = useSharing();
  const [attempt, setAttempt] = useState(0);
  const [folder, setFolder] = useState<string>();
  const [error, setError] = useState<unknown>();
  useEffect(() => keeper.manage(target.id), [keeper, target.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another attempt prepares it again
  useEffect(() => {
    let live = true;
    setError(undefined);
    keeper.prepare(target.id).then(
      (url) => live && setFolder(url),
      (cause: unknown) => live && setError(cause ?? new Error("Unavailable")),
    );
    return () => {
      live = false;
    };
  }, [keeper, target.id, attempt]);
  useBackLayer(!folder, onClose);
  if (folder)
    return <Sharing session={session} target={target} folder={folder} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="mus-dialog">
        <DialogHeader>
          <DialogTitle>Share {target.name}</DialogTitle>
          <DialogDescription>
            {error ? "Nothing has been shared." : `Getting this ${target.kind} ready to share…`}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <>
            <p role="alert">{problemOf(error)}</p>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Button onClick={() => setAttempt((now) => now + 1)}>Try again</Button>
            </DialogFooter>
          </>
        ) : (
          <LoadingSkeleton label="Getting ready" preset="list" />
        )}
      </DialogContent>
    </Dialog>
  );
}

interface Amount {
  readonly songs: number;
  readonly unplayable: number;
  readonly size?: { bytes: number; unknown: number };
}
/** How much sharing this list copies. */
function useAmount(session: PodSession, id: string): Amount | undefined {
  const { keeper } = useSharing();
  const [amount, setAmount] = useState<Amount>();
  useEffect(() => {
    const stop = new AbortController();
    void keeper
      .wanted(id)
      .then(async (wanted) => {
        if (!wanted || stop.signal.aborted) return;
        const counts = { songs: wanted.list.songs.length, unplayable: wanted.unplayable };
        setAmount(counts);
        const files = filesOf(wanted.list);
        const size = await copySize(session.fetch, session.storageUrl, files, stop.signal);
        setAmount({ ...counts, size });
      })
      .catch(() => {
        // The number of songs is shown without their size.
      });
    return () => stop.abort();
  }, [keeper, session, id]);
  return amount;
}

function Sharing({ session, target, folder, onClose }: Props & { folder: string }) {
  const { keeper, changed } = useSharing();
  const { link } = useShared(target.id);
  const amount = useAmount(session, target.id);
  const tells = canTell(session);
  const adapter = useMemo(
    () => new ListSharingAdapter(session, target.name),
    [session, target.name],
  );
  const caps = useMemo(() => ({ ...wacShareCapabilities, notifyAgents: tells }), [tells]);
  const touched = useRef(false);
  /** Copies are only made once someone can open them, and don't stay when nobody can any more. */
  const settle = async (closing: boolean) => {
    const { toast } = await import("@jeswr/suite-ui");
    let access: string | undefined;
    try {
      access = await audienceOf(
        new VerifiedWacSharingAdapter(session),
        folder,
        session.webId,
        AbortSignal.timeout(30_000),
      );
    } catch {
      // Neither shared nor ended: both would be a guess. It is asked again when Music next opens.
      if (closing)
        toast.error(`Couldn’t check who can open “${target.name}”.`, {
          description: "Nothing about its sharing was changed after your last choice.",
          action: { label: "Check again", onClick: () => run(true) },
        });
      return;
    }
    if (access) await keeper.start(target.id);
    else if (closing && link?.active) await keeper.end(target.id, target.name);
    changed();
  };
  const run = (closing: boolean) =>
    void settle(closing).catch(async (error: unknown) => {
      const { toast } = await import("@jeswr/suite-ui");
      toast.error(problemOf(error));
    });
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (open) return;
        onClose();
        if (touched.current) run(true);
      }}
      url={folder}
      name={target.name}
      kind="folder"
      adapter={adapter}
      caps={caps}
      roles={["viewer"]}
      selfWebId={session.webId}
      suiteHref={new URL(sharedHref(folder), window.location.href).href}
      groupSession={session}
      onSaved={() => {
        touched.current = true;
        run(false);
      }}
      notice={
        <Notice target={target} amount={amount} shared={Boolean(link?.active)} tells={tells} />
      }
    />
  );
}
function Notice({
  target,
  amount,
  shared,
  tells,
}: {
  target: ShareTarget;
  amount: Amount | undefined;
  shared: boolean;
  tells: boolean;
}) {
  const { size } = amount ?? {};
  const much = size?.bytes ? ` (${size.unknown ? "at least " : ""}${formatBytes(size.bytes)})` : "";
  return (
    <ul className="mus-share-notice">
      {!tells && <li>They aren’t told, so send them the link. It opens in Solid Suite.</li>}
      {!amount ? (
        <li>Counting the songs…</li>
      ) : amount.songs ? (
        <li>
          {shared
            ? `They play copies of ${songs(amount.songs)}${much}.`
            : `They get copies of ${songs(amount.songs)}${much} to play, kept in your pod.`}{" "}
          The rest of your library stays private.
        </li>
      ) : (
        <li>There are no songs to share in this {target.kind} yet.</li>
      )}
      {amount && amount.unplayable > 0 && (
        <li>
          {amount.unplayable === 1
            ? "1 song has no audio file in your library, so it isn’t shared."
            : `${amount.unplayable} songs have no audio file in your library, so they aren’t shared.`}
        </li>
      )}
      <li>Later changes to this {target.kind} reach them too, until you stop sharing it.</li>
    </ul>
  );
}
