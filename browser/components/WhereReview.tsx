import { useId } from "react";
import { placeNames, reviewPlaceOf } from "../../shared/local.ts";
import { onPull, type ReviewPlace } from "../../shared/schema/local.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { hasCode } from "../../shared/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

const notes: Record<ReviewPlace["in"], string> = {
  [onPull]:
    "The pull request opens as soon as the code is written, and your team sees each comment of the bots on it.",
  ducky:
    "The bots review and fix the work on this Mac first, so your team gets one finished pull request, and CI starts later.",
};

// Where the bots review, for a project or for one task, and what that changes.
export function PlaceChoice({
  place,
  short,
  choose,
}: {
  place: ReviewPlace["in"];
  // In a form that already says what a review on the pull request is.
  short?: boolean;
  choose: (place: ReviewPlace["in"]) => void;
}) {
  const noteId = useId();
  const noted = !short || place === "ducky";
  return (
    <>
      <label className="review-place">
        Where do the bots review?
        <select
          aria-describedby={noted ? noteId : undefined}
          value={place}
          onChange={(e) => choose(e.target.value as ReviewPlace["in"])}
        >
          {Object.entries(placeNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {noted && <small id={noteId}>{notes[place]}</small>}
    </>
  );
}

export function WhereReview({ project }: { project: DuckyProject }) {
  const { data } = useDucky();
  const { act, busy, error } = useWorkflowChange();
  const saved = reviewPlaceOf(data.workflows?.places, project.sourceId);
  const save = (next: Partial<ReviewPlace>) => {
    if (!busy) act({ type: "place", ...saved, ...next });
  };
  if (!hasCode(project))
    return (
      <section className="where-review" aria-label="Where the bots review">
        <p className="review-place">Where do the bots review?</p>
        <p>In Ducky</p>
        <small>
          This is the only choice, because this project has no pull requests.
        </small>
      </section>
    );
  return (
    <section className="where-review" aria-label="Where the bots review">
      <PlaceChoice place={saved.in} choose={(place) => save({ in: place })} />
      {saved.in === "ducky" && (
        <>
          <label className="workflow-option">
            <input
              type="checkbox"
              role="switch"
              checked={saved.summary}
              onChange={(e) => save({ summary: e.target.checked })}
            />
            Add a summary to the pull request
          </label>
          <small>
            {saved.summary
              ? "It says how many findings were fixed, and why the other ones were not. It names no bot."
              : "The pull request does not say that bots reviewed it."}
          </small>
        </>
      )}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </section>
  );
}
