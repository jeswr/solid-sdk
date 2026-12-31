// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
"use client";
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@jeswr/suite-ui";
import { useId, useState } from "react";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import type { Room } from "../lib/client";
import { MAX_ROOM_NAME } from "../lib/model";
import { SOLID_OS_SWITCHES, type SolidOsChanges } from "../lib/model/solid-os-settings";
import { useChat, useChatActions, useRooms } from "../state/chat-context";

const label = {
  colorizeByAuthor: "Colours by author",
  expandImagesInline: "Show linked pictures",
  newestFirst: "Newest first",
  shiftEnterSendsMessage: "Send with Shift and Enter",
  authorDateOnLeft: "Author and date on the left",
  showDeletedMessages: "Show gaps for deleted messages",
};
const heightLabel = "Picture height in lines";

/** SolidOS defaults. Personal choices in either app stay separate. */
export function SolidOsSettings({ room }: { room: Room }) {
  const { session } = useChat();
  const rooms = useRooms();
  const actions = useChatActions();
  const { disabled, reason } = useNeedsConnection();
  const id = useId();
  const [changes, setChanges] = useState<SolidOsChanges>({});
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const owner =
    !room.remote &&
    room.creator === session.webId &&
    rooms.data?.some((item) => item.url === room.url);
  const shared = room.sharedSettings;
  const clear = () => {
    setChanges({});
    setFailed(false);
  };
  if (!owner && !Object.keys(shared ?? {}).length) return null;
  return (
    <details className="chat-solid-os-settings">
      <summary>SolidOS settings</summary>
      <p className="chat-hint">
        These are shared defaults. Personal choices in SolidOS take priority.
      </p>
      {owner ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSaving(true);
            setFailed(false);
            void actions.setSolidOsDetails(room.url, changes).then(
              () => {
                clear();
                setSaving(false);
                toast.success("Shared settings saved");
              },
              () => {
                setFailed(true);
                setSaving(false);
              },
            );
          }}
        >
          <Label htmlFor={`${id}-title`}>Room name</Label>
          <Input
            id={`${id}-title`}
            name="title"
            dir="auto"
            maxLength={MAX_ROOM_NAME}
            value={changes.name ?? room.name}
            disabled={saving}
            onChange={(event) => setChanges({ ...changes, name: event.target.value })}
          />
          {SOLID_OS_SWITCHES.map((key) => {
            const value = key in changes ? changes[key] : shared?.[key];
            return (
              <div key={key}>
                <Label htmlFor={`${id}-${key}`}>{label[key]}</Label>
                <Select
                  value={value == null ? "default" : value ? "on" : "off"}
                  disabled={saving}
                  onValueChange={(next) =>
                    setChanges({ ...changes, [key]: next === "default" ? null : next === "on" })
                  }
                >
                  <SelectTrigger id={`${id}-${key}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default</SelectItem>
                    <SelectItem value="on">On</SelectItem>
                    <SelectItem value="off">Off</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            );
          })}
          {changes.expandImagesInline && (
            <p className="chat-hint">Showing linked pictures can contact other sites.</p>
          )}
          <Label htmlFor={`${id}-height`}>{heightLabel}</Label>
          <Input
            id={`${id}-height`}
            type="number"
            min={1}
            step={1}
            placeholder="Default"
            disabled={saving}
            value={
              ("inlineImageHeightEms" in changes ? changes : shared)?.inlineImageHeightEms ?? ""
            }
            onChange={(event) =>
              setChanges({
                ...changes,
                inlineImageHeightEms: event.target.value ? Number(event.target.value) : null,
              })
            }
          />
          {failed && <p role="alert">Couldn’t save the settings. Check the room and try again.</p>}
          {disabled && <p className="chat-hint">{reason}</p>}
          <div className="chat-about-actions">
            <Button
              type="submit"
              size="sm"
              disabled={
                saving || disabled || !Object.keys(changes).length || changes.name?.trim() === ""
              }
            >
              {saving ? "Saving…" : "Save shared settings"}
            </Button>
            <Button size="sm" type="button" variant="outline" disabled={saving} onClick={clear}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <ul>
          {SOLID_OS_SWITCHES.map(
            (key) =>
              shared?.[key] !== undefined && (
                <li key={key}>
                  {label[key]} · {shared[key] ? "On" : "Off"}
                </li>
              ),
          )}
          {shared?.inlineImageHeightEms && (
            <li>
              {heightLabel} · {shared.inlineImageHeightEms}
            </li>
          )}
        </ul>
      )}
    </details>
  );
}
