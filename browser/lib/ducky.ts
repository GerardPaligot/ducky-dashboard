import { createContext, useContext } from "react";
import { type WorktreePlace } from "../../shared/schema/worktrees.ts";
import { type useFilter } from "../components/useFilter.tsx";
import { type useAway } from "./away.ts";
import { type Open, type Overlay, type Page } from "./navigation.ts";
import { type Snapshots } from "./snapshots.ts";
import { type Update } from "./update.ts";
import { type Worktrees } from "./worktrees.ts";

// What each page, dialog and component can use.
export interface Ducky extends Omit<Snapshots, "live"> {
  // Moves to a page, or to a project.
  go(page: Page, projectId?: string): void;
  // Whether the project on screen shows its workflow, the only tab with an address.
  onWorkflow: boolean;
  showWorkflow(on: boolean): void;
  // Shows an item: a task of the project on screen has an address there.
  open: Open;
  // The plan to bring into view on the page of its project, until its card did.
  spot?: string;
  arrived(): void;
  // Shows another dialog, or none. It waits for the request of the current one.
  show(overlay?: Overlay): void;
  // The same, once that request is done.
  finish(overlay?: Overlay): void;
  // Shows an item, once that request is done.
  finishOn: Open;
  // Closes the dialog, and returns to the one it was opened from.
  close(): void;
  notify(text: string, failed?: boolean): void;
  // Says that something was done. In the demo, it says that too.
  report(text: string): void;
  filter: ReturnType<typeof useFilter>;
  away: ReturnType<typeof useAway>;
  update: Update;
  worktrees: Worktrees;
  // The page Worktrees only shows the ones of this task or pull request.
  worktreePlace: WorktreePlace;
}

export const DuckyContext = createContext<Ducky | undefined>(undefined);

export function useDucky() {
  const ducky = useContext(DuckyContext);
  if (!ducky) throw new Error("Show this inside App.");
  return ducky;
}
