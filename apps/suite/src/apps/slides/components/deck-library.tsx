// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck, StoredDeck } from "@jeswr/solid-slides";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@jeswr/suite-ui";
import { FileDown, MoreHorizontal, Plus, Presentation, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { withdrawAgreement } from "@/lib/other-pods/agreements";
import { forgetOpenedItem, type OpenedItem, readOpenedItems } from "@/lib/other-pods/opened-items";
import { AppHeading } from "@/shell/app-frame";
import { CREATE_PARAM, withoutCreateParam } from "@/shell/lib/registry";
import { useAppSearchItems } from "@/shell/search/search-context";
import { deckHref } from "../lib/deck-link";
import {
  blankDeck,
  type DeckTemplate,
  deckFromTemplate,
  TEMPLATES,
  templateCover,
  UNTITLED,
} from "../lib/templates";
import { whenChanged } from "../lib/when";
import { useSlides } from "../state/slides-context";
import { deleteWithUndo } from "./delete-deck";
import { ImportDialog } from "./import-dialog";
import { SaveState } from "./save-state";
import { ShareDeck } from "./share-deck";
import { SlideCanvas } from "./slide-canvas";
import { useCopyDeck } from "./use-copy-deck";
import { useDeckStars } from "./use-deck-stars";

const nameOf = (deck: Pick<Deck, "name">) => deck.name.trim() || UNTITLED;
const deckText = (deck: Deck) =>
  deck.slides
    .flatMap(({ title, body, secondBody, notes, objects = [] }) => [
      title,
      body,
      secondBody,
      ...objects.map(({ text }) => text),
      notes,
    ])
    .filter(Boolean)
    .join(" · ");
const slideCount = (deck: Deck) =>
  deck.slides.length === 1 ? "1 slide" : `${deck.slides.length} slides`;

function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
function RenameDialog({ item, onClose }: { item: StoredDeck; onClose: () => void }) {
  const { store } = useSlides();
  const id = useId();
  const [name, setName] = useState(item.deck.name);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="sld-rename"
          onSubmit={(event) => {
            event.preventDefault();
            const wanted = name.trim();
            if (wanted && wanted !== item.deck.name)
              store.edit(item.url, { ...item.deck, name: wanted });
            onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename presentation</DialogTitle>
          </DialogHeader>
          <Label htmlFor={id}>Name</Label>
          <Input
            id={id}
            value={name}
            maxLength={200}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setName(event.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function DeckCard({
  item,
  now,
  starred,
  onStar,
  onOpen,
  onRename,
  onShare,
  onDelete,
}: {
  item: StoredDeck;
  now: number;
  starred: boolean;
  onStar: () => void;
  onOpen: (url: string) => void;
  onRename: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const { store, repository } = useSlides();
  const { copying, copy } = useCopyDeck();
  const { url, deck } = item;
  const name = nameOf(deck);
  const cover = deck.slides[0];
  // A dialog opens once the menu has given the focus back, so closing it returns there.
  const later = useRef<(() => void) | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <article className="sld-card" data-deck={url}>
      <div className="sld-card-picture" aria-hidden="true" inert>
        {cover ? (
          <SlideCanvas slide={cover} deck={deck} mode="thumbnail" />
        ) : (
          <Presentation size={32} />
        )}
      </div>
      <div className="sld-card-text">
        <h3>
          {starred && (
            <Star
              className="sld-star"
              fill="currentColor"
              size={16}
              aria-label="Starred"
              role="img"
            />
          )}
          <button type="button" onClick={() => onOpen(url)}>
            {name}
          </button>
        </h3>
        <p>
          Changed{" "}
          <time dateTime={deck.modified.toISOString()}>{whenChanged(deck.modified, now)}</time>
          {" · "}
          {slideCount(deck)}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton ref={trigger} label={`Options for ${name}`} variant="ghost" size="icon-sm">
            <MoreHorizontal aria-hidden="true" size={18} />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            const run = later.current;
            later.current = undefined;
            if (!run) return;
            event.preventDefault();
            trigger.current?.focus();
            run();
          }}
        >
          <DropdownMenuItem onSelect={() => onOpen(url)}>Open</DropdownMenuItem>
          <DropdownMenuItem disabled={!store.isSaved(url)} onSelect={onStar}>
            {starred ? "Unstar presentation" : "Star presentation"}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!store.isSaved(url)}
            onSelect={() => {
              later.current = onShare;
            }}
          >
            Share
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              later.current = onRename;
            }}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem disabled={copying} onSelect={() => void copy(url, deck)}>
            Make a copy
          </DropdownMenuItem>
          {url.startsWith(repository.container) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => {
                  later.current = () => {
                    deleteWithUndo(store, url, name);
                    onDelete();
                  };
                }}
              >
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </article>
  );
}
function SharedList({
  decks,
  now,
  onOpen,
  onForget,
}: {
  decks: OpenedItem[];
  now: number;
  onOpen: (url: string) => void;
  onForget: (url: string) => void;
}) {
  return (
    <>
      <p className="sld-muted">
        Presentations from other people that you have opened on this device.
      </p>
      <ul className="sld-shared">
        {decks.map(({ url, name, owner, opened }) => (
          <li key={url}>
            <Presentation aria-hidden="true" size={20} />
            <div>
              <button type="button" onClick={() => onOpen(url)}>
                {name || UNTITLED}
              </button>
              <p>
                {owner ? `${owner} (${new URL(url).host})` : new URL(url).host} · opened{" "}
                {whenChanged(new Date(opened), now)}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onForget(url)}>
              Remove<span className="sr-only"> {name || UNTITLED} from this list</span>
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function DeckLibrary({ onOpen }: { onOpen: (url: string) => void }) {
  const { decks, broken, store, repository, session, sharedKey, device } = useSlides();
  const now = useNow();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<"recent" | "name">("recent");
  const stars = useDeckStars();
  const [onlyStars, setOnlyStars] = useState(false);
  const starsButton = useRef<HTMLButtonElement>(null);
  const [importing, setImporting] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "rename" | "share"; url: string }>();
  const [shared, setShared] = useState<OpenedItem[]>([]);
  useEffect(() => setShared(readOpenedItems(device, sharedKey)), [device, sharedKey]);
  const own = decks.filter((entry) => repository.isOwn(entry.url));
  const shown = own
    .filter((item) => !onlyStars || stars.starred.has(item.url))
    .sort((a, b) =>
      sort === "name"
        ? nameOf(a.deck).localeCompare(nameOf(b.deck), undefined, { numeric: true })
        : b.deck.modified.getTime() - a.deck.modified.getTime(),
    );
  // The header's search looks in this account's storage. It doesn't have other people's, nor a
  // presentation that is large or not saved yet.
  useAppSearchItems(
    session.webId,
    "slides",
    [
      ...own.map(({ url, deck }) => ({ url, name: nameOf(deck), body: deckText(deck) })),
      ...shared.map(({ url, name }) => ({ url, name: name || UNTITLED, body: "" })),
    ].map(({ url, name, body }) => ({
      id: url,
      title: name,
      body,
      type: "document",
      app: "slides",
      href: deckHref(url),
    })),
    true,
  );
  const create = (template?: DeckTemplate) =>
    onOpen(store.add(template ? deckFromTemplate(template) : blankDeck()));
  // Asked for from the palette or the app launcher. The request leaves the address before the new
  // presentation takes it.
  const asked = useSearchParams().get(CREATE_PARAM);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each request.
  useEffect(() => {
    if (asked !== "presentation" || !window.location.search.includes(CREATE_PARAM)) return;
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", withoutCreateParam(pathname, search));
    create();
  }, [asked]);
  const chosen = dialog && own.find((entry) => entry.url === store.resolveUrl(dialog.url));
  const mine = (
    <>
      {broken.length > 0 && (
        <p className="sld-notice" role="status">
          {broken.length === 1
            ? "1 presentation couldn't be opened."
            : `${broken.length} presentations couldn't be opened.`}{" "}
          Check the files in the slides folder of your Drive, or reconnect and reload.
        </p>
      )}
      {own.length > 0 && (
        <div className="sld-find">
          <Button
            ref={starsButton}
            variant={onlyStars ? "secondary" : "outline"}
            size="sm"
            aria-pressed={onlyStars}
            onClick={() => setOnlyStars(!onlyStars)}
          >
            <Star size={16} aria-hidden="true" fill={onlyStars ? "currentColor" : "none"} />
            Starred
          </Button>
          <Select value={sort} onValueChange={(value) => setSort(value as typeof sort)}>
            <SelectTrigger aria-label="Sort by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="recent">Last changed</SelectItem>
              <SelectItem value="name">Name</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      {shown.length > 0 ? (
        <div className="sld-cards">
          {shown.map((item, at) => (
            <DeckCard
              key={item.url}
              item={item}
              now={now}
              starred={stars.starred.has(item.url)}
              onStar={() => {
                stars.toggle(item.url);
                if (onlyStars) requestAnimationFrame(() => starsButton.current?.focus());
              }}
              onOpen={onOpen}
              onRename={() => setDialog({ kind: "rename", url: item.url })}
              onShare={() => setDialog({ kind: "share", url: item.url })}
              onDelete={() => {
                // On to the next card, or the one before; with none left, to starting a new one.
                const next = (shown[at + 1] ?? shown[at - 1])?.url;
                requestAnimationFrame(() =>
                  (
                    root.current?.querySelector<HTMLElement>(
                      next
                        ? `[data-deck="${CSS.escape(next)}"] h3 button`
                        : ".sld-templates button",
                    ) ?? undefined
                  )?.focus(),
                );
              }}
            />
          ))}
        </div>
      ) : onlyStars && own.length ? (
        <EmptyState
          variant="first-use"
          title="No starred presentations"
          body="Star a presentation from its menu to find it here."
        />
      ) : (
        <EmptyState
          variant="first-use"
          title="Your presentations will be here"
          body="Start with a blank one or a template above."
        />
      )}
    </>
  );
  return (
    <div ref={root} className="sld-library">
      <header>
        <AppHeading>Presentations</AppHeading>
        <SaveState quiet />
        <Button asChild variant="ghost" className="sld-trash">
          <Link href="/drive/trash">
            <Trash2 aria-hidden="true" size={18} />
            <span>Trash</span>
          </Link>
        </Button>
        <Button variant="outline" onClick={() => setImporting(true)}>
          <FileDown aria-hidden="true" size={18} />
          Import
        </Button>
        <Button className="sld-new" onClick={() => create()}>
          <Plus aria-hidden="true" size={18} />
          New presentation
        </Button>
      </header>
      <section aria-labelledby={`${id}-start`}>
        <h2 id={`${id}-start`}>Start a new presentation</h2>
        <ul className="sld-templates">
          <li>
            <button type="button" onClick={() => create()}>
              <span className="sld-template-blank" aria-hidden="true">
                <Plus size={28} />
              </span>
              <span>Blank</span>
            </button>
          </li>
          {TEMPLATES.map((template) => (
            <li key={template.id}>
              <button type="button" onClick={() => create(template)} title={template.about}>
                <span aria-hidden="true" inert>
                  <SlideCanvas
                    slide={templateCover(template)}
                    deck={{ ...template.look, theme: template.theme, aspectRatio: "16:9" }}
                    mode="thumbnail"
                  />
                </span>
                <span>{template.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {shared.length ? (
        <Tabs defaultValue="yours" className="sld-tabs">
          <TabsList>
            <TabsTrigger value="yours">Yours</TabsTrigger>
            <TabsTrigger value="shared">Shared with you</TabsTrigger>
          </TabsList>
          <TabsContent value="yours">{mine}</TabsContent>
          <TabsContent value="shared">
            <SharedList
              decks={shared}
              now={now}
              onOpen={onOpen}
              onForget={(url) => {
                withdrawAgreement(session, url);
                setShared(forgetOpenedItem(device, sharedKey, url));
              }}
            />
          </TabsContent>
        </Tabs>
      ) : (
        <section aria-label="Your presentations">{mine}</section>
      )}
      <IconButton label="New presentation" size="icon" className="sld-fab" onClick={() => create()}>
        <Plus aria-hidden="true" size={24} />
      </IconButton>
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onOpen={(url) => {
            setImporting(false);
            onOpen(url);
          }}
        />
      )}
      {chosen && dialog?.kind === "rename" && (
        <RenameDialog key={chosen.url} item={chosen} onClose={() => setDialog(undefined)} />
      )}
      {chosen && dialog?.kind === "share" && (
        <ShareDeck url={chosen.url} deck={chosen.deck} onClose={() => setDialog(undefined)} />
      )}
    </div>
  );
}
