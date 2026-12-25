// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { Link2 } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { formatDateTime } from "@/lib/dates";
import { formerAttachment, type Message, ownAttachment, type Room } from "../lib/client";
import { attachmentKind, attachmentLinks, messageLinks, shortWhen } from "../lib/text";
import { useAsync, useChat } from "../state/chat-context";
import { rememberedAnswers, subscribeRemembered } from "../state/remembered";
import { FileRow } from "./attachments";
import { PersonName } from "./chat-app";
import { DeleteFile } from "./members";
import { type PictureItem, PictureTile, PictureViewer, VideoTile } from "./pictures";

interface Shared {
  url: string;
  author: string | undefined;
  at: string | undefined;
  /** When the pod says a file was last changed. */
  modified?: string | undefined;
}
/**
 * Newest first. Files of one message go by when each was uploaded, as they do before the message
 * is read: the pictures then keep their places as someone reaches for one.
 */
const newest = (a: Shared, b: Shared) =>
  (b.at ?? "").localeCompare(a.at ?? "") ||
  (b.modified ?? "").localeCompare(a.modified ?? "") ||
  a.url.localeCompare(b.url);

/** The messages the conversation has on screen, as it last read them. */
function useLoadedMessages(url: string): readonly Message[] | undefined {
  const { client } = useChat();
  const read = () =>
    (rememberedAnswers(client).get(`messages ${url}`) as { messages: Message[] } | undefined)
      ?.messages;
  return useSyncExternalStore(subscribeRemembered, read, () => undefined);
}

/**
 * What people shared in a conversation, for its details: photos and videos, files, and the links
 * in the messages read so far, newest first. Who sent a file, and when, come from the message it
 * is in, or else from the folder it is in and what the pod says.
 */
export function SharedMedia({
  url,
  room,
  failure,
  messages: given,
}: {
  url: string;
  /** Undefined while it is being read. */
  room: Room | undefined;
  /** What to show when the pod does not give the list of files. */
  failure: (error: unknown, retry: () => void) => ReactNode;
  /** The messages on screen, where they are at hand; otherwise the ones Chat last read. */
  messages?: readonly Message[] | undefined;
}) {
  const { client, blocked } = useChat();
  const files = useAsync(useCallback(() => client.roomFiles(url), [client, url]));
  const loaded = useLoadedMessages(url);
  const messages = given ?? loaded;
  const found = useMemo(() => {
    const sent = new Map<string, Message>();
    const links = new Map<string, Shared>();
    for (const message of messages ?? []) {
      if (message.deleted || (message.author !== undefined && blocked.ids.has(message.author)))
        continue;
      const { author, published: at } = message;
      for (const file of attachmentLinks(message.content, url))
        if (!sent.has(file)) sent.set(file, message);
      // Shared again counts as new.
      for (const link of messageLinks(message.content, url))
        links.set(link, { url: link, author, at });
    }
    const folders = [...(room?.memberContainers ?? []), ...(room?.formerContainers ?? [])];
    const someoneBlocked = !!room?.members.some((member) => blocked.ids.has(member));
    let unsure = 0;
    const shared = (files.data ?? []).flatMap(({ url: file, modified }): Shared[] => {
      const message = sent.get(file);
      const author =
        folders.find((folder) => file.startsWith(folder.url))?.owner ?? message?.author;
      if (author !== undefined && blocked.ids.has(author)) return [];
      // It may be from the person who is blocked: nothing says otherwise.
      if (author === undefined && someoneBlocked) {
        unsure++;
        return [];
      }
      return [{ url: file, author, at: message?.published ?? modified, modified }];
    });
    shared.sort(newest);
    const seen = (file: Shared) => ["picture", "video"].includes(attachmentKind(file.url));
    return {
      pictures: shared.filter(seen),
      files: shared.filter((file) => !seen(file)),
      links: [...links.values()].sort(newest),
      unsure,
    };
  }, [messages, files.data, room, url, blocked.ids]);
  if (files.status === "error" && files.data === undefined)
    return (
      <>
        <h3>Files</h3>
        {failure(files.error, files.retry)}
      </>
    );
  if (files.status === "loading" && !files.data)
    return (
      <>
        <h3>Files</h3>
        <LoadingSkeleton preset="list" count={2} />
      </>
    );
  return (
    <>
      {found.pictures.length > 0 && <SharedPictures pictures={found.pictures} room={room} />}
      {(found.files.length > 0 || !found.pictures.length) && <h3>Files</h3>}
      {found.files.length > 0 ? (
        <Some items={found.files} first={5} label="files">
          {(shown) => (
            <ul>
              {shown.map((file) => (
                <li key={file.url}>
                  <div className="chat-shared-item">
                    <FileRow url={file.url} />
                    <Sent {...file} />
                  </div>
                  <RemoveShared room={room} file={file.url} />
                </li>
              ))}
            </ul>
          )}
        </Some>
      ) : (
        !found.pictures.length && <p>No files in this room.</p>
      )}
      {found.unsure > 0 && (
        <p className="chat-hint">
          {found.unsure === 1 ? "1 file is" : `${found.unsure} files are`} left out: you blocked
          someone here, and nothing says who sent {found.unsure === 1 ? "it" : "them"}.
        </p>
      )}
      {found.links.length > 0 && (
        <>
          <h3>Links</h3>
          <Some items={found.links} first={5} label="links">
            {(shown) => (
              <ul>
                {shown.map((link) => (
                  <li key={link.url}>
                    <div className="chat-shared-item">
                      <a
                        className="chat-file"
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                      >
                        <Link2 size={18} aria-hidden="true" />
                        <span className="chat-file-name">
                          {link.url.replace(/^https?:\/\//, "")}
                        </span>
                      </a>
                      <Sent {...link} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Some>
        </>
      )}
    </>
  );
}

function SharedPictures({ pictures, room }: { pictures: Shared[]; room: Room | undefined }) {
  const [open, setOpen] = useState<{ start: number; from: HTMLElement }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const items = useMemo(
    (): PictureItem[] =>
      pictures.map((file) => ({
        url: file.url,
        video: attachmentKind(file.url) === "video",
        about: <Sent {...file} full />,
      })),
    [pictures],
  );
  return (
    <>
      <h3 ref={heading} tabIndex={-1}>
        Photos and videos
      </h3>
      <Some items={pictures} first={9} label="photos and videos">
        {(shown) => (
          <ul className="chat-shared-pictures">
            {shown.map(({ url }, start) => (
              <li key={url}>
                {attachmentKind(url) === "video" ? (
                  <VideoTile url={url} onOpen={(from) => setOpen({ start, from })} />
                ) : (
                  <PictureTile url={url} onOpen={(from) => setOpen({ start, from })} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Some>
      {open && (
        <PictureViewer
          items={items}
          start={open.start}
          onClose={() => setOpen(undefined)}
          returnTo={() => (open.from.isConnected ? open.from : heading.current)}
          actions={({ url }) => <RemoveShared room={room} file={url} />}
        />
      )}
    </>
  );
}
/** Delete, for the reader's own file, or one of somebody who has left a room of theirs. */
function RemoveShared({ room, file }: { room: Room | undefined; file: string }) {
  const { session } = useChat();
  if (!room) return null;
  if (ownAttachment(room, session.webId, file)) return <DeleteFile room={room} file={file} />;
  return formerAttachment(room, session.webId, file) ? (
    <DeleteFile room={room} file={file} moderate />
  ) : null;
}
function Sent({ author, at, full = false }: Shared & { full?: boolean }) {
  const { session } = useChat();
  const time = new Date(at ?? NaN);
  const dated = !Number.isNaN(time.getTime());
  if (author === undefined && !dated) return null;
  return (
    <span className="chat-hint chat-shared-by">
      {author !== undefined && (author === session.webId ? "You" : <PersonName webId={author} />)}
      {author !== undefined && dated && " · "}
      {dated && (
        <time dateTime={at}>{full ? formatDateTime(time) : shortWhen(time, new Date())}</time>
      )}
    </span>
  );
}
/** The first few of a list, and a button for more of it. */
function Some<T>({
  items,
  first,
  label,
  children,
}: {
  items: readonly T[];
  first: number;
  /** What they are, for the button's name. */
  label: string;
  children: (shown: readonly T[]) => ReactNode;
}) {
  const [count, setCount] = useState(first);
  const list = useRef<HTMLDivElement>(null);
  const all = count >= items.length;
  const pressed = useRef(false);
  useEffect(() => {
    // The button has done its work and is gone: stay with what it brought.
    if (all && pressed.current) list.current?.focus();
    pressed.current = false;
  }, [all]);
  return (
    <>
      <div ref={list} tabIndex={-1} className="chat-shared-list">
        {children(items.slice(0, count))}
      </div>
      {!all && (
        <Button
          size="sm"
          variant="outline"
          aria-label={`Show more ${label}`}
          onClick={() => {
            pressed.current = true;
            setCount(count + 3 * first);
          }}
        >
          Show more
        </Button>
      )}
    </>
  );
}
