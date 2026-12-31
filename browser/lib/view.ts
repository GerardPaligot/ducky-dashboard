import { type LucideIcon } from "lucide-react";
import { type ReactNode } from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Update } from "./update.ts";

// What a file of `pages/` adds to the menu.
export interface View<Name extends string> {
  name: Name;
  icon: LucideIcon;
  // The title of the group that starts here in the menu.
  group?: string;
  // The number next to its name.
  count?(data: Snapshot): number;
  // Says in a few words what is new on the page. The menu shows a dot.
  mark?(status: Update["status"]): string | undefined;
  // Keeps it out of the menu, such as the pull requests when no project has code.
  hidden?(data: Snapshot): boolean;
  // Shows the filter next to the title.
  filter?: boolean;
  // What is on screen, on a page that also shows one of its items.
  title?(data: Snapshot): string | undefined;
  // Comes back when the page is loaded again.
  hasAddress?: boolean;
  Content(): ReactNode;
}
