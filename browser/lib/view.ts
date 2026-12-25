import { type LucideIcon } from "lucide-react";
import { type ReactNode } from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

// What a file of `pages/` adds to the menu.
export interface View<Name extends string> {
  name: Name;
  icon: LucideIcon;
  // The title of the group that starts here in the menu.
  group?: string;
  // The number next to its name.
  count?(data: Snapshot): number;
  // The color of that number.
  tone?: string;
  // Shows the filter next to the title.
  filter?: boolean;
  // Hides the button that starts a run.
  noRun?: boolean;
  // Comes back when the page is loaded again.
  hasAddress?: boolean;
  Content(): ReactNode;
}
