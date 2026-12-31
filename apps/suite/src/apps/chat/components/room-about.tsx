// AUTHORED-BY Claude Opus 5.6
"use client";
/** What a conversation is: its name, what it is about, and who made it, at the top of its details. */
import { Button, IconButton, Input, Label, Textarea, toast } from "@jeswr/suite-ui";
import { Pencil } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { RequiresOnline, useNeedsConnection } from "@/shell/sync/requires-online";
import { classifyChatError, type Room } from "../lib/client";
import { MAX_ROOM_DESCRIPTION, MAX_ROOM_NAME } from "../lib/model";
import { useChat, useChatActions } from "../state/chat-context";
import { RoomAvatar } from "./avatar";
import { PersonName, RoomName } from "./chat-app";
import { SolidOsSettings } from "./solid-os-settings";
import "./chat-list.css";

/** Whether `actor` may change what the room says of itself: its creator, in their own pod. */
export const canDescribeRoom = (room: Room, actor: string): boolean =>
  !room.remote && !room.solidOs && !room.isDirect && room.creator === actor;

function AboutForm({
  room,
  onClose,
  onSaved,
}: {
  room: Room;
  onClose: () => void;
  onSaved: (room: Room) => void;
}) {
  const actions = useChatActions();
  const { disabled: offline, reason } = useNeedsConnection();
  const [name, setName] = useState(room.name);
  const [description, setDescription] = useState(room.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => field.current?.select(), []);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        // Only what was changed: something changed elsewhere meanwhile is kept.
        const about = {
          ...(name.trim() !== room.name && { name: name.trim() }),
          ...(description.trim() !== (room.description ?? "") && {
            description: description.trim(),
          }),
        };
        if (!Object.keys(about).length) return onClose();
        setSaving(true);
        setError("");
        void actions.describeRoom(room.url, about).then(
          (saved) => {
            toast.success("Room details saved");
            onSaved(saved);
          },
          (failure: unknown) => {
            setSaving(false);
            setError(
              classifyChatError(failure) === "unreachable"
                ? "Couldn't reach your storage. Check your connection and try again."
                : "Couldn't save the room's details. Try again.",
            );
          },
        );
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || saving) return;
        // Leaves the form, not the panel around it.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <Label htmlFor={`${id}-name`}>Room name</Label>
      <Input
        dir="auto"
        ref={field}
        id={`${id}-name`}
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={MAX_ROOM_NAME}
        required
      />
      <Label htmlFor={`${id}-about`}>Description (optional)</Label>
      <Textarea
        dir="auto"
        id={`${id}-about`}
        rows={3}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        maxLength={MAX_ROOM_DESCRIPTION}
        placeholder="What this room is for"
      />
      <p className="chat-hint">Everyone in the room sees these.</p>
      {error && <p role="alert">{error}</p>}
      {offline && <p className="chat-hint">{reason}</p>}
      <div className="chat-about-actions">
        <Button type="submit" size="sm" disabled={saving || offline || !name.trim()}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function RoomAbout({ room: read }: { room: Room }) {
  const { session } = useChat();
  // What was just saved shows at once, until the room has been read again.
  const [saved, setSaved] = useState<{ over: Room; room: Room }>();
  const room = saved && saved.over === read ? saved.room : read;
  const [editing, setEditing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (editing || !returning.current) return;
    returning.current = false;
    opener.current?.focus();
  }, [editing]);
  const close = () => {
    returning.current = true;
    setEditing(false);
  };
  const mine = canDescribeRoom(room, session.webId);
  const made = room.created && !Number.isNaN(Date.parse(room.created)) && new Date(room.created);
  const people = room.members.length;
  return (
    <section className="chat-about" aria-label="About this conversation">
      {editing && mine ? (
        <AboutForm
          room={room}
          onClose={close}
          onSaved={(next) => {
            setSaved({ over: read, room: next });
            close();
          }}
        />
      ) : (
        <>
          <div className="chat-about-name">
            <RoomAvatar room={room} />
            <strong dir="auto">
              <RoomName room={room} />
            </strong>
            {mine && (
              <RequiresOnline>
                <IconButton
                  ref={opener}
                  label="Edit name and description"
                  variant="ghost"
                  onClick={() => setEditing(true)}
                >
                  <Pencil size={16} aria-hidden="true" />
                </IconButton>
              </RequiresOnline>
            )}
          </div>
          {room.description ? (
            <p className="chat-about-text" dir="auto">
              {room.description}
            </p>
          ) : (
            mine && (
              <RequiresOnline>
                <Button variant="link" size="sm" onClick={() => setEditing(true)}>
                  Add a description
                </Button>
              </RequiresOnline>
            )
          )}
        </>
      )}
      <p className="chat-hint">
        {room.creator && (
          <>
            {room.isDirect ? "Started by " : "Made by "}
            {room.creator === session.webId ? "you" : <PersonName webId={room.creator} />}
            {made && ` on ${formatDay(made)}`}
          </>
        )}
        {!room.creator && made && `Made on ${formatDay(made)}`}
        {/* SolidOS lists visits, not who has access. */}
        {!room.isDirect && !room.solidOs && (
          <>
            {(room.creator || made) && " · "}
            {people} {people === 1 ? "member" : "members"}
          </>
        )}
      </p>
      {room.solidOs && <SolidOsSettings key={room.url} room={room} />}
    </section>
  );
}
