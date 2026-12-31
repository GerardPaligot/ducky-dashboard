import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { progressOf, splitOf } from "../../shared/splits.ts";
import { splitTitle } from "./splits.ts";

// What the card of the split says, above the others on the screen of its task.
export function onSplitCard(taskId: string, { splits }: Snapshot) {
  const split = splitOf(taskId, splits);
  return split ? [splitTitle(split).title, progressOf(split)] : [];
}
