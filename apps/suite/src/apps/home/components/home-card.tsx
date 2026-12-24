// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  ProvenanceBadge,
  TypedView,
  type TypedViewData,
  toast,
} from "@jeswr/suite-ui";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, createContext, useContext, useMemo } from "react";
import { createPreviewImageResolver } from "../../drive/lib/preview/image-resolver";
import { DEMO_CONNECTOR } from "../lib/connect/catalogue";
import type { Connections } from "../lib/connect/connection-state";
import { isDemoImport } from "../lib/connect/demo";
import type { DomainItem } from "../lib/model/discovery";
import { inStorage } from "../lib/model/rdf";
import { useConnectors } from "../state/connectors";
import { type ItemAction, itemActions, itemTitle } from "../state/presentation";
import { useProvenance } from "../state/use-provenance";
import { DemoDataBadge } from "./connect/shared";
import { useHomeSession } from "./home-app";
import { openShare } from "./item/open-share";
import { itemShortcut } from "./item/shortcuts";
import { useItemActions } from "./item/use-item-actions";

function ActionLink({
  action,
  ...props
}: { action: ItemAction } & Omit<ComponentProps<typeof Link>, "href">) {
  return action.external ? (
    <a {...props} href={action.href} target="_blank" rel="noopener noreferrer">
      {action.label}
    </a>
  ) : (
    <Link {...props} href={action.href as string}>
      {action.label}
    </Link>
  );
}

interface HomeCardProps {
  item: DomainItem;
  view: TypedViewData;
  storage: string;
  webId: string;
}

/**
 * The account's connector records, read once by whoever lists the cards. Without it each card
 * subscribes on its own, which re-reads and re-parses every record once per card.
 */
export const HomeConnectionsContext = createContext<Connections | undefined>(undefined);

export function HomeCard(props: HomeCardProps) {
  const shared = useContext(HomeConnectionsContext);
  return shared ? <Card {...props} connections={shared} /> : <SubscribedCard {...props} />;
}

/** A card shown on its own, outside a list that already holds the connector records. */
function SubscribedCard(props: HomeCardProps) {
  const [connections] = useConnectors(props.webId);
  return <Card {...props} connections={connections} />;
}

function Card({
  item,
  view,
  storage,
  webId,
  connections,
}: HomeCardProps & { connections: Connections }) {
  const session = useHomeSession();
  const router = useRouter();
  const { deleteItem } = useItemActions(session);
  const keydown = (event: React.KeyboardEvent) => {
    if (event.key === "." && itemShortcut(event)) {
      event.preventDefault();
      router.push(openShare(item.url));
    }
  };
  const resolveImage = useMemo(() => {
    const resolve = createPreviewImageResolver(async (input, init) => {
      const url = assertWithinPodScope(
        storage,
        input instanceof Request ? input.url : String(input),
      );
      return session.fetch(url, { ...init, redirect: "error" });
    });
    return (url: string, signal: AbortSignal) =>
      inStorage(url, storage) ? resolve(url, signal) : Promise.resolve(undefined);
  }, [session, storage]);
  const actions = itemActions(item, storage, undefined, webId);
  const open = actions[0]?.href as string;
  const title = itemTitle(item);
  const provenance = useProvenance(item, session);
  const demo = provenance.demo || isDemoImport(item.url, connections);
  const onlyDemo =
    provenance.demo && provenance.kind === "source" && provenance.label === DEMO_CONNECTOR.label;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(new URL(open, location.origin).href);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy the link");
    }
  };
  return (
    <li className="hm-card" aria-label={title}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="hm-card-body">
            <div className="hm-card-content">
              <TypedView data={view} resolveImage={resolveImage} />
            </div>
            {/* Stretched link: its name is exactly the title; the card's text stays outside it. */}
            <Link href={open} className="hm-card-open" onKeyDown={keydown}>
              <span className="hm-sr-only">{title}</span>
            </Link>
            <footer className="hm-card-footer">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {demo ? <DemoDataBadge /> : null}
                {/* Most records are the owner's own, so only another source is worth naming. */}
                {!onlyDemo && provenance.kind !== "you" ? (
                  // The label is cut off with an ellipsis when the card is narrow: the tooltip
                  // keeps the whole of it reachable.
                  <span className="hm-provenance-wrap" title={`Provided by ${provenance.label}`}>
                    <ProvenanceBadge className="hm-provenance" source={provenance.label} />
                  </span>
                ) : null}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    variant="ghost"
                    className="hm-more"
                    label={`More actions for ${title}`}
                    onKeyDown={keydown}
                  >
                    <MoreHorizontal aria-hidden="true" size={20} />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="hm-menu">
                  {actions.map((action) =>
                    action.href ? (
                      <DropdownMenuItem key={action.id} asChild>
                        <ActionLink action={action} />
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        key={action.id}
                        onSelect={() => void (action.id === "delete" ? deleteItem(item) : copy())}
                      >
                        {action.label}
                      </DropdownMenuItem>
                    ),
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </footer>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="hm-menu">
          {actions.map((action) =>
            action.href ? (
              <ContextMenuItem key={action.id} asChild>
                <ActionLink action={action} />
              </ContextMenuItem>
            ) : (
              <ContextMenuItem
                key={action.id}
                onSelect={() => void (action.id === "delete" ? deleteItem(item) : copy())}
              >
                {action.label}
              </ContextMenuItem>
            ),
          )}
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}
