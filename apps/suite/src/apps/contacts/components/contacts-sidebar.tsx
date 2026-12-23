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
  Merge,
  Pencil,
  Plus,
  Star,
  Tag,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import {
  useAddressBook,
  useContactMutations,
  useDuplicates,
  useGroups,
  useStarred,
} from "../state/contacts-context";
import { encodeContactRef } from "../state/data";
import { frequentContacts } from "../state/usage";
import { useUsage } from "../state/use-usage";
import { downloadContacts } from "./contact-export";
import { LabelDialog } from "./label-dialog";

const ignoreFailure = () => {}; // The controller reports and reconciles write errors.
const countText = (count: number) => (count === 1 ? "1 contact" : `${count} contacts`);

export function ContactsSidebar() {
  const { book, data } = useAddressBook();
  const groups = useGroups();
  const mutations = useContactMutations();
  const { stars } = useStarred();
  const { usage } = useUsage();
  const duplicates = useDuplicates().groups.length;
  const pathname = usePathname().replace(/\/+$/, "");
  const router = useRouter();
  /** The label being named; a new one has no identifier. */
  const [editing, setEditing] = useState<{ id?: string; name: string }>();
  const [deleting, setDeleting] = useState<{ id: string; name: string; href: string }>();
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
        {link(
          "/contacts/starred",
          "Starred",
          <Star size={18} aria-hidden="true" />,
          data.people.filter((p) => stars.has(`${p.url}#this`)).length,
        )}
        {link(
          "/contacts/frequent",
          "Frequently contacted",
          <History size={18} aria-hidden="true" />,
          frequentContacts(
            data.people.map((p) => ({ id: `${p.url}#this` })),
            usage,
          ).length,
        )}
      </nav>
      <div>
        <div className="con-label-heading">
          <h2>Labels</h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={!book}
            onClick={() => setEditing({ name: "" })}
          >
            <Plus size={16} aria-hidden="true" />
            New label
          </Button>
        </div>
        <nav aria-label="Labels">
          {groups.map((group) => {
            const id = `${group.url}#this`;
            const href = `/contacts/label/${book ? encodeContactRef(book.url, id) : ""}`;
            return (
              <div className="con-label-row" key={id}>
                {link(
                  href,
                  group.data.name,
                  <Tag size={18} aria-hidden="true" />,
                  data.people.filter((p) => group.data.members?.includes(`${p.url}#this`)).length,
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
          onClick={() => downloadContacts(data.people.map((person) => person.data))}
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
      {editing && (
        <LabelDialog
          title={editing.id ? "Rename label" : "New label"}
          initial={editing.name}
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
              const members = data.people.filter((p) =>
                groups
                  .find((group) => `${group.url}#this` === deleting?.id)
                  ?.data.members?.includes(`${p.url}#this`),
              ).length;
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
