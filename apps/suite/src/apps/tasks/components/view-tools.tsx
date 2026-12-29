// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { OnlineGate } from "@jeswr/suite-ui/sync";
import { Columns3, Ellipsis, LayoutTemplate, List, Rows3, UserPlus } from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { TemplatePicker } from "@/components/templates/template-picker";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { usePodSessionState } from "@/lib/session/pod-session";
import { useNeedsConnection } from "../../../shell/sync/requires-online";
import type { BoardGrouping } from "../lib/board/swimlanes";
import type { StoredProject } from "../lib/model/store";
import { useTasksPreferences } from "../state/preferences";
import { useTasks } from "../state/tasks-context";
import { usePhone } from "../state/use-phone";
import { ShareProject } from "./share-project";
import { SortMenu } from "./sort-menu";
import { ViewSearchField } from "./view-search";
import { useLayoutSwitch, ViewToggle } from "./view-toggle";

/** The current view's controls, which each view shows beside its own heading. */
export const ViewToolsContext = createContext<ReactNode>(null);
export function ViewToolsSlot() {
  return useContext(ViewToolsContext);
}

const rowGroups: Record<BoardGrouping, string> = {
  none: "None",
  priority: "Priority",
  assignee: "Assignee",
  label: "Label",
};
/** What the board's rows stand for, where a list has its Sort menu. */
export function BoardRowsMenu({ projectUrl }: { projectUrl: string }) {
  const { preferences, dispatch } = useTasksPreferences();
  const viewId = encodeRef(projectUrl);
  const value = preferences.boardGrouping[viewId] ?? "none";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="tsk-sort">
          <Rows3 size={16} aria-hidden="true" />
          <span className="tsk-tool-label">Rows: {rowGroups[value]}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Group rows by</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(value) =>
            dispatch({ type: "boardGrouping", viewId, value: value as BoardGrouping })
          }
        >
          {Object.entries(rowGroups).map(([value, label]) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Filter, sort, layout and sharing. On phones the layout and sharing move into the ⋯ menu. */
export function ViewTools({
  project,
  projectUrl,
}: {
  project: StoredProject | undefined;
  projectUrl: string | undefined;
}) {
  const tasks = useTasks();
  const pathname = useRoutePathname();
  const phone = usePhone();
  const state = usePodSessionState();
  const connection = useNeedsConnection();
  const { preferences, dispatch } = useTasksPreferences();
  const [choosing, setChoosing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const board = pathname.endsWith("/board");
  const choose = useLayoutSwitch(projectUrl, board ? "board" : "list");
  const list = /^\/tasks\/(inbox|p\/[^/]+)$/.test(pathname);
  const sorted =
    list || /^\/tasks\/(today|upcoming|completed|l\/[^/]+|filters(?:\/[^/]+)?)$/.test(pathname);
  const session = state.status === "ready" ? state.session : undefined;
  const shareable = project && tasks.sharingAvailable;
  return (
    <div className="tsk-view-tools">
      {(sorted || board) && <ViewSearchField />}
      {sorted && <SortMenu viewId={pathname} crossProject={!list} />}
      {board && projectUrl && <BoardRowsMenu projectUrl={projectUrl} />}
      {projectUrl && !phone && <ViewToggle mode={board ? "board" : "list"} onChoose={choose} />}
      {shareable && !phone && (
        <OnlineGate online={!connection.disabled} reason="Sharing needs a connection">
          <Button variant="outline" size="sm" onClick={() => setSharing(true)}>
            Share
          </Button>
        </OnlineGate>
      )}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton label="More options" variant="ghost">
            <Ellipsis size={18} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {projectUrl && phone && (
            <>
              <DropdownMenuItem onSelect={() => choose(board ? "list" : "board")}>
                {board ? <List aria-hidden="true" /> : <Columns3 aria-hidden="true" />}
                {board ? "View as list" : "View as board"}
              </DropdownMenuItem>
              {shareable && (
                <DropdownMenuItem disabled={connection.disabled} onSelect={() => setSharing(true)}>
                  <UserPlus aria-hidden="true" />
                  Share…
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          {(list || board) && (
            <DropdownMenuCheckboxItem
              checked={preferences.showCompletedInProject}
              onCheckedChange={(value) => dispatch({ type: "showCompleted", value })}
            >
              Show completed tasks
            </DropdownMenuCheckboxItem>
          )}
          <DropdownMenuItem disabled={!session} onSelect={() => setChoosing(true)}>
            <LayoutTemplate aria-hidden="true" />
            New from template…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {session && (
        <TemplatePicker
          key={`${session.webId}:${session.storageUrl}`}
          session={session}
          app="tasks"
          open={choosing}
          onOpenChange={setChoosing}
        />
      )}
      {sharing && project && <ShareProject project={project} onClose={() => setSharing(false)} />}
    </div>
  );
}
