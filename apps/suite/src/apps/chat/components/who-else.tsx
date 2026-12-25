// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import Link from "next/link";
import { useCallback, useState } from "react";
import { appFolder } from "@/lib/app-folder";
import { ChatModelError } from "../lib/model";
import { personLabel } from "../lib/text";
import { closableFolders, describeOpenings, namePeople } from "../lib/text/openings";
import { useAccessMark, useChat, useChatActions } from "../state/chat-context";
import { contactName } from "../state/contacts";

/** Says who else can open which folder, from a failed change to a room, mid-sentence. */
export type DescribeOpenings = (failure: unknown) => string;
export function useWhoElse(): DescribeOpenings {
  const { client } = useChat();
  return useCallback(
    (failure) =>
      (failure instanceof ChatModelError &&
        describeOpenings(
          failure.openings ?? [],
          client.storageUrl,
          (webId) => contactName(client, webId) ?? client.knownName(webId) ?? personLabel(webId),
        )) ||
      "a folder it is in is shared",
    [client],
  );
}
export const isFolderShared = (failure: unknown): failure is ChatModelError =>
  failure instanceof ChatModelError && failure.code === "folder-shared";

/**
 * A question a dialog asks before it lets anyone into a conversation: others could read it too,
 * because of a folder it is or would be in. `close` makes that folder the owner's alone; it is
 * missing where Chat shouldn't, as for the whole pod.
 */
export function useSharedFolder(failure: unknown) {
  const { client, session } = useChat();
  if (!isFolderShared(failure)) return undefined;
  const folders = closableFolders(failure.openings ?? [], client.storageUrl);
  if (!folders.length) return {};
  return { close: () => appFolder(session, "chat").seal(folders) };
}
export function SharedFolderNotice({ failure, again }: { failure: unknown; again: boolean }) {
  const whoElse = useWhoElse();
  const closable = useSharedFolder(failure)?.close !== undefined;
  return (
    <div role="alert">
      <p>
        {again && "That didn't make it private. "}
        Other people could read this conversation: {whoElse(failure)}.
      </p>
      {closable && !again ? (
        <p className="chat-hint">
          Make it private to go on. Then only you can open it, and people in your conversations can
          still open those.
        </p>
      ) : (
        <p className="chat-hint">
          Change who can open it in <Link href="/permissions">Permissions</Link>, then try again.
        </p>
      )}
    </div>
  );
}

/** The people a member list has whom its owner never let in, from a failed check or change. */
export const listedByOthers = (failure: unknown): readonly string[] =>
  failure instanceof ChatModelError && failure.code === "list-changed"
    ? (failure.people ?? [])
    : [];
/** Says who they are: "Dan Reed is on the member list, but you didn't add them." */
export function useListedByOthers(): (people: readonly string[]) => string {
  const { client } = useChat();
  return useCallback(
    (people) =>
      `${namePeople(people, (webId) => contactName(client, webId) ?? client.knownName(webId) ?? webId)} ${people.length === 1 ? "is" : "are"} on the member list, but you didn't add them.`,
    [client],
  );
}
/** What checking a room's access against its member list found, in words. */
export function checkFailure(failure: unknown, whoElse: DescribeOpenings): string {
  if (listedByOthers(failure).length)
    return "Someone you didn't add is on the member list. Press Check access in the conversation to see who.";
  return failure instanceof ChatModelError && failure.code === "access-elsewhere"
    ? `Access matches the member list, but someone who isn't on it can still get in: ${whoElse(failure)}. Change that in Permissions, then check again.`
    : "Couldn't confirm who has access to this room. Check access to match it to the member list.";
}
/** In a room whose access is not settled: says so, and offers the check. */
export function AccessCheck({ url }: { url: string }) {
  const mark = useAccessMark(url);
  const actions = useChatActions();
  const whoElse = useWhoElse();
  const [checking, setChecking] = useState(false);
  const [found, setFound] = useState("");
  const [strangers, setStrangers] = useState<readonly string[]>([]);
  const listed = useListedByOthers();
  if (!mark) return null;
  const run = (work: () => Promise<unknown>) => {
    setChecking(true);
    void work()
      .then(
        () => {
          setStrangers([]);
          setFound("");
          toast.success("Access now matches the member list");
        },
        (failure: unknown) => {
          setStrangers(listedByOthers(failure));
          setFound(checkFailure(failure, whoElse));
        },
      )
      .finally(() => setChecking(false));
  };
  if (strangers.length)
    return (
      <div className="chat-access-check">
        <p role="alert">{listed(strangers)} They can't read this room.</p>
        <Button
          variant="outline"
          size="sm"
          disabled={checking}
          onClick={() =>
            run(async () => {
              await actions.removeMembers(url, strangers);
              // That settles only who was taken off: the rest is checked before saying so.
              await actions.repairAccess(url);
            })
          }
        >
          Take off the list
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={checking}
          onClick={() => run(() => actions.repairAccess(url, strangers))}
        >
          Let in
        </Button>
      </div>
    );
  return (
    <div className="chat-access-check">
      <p role="status">
        {found ||
          (mark === "elsewhere"
            ? "Someone who isn't a member may still be able to open this room."
            : "Couldn't confirm who has access to this room.")}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={checking}
        onClick={() => run(() => actions.repairAccess(url))}
      >
        {checking ? "Checking…" : "Check access"}
      </Button>
    </div>
  );
}
