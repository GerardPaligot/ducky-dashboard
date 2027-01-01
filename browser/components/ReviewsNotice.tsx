import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { since } from "../../shared/state/work.ts";

// Why the reviews asked from the owner can be old, wherever they show.
export function ReviewsNotice({ data }: { data: Snapshot }) {
  const { problem, readAt } = data.reviews ?? {};
  if (!problem) return null;
  return (
    <p className="warning">
      Review requests · {problem}{" "}
      {readAt && `Ducky shows those that it read ${since(readAt)}.`}
    </p>
  );
}
