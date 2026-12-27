// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { Download, Mail, Merge, MessageCircle, Tag, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { hasApp } from "@/lib/left-out-apps";
import { usePodSessionState } from "@/lib/session/pod-session";
import { sessionToast } from "@/lib/session/session-toast";
import type { ContactData, ContactGroupData, Snapshot } from "../lib/model";
import { useContactMutations } from "../state/contacts-context";
import { chatGroup, composeGroup } from "../state/data";
import { downloadContacts } from "./contact-export";
import { MergeReview, useMerge } from "./contact-merge";
import { LabelDialog } from "./label-dialog";

const ignoreFailure = () => {}; // The controller reports and reconciles write errors.
const countText = (count: number) => (count === 1 ? "1 contact" : `${count} contacts`);
const UNDO = 8000;

/** What can be done to all the selected contacts at once. Labelling and deleting can be undone. */
export function SelectionBar({
  people,
  groups,
  allGroups,
  total,
  onSelectAll,
  onClear,
  onFocusList,
}: {
  people: readonly Snapshot<ContactData>[];
  groups: readonly Snapshot<ContactGroupData>[];
  /** With the label that keeps the stars, for the exported file. */
  allGroups: readonly Snapshot<ContactGroupData>[];
  /** How many contacts the list shows. */
  total: number;
  onSelectAll(): void;
  /** Leaves selection, and moves focus back to the list. */
  onClear(): void;
  /** Moves focus back to the list, for when a dialog held it until now. */
  onFocusList(): void;
}) {
  const mutations = useContactMutations();
  const [confirm, setConfirm] = useState(false);
  const [naming, setNaming] = useState(false);
  const [merging, setMerging] = useState(false);
  const merge = useMerge();
  const labels = useRef<HTMLButtonElement>(null);
  // Once confirmed, the button that opened the dialog is gone with the whole bar.
  const acted = useRef(false);
  const toList = (event: Event) => {
    if (!acted.current) return;
    acted.current = false;
    event.preventDefault();
    onFocusList();
  };
  const remove = useRef<HTMLButtonElement>(null);
  const ids = people.map((person) => `${person.url}#this`);
  const email = composeGroup(people);
  const session = usePodSessionState();
  const notify = sessionToast(session.status === "ready" ? session.session : undefined);
  const chat = hasApp("chat")
    ? chatGroup(people, session.status === "ready" ? session.session.webId : "")
    : undefined;
  // Who a message to all of them would miss.
  const notes = [
    email.tooMany
      ? "Too many to email at once"
      : !email.href
        ? "No email addresses"
        : email.without > 0 && `${email.without} without an email address`,
    chat &&
      (chat.tooMany
        ? "Too many to chat with at once"
        : chat.without === people.length
          ? "No Solid accounts"
          : chat.without > 0 && `${chat.without} without a Solid account`),
  ].filter(Boolean);
  const setLabel = async (label: string, name: string, add: boolean) => {
    const changed = await mutations.setLabels(ids, label, add);
    if (!changed.length) return;
    notify(
      `${add ? "Added" : "Removed"} ${name} ${add ? "to" : "from"} ${countText(changed.length)}`,
      {
        duration: UNDO,
        action: {
          label: "Undo",
          onClick: () => void mutations.setLabels(changed, label, !add).catch(ignoreFailure),
        },
      },
    );
  };
  // Phones show the short form; its name stays the whole of it.
  const groupChat = (
    <span>
      <span className="con-only-roomy">Start a </span>group chat
    </span>
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: A fieldset is for form fields; these are actions.
    <div className="con-selection" role="group" aria-label="Selected contacts">
      <IconButton label="Clear selection" size="icon-sm" variant="ghost" onClick={onClear}>
        <X size={18} aria-hidden="true" />
      </IconButton>
      <span role="status" className="con-selection-count">
        {people.length} selected
      </span>
      {people.length < total && (
        <Button size="sm" variant="ghost" onClick={onSelectAll}>
          Select all {total}
        </Button>
      )}
      {people.length > 0 && notes.length > 0 && (
        <span className="con-selection-note">{notes.join(" · ")}</span>
      )}
      <div className="con-selection-actions">
        {email.href ? (
          <Button size="sm" variant="outline" asChild>
            <Link href={email.href} prefetch={false}>
              <Mail size={16} aria-hidden="true" />
              Email
            </Link>
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled>
            <Mail size={16} aria-hidden="true" />
            Email
          </Button>
        )}
        {chat && (
          <Button size="sm" variant="outline" asChild={!!chat.href} disabled={!chat.href}>
            {chat.href ? (
              <Link href={chat.href} prefetch={false}>
                <MessageCircle size={16} aria-hidden="true" />
                {chat.people === 1 ? "Message" : groupChat}
              </Link>
            ) : (
              <>
                <MessageCircle size={16} aria-hidden="true" />
                {people.length === 1 ? "Message" : groupChat}
              </>
            )}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={labels} size="sm" variant="outline" disabled={!people.length}>
              <Tag size={16} aria-hidden="true" />
              Label
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {groups.map((group) => {
              const having = ids.filter((id) => group.data.members?.includes(id)).length;
              const all = having === ids.length;
              return (
                <DropdownMenuCheckboxItem
                  key={group.url}
                  checked={all ? true : having ? "indeterminate" : false}
                  onCheckedChange={() =>
                    void setLabel(`${group.url}#this`, group.data.name, !all).catch(ignoreFailure)
                  }
                >
                  {group.data.name}
                </DropdownMenuCheckboxItem>
              );
            })}
            {groups.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => setNaming(true)}>New label…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="sm"
          variant="outline"
          disabled={!people.length}
          onClick={() => downloadContacts(people, allGroups)}
        >
          <Download size={16} aria-hidden="true" />
          Export
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={people.length < 2}
          onClick={() => setMerging(true)}
        >
          <Merge size={16} aria-hidden="true" />
          Merge
        </Button>
        <Button
          ref={remove}
          size="sm"
          variant="outline"
          disabled={!people.length}
          onClick={() => setConfirm(true)}
        >
          <Trash2 size={16} aria-hidden="true" />
          Delete
        </Button>
      </div>
      {naming && (
        <LabelDialog
          title="New label"
          onClose={() => setNaming(false)}
          onCloseAutoFocus={(event) => {
            // It was opened from the menu, whose items are gone.
            event.preventDefault();
            labels.current?.focus();
          }}
          onSave={(name) => {
            const known = groups.find(
              (group) => group.data.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
            );
            void (known ? Promise.resolve(`${known.url}#this`) : mutations.createLabel(name))
              .then((label) => setLabel(label, known?.data.name ?? name, true))
              .catch(ignoreFailure);
          }}
        />
      )}
      <Dialog open={merging && people.length > 1} onOpenChange={setMerging}>
        <DialogContent className="con-merge-dialog" onCloseAutoFocus={toList}>
          <DialogTitle>Merge {countText(people.length)}</DialogTitle>
          <DialogDescription>Check that they are all the same person or company.</DialogDescription>
          <MergeReview
            people={people}
            onCancel={() => setMerging(false)}
            onMerge={(primary, others, selection) => {
              acted.current = true;
              setMerging(false);
              onClear();
              void merge(primary, others, selection).catch(ignoreFailure);
            }}
          />
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent onCloseAutoFocus={toList}>
          <AlertDialogTitle>Delete {countText(people.length)}?</AlertDialogTitle>
          <AlertDialogDescription>
            {people.length === 1 ? "It moves" : "They move"} to Trash, where you can restore{" "}
            {people.length === 1 ? "it" : "them"} for 30 days.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                acted.current = true;
                onClear();
                void mutations
                  .deleteMany(ids)
                  .then((tokens) => {
                    const queued = tokens.some((token) => "queued" in token);
                    notify(
                      queued
                        ? `${countText(tokens.length)} will move to Trash once your changes are saved`
                        : `${countText(tokens.length)} moved to Trash`,
                      {
                        duration: UNDO,
                        action: {
                          label: "Undo",
                          onClick: () => void mutations.undoMany(tokens).catch(ignoreFailure),
                        },
                      },
                    );
                  })
                  .catch(ignoreFailure);
              }}
            >
              Delete {countText(people.length)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
