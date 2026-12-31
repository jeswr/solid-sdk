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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@jeswr/suite-ui";
import {
  Download,
  Ellipsis,
  History,
  Mail,
  Merge,
  Pencil,
  Plus,
  QrCode,
  ScanLine,
  Star,
  Tag,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import type { ContactData, Snapshot } from "../lib/model";
import {
  useAddressBook,
  useContactMutations,
  useDuplicates,
  useGroups,
  useStarred,
} from "../state/contacts-context";
import { composeGroup, encodeContactRef } from "../state/data";
import { frequentContacts } from "../state/usage";
import { useUsage } from "../state/use-usage";
import { downloadContacts } from "./contact-export";
import { ShareMine } from "./contact-share";
import { LabelDialog } from "./label-dialog";

const ignoreFailure = () => {}; // The controller reports and reconciles write errors.
const countText = (count: number) => (count === 1 ? "1 contact" : `${count} contacts`);

/** Emails everyone with a label. Rendered only while its menu is open. */
function EmailLabel({ people }: { people: readonly Snapshot<ContactData>[] }) {
  const { href, without, tooMany } = composeGroup(people);
  const text = tooMany
    ? "Too many to email at once"
    : !href
      ? "No email addresses"
      : without
        ? `Email everyone (${without} without an address)`
        : "Email everyone";
  return (
    <DropdownMenuItem disabled={!href} asChild={href !== undefined}>
      {href ? (
        <Link href={href} prefetch={false}>
          <Mail aria-hidden="true" />
          {text}
        </Link>
      ) : (
        <>
          <Mail aria-hidden="true" />
          {text}
        </>
      )}
    </DropdownMenuItem>
  );
}

export function ContactsSidebar() {
  const { bookUrl, status, data, allGroups, canSelectBook, selectBook } = useAddressBook();
  const groups = useGroups();
  const mutations = useContactMutations();
  const { stars } = useStarred();
  const { usage } = useUsage();
  const duplicates = useDuplicates().groups.length;
  const pathname = usePathname().replace(/\/+$/, "");
  const router = useRouter();
  /** The label being named; a new one has no identifier. */
  const [editing, setEditing] = useState<{ id?: string; name: string }>();
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState<{ id: string; name: string; href: string }>();
  // How many of the listed contacts each view holds, counted once per change to the contacts.
  const ids = useMemo(() => new Set(data.people.map((p) => `${p.url}#this`)), [data.people]);
  const labelled = useMemo(
    () =>
      new Map(
        groups.map((group) => [
          `${group.url}#this`,
          (group.data.members ?? []).filter((member) => ids.has(member)).length,
        ]),
      ),
    [groups, ids],
  );
  const starred = useMemo(() => [...stars].filter((id) => ids.has(id)).length, [stars, ids]);
  const frequent = useMemo(
    () =>
      frequentContacts(
        [...ids].map((id) => ({ id })),
        usage,
      ).length,
    [ids, usage],
  );
  // A zero says nothing worth reading, so only views that hold something have a count.
  const link = (href: string, label: string, icon: ReactNode, count = 0) => (
    <Link
      className="con-nav-link"
      href={href}
      aria-current={pathname === href ? "page" : undefined}
    >
      {icon}
      <span>{label}</span>
      {count > 0 && <span className="con-count">{count}</span>}
    </Link>
  );
  return (
    <div className="con-sidebar">
      {pathname === "/contacts" && data.books && data.books.length > 1 && (
        <select
          className="con-select"
          aria-label="Address book"
          disabled={!canSelectBook}
          value={bookUrl}
          onChange={(event) => void selectBook(event.target.value)}
        >
          {data.books.map(({ url, title }) => (
            <option key={url} value={url}>
              {title}
            </option>
          ))}
        </select>
      )}
      <Button asChild>
        <Link href="/contacts/new">
          <Plus size={18} aria-hidden="true" />
          New contact
        </Link>
      </Button>
      <nav aria-label="Contact views">
        {link(
          "/contacts",
          "All contacts",
          <Users size={18} aria-hidden="true" />,
          data.people.length,
        )}
        {link("/contacts/starred", "Starred", <Star size={18} aria-hidden="true" />, starred)}
        {link(
          "/contacts/frequent",
          "Frequently contacted",
          <History size={18} aria-hidden="true" />,
          frequent,
        )}
      </nav>
      <div>
        <div className="con-label-heading">
          <h2>Labels</h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={status !== "ready"}
            onClick={() => setEditing({ name: "" })}
          >
            <Plus size={16} aria-hidden="true" />
            New label
          </Button>
        </div>
        <nav aria-label="Labels">
          {groups.map((group) => {
            const id = `${group.url}#this`;
            const href = `/contacts/label/${encodeContactRef(bookUrl, id)}`;
            const members = new Set(group.data.members);
            return (
              <div className="con-label-row" key={id}>
                {link(
                  href,
                  group.data.name,
                  <Tag size={18} aria-hidden="true" />,
                  labelled.get(id),
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="con-icon"
                      aria-label={`Manage ${group.data.name}`}
                    >
                      <Ellipsis size={16} aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <EmailLabel
                      people={data.people.filter((person) => members.has(`${person.url}#this`))}
                    />
                    <DropdownMenuItem onSelect={() => setEditing({ id, name: group.data.name })}>
                      <Pencil aria-hidden="true" />
                      Rename label
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => setDeleting({ id, name: group.data.name, href })}
                    >
                      <Trash2 aria-hidden="true" />
                      Delete label
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
        </nav>
      </div>
      <nav className="con-sidebar-bottom" aria-label="Address book tools">
        <button type="button" className="con-nav-link" onClick={() => setSharing(true)}>
          <QrCode size={18} aria-hidden="true" />
          <span>My QR code</span>
        </button>
        {link("/contacts/scan", "Scan a code", <ScanLine size={18} aria-hidden="true" />)}
        {link(
          "/contacts/duplicates",
          "Merge duplicates",
          <Merge size={18} aria-hidden="true" />,
          duplicates,
        )}
        {link("/contacts/import", "Import", <Upload size={18} aria-hidden="true" />)}
        <button
          type="button"
          className="con-nav-link"
          disabled={!data.people.length}
          onClick={() => downloadContacts(data.people, allGroups)}
        >
          <Download size={18} aria-hidden="true" />
          <span>Export all (.vcf)</span>
        </button>
        {link(
          "/contacts/trash",
          "Trash",
          <Trash2 size={18} aria-hidden="true" />,
          data.trash.length,
        )}
      </nav>
      {sharing && (
        <ShareMine
          people={data.people}
          loading={status === "loading"}
          onClose={() => setSharing(false)}
        />
      )}
      {editing && (
        <LabelDialog
          title={editing.id ? "Rename label" : "New label"}
          initial={editing.name}
          taken={groups
            .filter((group) => `${group.url}#this` !== editing.id)
            .map((group) => group.data.name)}
          onClose={() => setEditing(undefined)}
          onSave={(name) =>
            void (
              editing.id ? mutations.renameLabel(editing.id, name) : mutations.createLabel(name)
            ).catch(ignoreFailure)
          }
        />
      )}
      <AlertDialog
        open={deleting !== undefined}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>Delete the label {deleting?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {(() => {
              const members = labelled.get(deleting?.id ?? "") ?? 0;
              return members
                ? `It comes off ${countText(members)}. The contacts themselves are kept.`
                : "No contacts have it.";
            })()}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!deleting) return;
                if (pathname === deleting.href) router.push("/contacts");
                void mutations.deleteLabel(deleting.id).catch(ignoreFailure);
              }}
            >
              Delete label
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
