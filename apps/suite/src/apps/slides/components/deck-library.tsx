// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Deck, deckOutline, type StoredDeck } from "@jeswr/solid-slides";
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
  DropdownMenuLabel,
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
  toast,
} from "@jeswr/suite-ui";
import { ChevronDown, FileDown, MoreVertical, Plus, Presentation } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import {
  blankDeck,
  type DeckTemplate,
  deckFromTemplate,
  TEMPLATES,
  templateCover,
  UNTITLED,
} from "../lib/templates";
import { whenChanged } from "../lib/when";
import { forgetSharedDeck, readSharedDecks, type SharedDeck } from "../state/shared-decks";
import { useSlides } from "../state/slides-context";
import { ImportDialog } from "./import-dialog";
import { SaveState } from "./save-state";
import { ShareDeck } from "./share-deck";
import { SlideCanvas } from "./slide-canvas";

const nameOf = (deck: Pick<Deck, "name">) => deck.name.trim() || UNTITLED;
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
  onOpen,
  onRename,
  onShare,
}: {
  item: StoredDeck;
  now: number;
  onOpen: (url: string) => void;
  onRename: () => void;
  onShare: () => void;
}) {
  const { store } = useSlides();
  const { url, deck } = item;
  const name = nameOf(deck);
  const cover = deck.slides[0];
  // A dialog opens once the menu has given the focus back, so closing it returns there.
  const later = useRef<(() => void) | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <article className="sld-card">
      <div className="sld-card-picture" aria-hidden="true" inert>
        {cover ? (
          <SlideCanvas slide={cover} deck={deck} mode="thumbnail" />
        ) : (
          <Presentation size={32} />
        )}
      </div>
      <div className="sld-card-text">
        <h3>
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
            <MoreVertical aria-hidden="true" size={18} />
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
          <DropdownMenuItem
            onSelect={() => {
              later.current = onRename;
            }}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              const now = new Date();
              store.add({ ...deck, name: `${name} (copy)`, created: now, modified: now });
              toast.success(`Copied “${name}”`);
            }}
          >
            Make a copy
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!store.isSaved(url)}
            onSelect={() => {
              later.current = onShare;
            }}
          >
            Share
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              store.remove(url);
              toast.success(`Deleted “${name}”`, {
                action: { label: "Undo", onClick: () => store.undo(url) },
                duration: 6000,
              });
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </article>
  );
}
function NewDeck({
  onTemplate,
  onImport,
}: {
  onTemplate: (template?: DeckTemplate) => void;
  onImport: () => void;
}) {
  const later = useRef<(() => void) | undefined>(undefined);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>
          <Plus aria-hidden="true" size={18} />
          New
          <ChevronDown aria-hidden="true" size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={() => {
          later.current?.();
          later.current = undefined;
        }}
      >
        <DropdownMenuItem onSelect={() => onTemplate()}>Blank presentation</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>From a template</DropdownMenuLabel>
        {TEMPLATES.map((template) => (
          <DropdownMenuItem key={template.id} onSelect={() => onTemplate(template)}>
            {template.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            later.current = onImport;
          }}
        >
          <FileDown aria-hidden="true" />
          Import from Markdown
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function SharedList({
  decks,
  now,
  onOpen,
  onForget,
}: {
  decks: SharedDeck[];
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
                {owner ?? new URL(url).host} · opened {whenChanged(new Date(opened), now)}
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
  const { decks, broken, store, repository, sharedKey } = useSlides();
  const now = useNow();
  const search = useId();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "name">("recent");
  const [importing, setImporting] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "rename" | "share"; url: string }>();
  const [shared, setShared] = useState<SharedDeck[]>([]);
  useEffect(() => setShared(readSharedDecks(() => localStorage, sharedKey)), [sharedKey]);
  const own = decks.filter((entry) => repository.isOwn(entry.url));
  const wanted = query.trim().toLocaleLowerCase("en-GB");
  const found = own
    .filter(({ deck }) =>
      `${nameOf(deck)} ${deckOutline(deck).join(" ")}`.toLocaleLowerCase("en-GB").includes(wanted),
    )
    .sort((a, b) =>
      sort === "name"
        ? nameOf(a.deck).localeCompare(nameOf(b.deck), "en-GB", { numeric: true })
        : b.deck.modified.getTime() - a.deck.modified.getTime(),
    );
  const create = (template?: DeckTemplate) =>
    onOpen(store.add(template ? deckFromTemplate(template) : blankDeck()));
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
          <Label htmlFor={search} className="sr-only">
            Search presentations
          </Label>
          <Input
            id={search}
            type="search"
            placeholder="Search names and slide titles"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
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
      {found.length > 0 ? (
        <div className="sld-cards">
          {found.map((item) => (
            <DeckCard
              key={item.url}
              item={item}
              now={now}
              onOpen={onOpen}
              onRename={() => setDialog({ kind: "rename", url: item.url })}
              onShare={() => setDialog({ kind: "share", url: item.url })}
            />
          ))}
        </div>
      ) : own.length ? (
        <EmptyState
          variant="no-results"
          title="No matching presentations"
          body="Try another name, or clear your search."
          primaryAction={<Button onClick={() => setQuery("")}>Clear search</Button>}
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
    <div className="sld-library">
      <header>
        <AppHeading>Presentations</AppHeading>
        <SaveState quiet />
        <NewDeck onTemplate={create} onImport={() => setImporting(true)} />
      </header>
      <section aria-labelledby={`${search}-start`}>
        <h2 id={`${search}-start`}>Start a new presentation</h2>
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
                    deck={{ theme: template.theme, aspectRatio: "16:9" }}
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
              onForget={(url) => setShared(forgetSharedDeck(() => localStorage, sharedKey, url))}
            />
          </TabsContent>
        </Tabs>
      ) : (
        <section aria-label="Your presentations">{mine}</section>
      )}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImport={(deck) => {
            setImporting(false);
            onOpen(store.add(deck));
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
