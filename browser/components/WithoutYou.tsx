import {
  decidesAt,
  decidesText,
  designAdvice,
  finalAdvice,
  whenOf,
} from "../../shared/later.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type Entry } from "../../shared/state/work.ts";
import { useNow } from "./useNow.ts";

// What happens to this work without an answer of the owner, and when.
export function WithoutYou({
  entry,
  taken,
}: {
  entry: Entry;
  // What the blocked agent waits for.
  taken?: Block;
}) {
  const now = useNow();
  const decides = decidesAt({ entry });
  if (!decides)
    return taken?.later?.passed && !taken.events.length ? (
      <p>
        The Chief of Staff looks at it now, because you did not answer. Your
        answer still counts, until it answers.
      </p>
    ) : null;
  const advice =
    entry.kind === "Workflow"
      ? finalAdvice(entry.value)
      : entry.kind === "Design"
        ? entry.value.checks?.map(designAdvice).at(-1)
        : undefined;
  const when =
    Date.parse(decides.at) > now ? whenOf(decides.at, now) : undefined;
  return (
    <div className="without-you">
      <p>{decidesText(decides, when ?? "soon")}</p>
      {decides.sends && (
        <>
          <p>Without your answer, the author gets the text below as it is.</p>
          <blockquote>{advice}</blockquote>
        </>
      )}
    </div>
  );
}
