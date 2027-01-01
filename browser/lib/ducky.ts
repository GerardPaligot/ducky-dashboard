import { createContext, useContext, type RefObject } from "react";
import { type ProjectTab } from "../../shared/page-address.ts";
import { type WorktreePlace } from "../../shared/schema/worktrees.ts";
import { type useFilter } from "../components/useFilter.tsx";
import { type useAway } from "./away.ts";
import { type Click } from "./clicks.ts";
import { type Open, type Overlay, type Page } from "./navigation.ts";
import { type Kept, type Linked } from "./screen.ts";
import { type Snapshots } from "./snapshots.ts";
import { type Update } from "./update.ts";
import { type Worktrees } from "./worktrees.ts";

// What each page, dialog and component can use.
export interface Ducky extends Omit<Snapshots, "live"> {
  // Moves to a page, or to a project.
  go(page: Page, projectId?: string, tab?: ProjectTab): void;
  // The tab of the project on screen.
  tab: ProjectTab;
  // The tab Code then has all the worktrees of the project.
  showTab(tab: ProjectTab): void;
  // Shows the worktrees of a task or a pull request, and Back returns to this screen.
  showWorktrees(place: WorktreePlace): void;
  // Shows an item: a task of the project on screen has an address there.
  open: Open;
  // Opens what a notification names and the page does not hold.
  openNamed(item: string): void;
  // The line of the task on screen that its address names.
  linked: Linked;
  // What the screen of a task remembers while a dialog takes its place.
  kept: RefObject<Kept | undefined>;
  // The card to bring into view on the page of its project, until it did.
  spot?: string;
  arrived(): void;
  // Shows another dialog, or none. It waits for the request of the current one.
  show(overlay?: Overlay): void;
  // The same, once that request is done.
  finish(overlay?: Overlay): void;
  // Shows an item, once that request is done.
  finishOn: Open;
  // Shows again where the owner sent an action that failed. It sends nothing.
  tryAgain(click: Click): void;
  // Closes the dialog, and returns to the one it was opened from.
  close(): void;
  // With `stays`, only the owner closes it.
  notify(text: string, failed?: boolean, stays?: boolean): void;
  // Says that something was done. In the demo, it says that too.
  report(text: string): void;
  filter: ReturnType<typeof useFilter>;
  away: ReturnType<typeof useAway>;
  update: Update;
  worktrees: Worktrees;
  // The page Worktrees or the tab Code only shows the ones of this task or pull request.
  worktreePlace: Omit<WorktreePlace, "projectId">;
}

export const DuckyContext = createContext<Ducky | undefined>(undefined);

export function useDucky() {
  const ducky = useContext(DuckyContext);
  if (!ducky) throw new Error("Show this inside App.");
  return ducky;
}
