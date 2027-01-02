import { settingNames, yesNames } from "../../shared/setting-names.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { useId } from "react";
import { placeNames, reviewPlaceOf } from "../../shared/local.ts";
import { type ReviewPlace } from "../../shared/schema/local.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { hasCode } from "../../shared/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";
import { nameOf, runsOnOf } from "../../shared/state/computers.ts";
import { Explain } from "./Explain.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

const places = (Object.keys(placeNames) as ReviewPlace["in"][]).map(
  (value) => ({ value, name: placeNames[value] }),
);

// Where the bots review one task. The form already says what a review on the pull request
// is.
export function PlaceChoice({
  place,
  on,
  choose,
}: {
  // Where the bots work.
  on: string;
  place: ReviewPlace["in"];
  choose: (place: ReviewPlace["in"]) => void;
}) {
  const noteId = useId();
  const noted = place === "ducky";
  return (
    <>
      <label className="review-place">
        Where do the bots review?
        <select
          aria-describedby={noted ? noteId : undefined}
          value={place}
          onChange={(e) => choose(e.target.value as ReviewPlace["in"])}
        >
          {places.map(({ name, value }) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {noted && (
        <small id={noteId}>
          The bots review and fix the work on {on} first, so your team gets one
          finished pull request, and CI starts later.
        </small>
      )}
    </>
  );
}

const question = settingNames.place;

// Where the bots of a project review.
export function WhereReview({ project }: { project: DuckyProject }) {
  const { data } = useDucky();
  const { act } = useWorkflowChange();
  const form = "reviews " + project.sourceId;
  // The lines change their order, which can take the focus away.
  const area = useKeptFocus<HTMLDivElement>("[aria-pressed=true]");
  const saved = reviewPlaceOf(data.workflows?.places, project.sourceId);
  if (!hasCode(project))
    return (
      <div className="choose-line">
        <b>{question}</b>
        <span>In Ducky</span>
        <small>
          This is the only choice, because this project has no pull requests.
        </small>
      </div>
    );
  return (
    <div {...area}>
      <Choose
        name={question}
        explain={
          <Explain
            of="place"
            on={nameOf(data, runsOnOf(data, project.sourceId))}
          />
        }
        options={places}
        value={saved.in}
        choose={(place) => act({ type: "place", ...saved, in: place }, form)}
      />
      <ClickNote form={form} />
    </div>
  );
}

// Whether the pull request says what the bots found before it.
export function Summary({ project }: { project: DuckyProject }) {
  const { data } = useDucky();
  const { act } = useWorkflowChange();
  const form = "summary " + project.sourceId;
  const saved = reviewPlaceOf(data.workflows?.places, project.sourceId);
  return (
    <>
      <Choose
        name={settingNames.summary}
        explain={<Explain of="summary" />}
        options={[
          { value: "yes", name: yesNames.on },
          { value: "no", name: yesNames.off },
        ]}
        value={saved.summary ? "yes" : "no"}
        choose={(value) =>
          act({ type: "place", ...saved, summary: value === "yes" }, form)
        }
      />
      <ClickNote form={form} />
    </>
  );
}
