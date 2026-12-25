import { type ReactNode } from "react";
import { type Ducky } from "./ducky.ts";
import { type Entry } from "./work.ts";

// What a file of `panels/` adds to the list of dialogs.
export interface Popup<Props> {
  // The style of its frame.
  className?: string | ((props: Props, ducky: Ducky) => string);
  // The item to show again when it closes.
  origin?(props: Props): Entry | undefined;
  Content(props: Props): ReactNode;
}
