import { Check, Save, Undo2, X } from "lucide-react";
import { useId, useState } from "react";
import { asCleanupLesson, cleanupNames } from "../../shared/garden.ts";
import { howNames } from "../../shared/lessons.ts";
import { pullAt } from "../../shared/links.ts";
import {
  type GardenCleanup,
  type GardenRequest,
  type OpenWork,
} from "../../shared/schema/garden.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { ruleTextLimit, whatLimit } from "../../shared/schema/rule-parts.ts";
import { useDucky } from "../lib/ducky.ts";
import { cleanerOf, workOn } from "../../shared/state/garden.ts";
import { useGone } from "../lib/gone.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { projectProblem } from "../../shared/state/work.ts";
import { Discuss } from "./Discuss.tsx";
import { Applied } from "./Learning.tsx";
import { PullLink } from "./Results.tsx";
import { Reasons } from "./RuleParts.tsx";
import { Reason, Status } from "./ui.tsx";
import { type useOwnWords } from "./useCompass.ts";
import { type GardenChange } from "./useGarden.ts";

export const GardenFailed = ({
  failed,
  of,
}: Pick<GardenChange, "failed"> & {
  // Whether it belongs here.
  of: (request: GardenRequest) => boolean;
}) =>
  failed &&
  of(failed.request) && (
    <p role="alert" className="failed">
      {failed.reason}
    </p>
  );

// How far the pull request of an accepted cleanup is.
export function DoneCleanup({
  change: { act, busy, failed },
  cleanup,
}: {
  change: GardenChange;
  cleanup: GardenCleanup;
}) {
  const { data } = useDucky();
  const { id, title } = cleanup;
  const writer = cleanerOf(cleanup, data);
  if (!writer) return null;
  return (
    <>
      <Applied
        {...{ busy, writer }}
        one
        name="the cleanup"
        what={`cleanup “${title}”`}
        again={() => act({ type: "reopen", id })}
        close={
          <button
            className="secondary"
            aria-disabled={busy}
            onClick={() => act({ type: "leave", id })}
          >
            <X />
            Leave it
          </button>
        }
      />
      <GardenFailed
        failed={failed}
        of={(r) => (r.type === "reopen" || r.type === "leave") && r.id === id}
      />
    </>
  );
}

const states = {
  proposed: { tone: "waiting", label: "To decide" },
  applied: { tone: "passed", label: "Accepted" },
};

// One thing that the Gardener found, for the owner to decide.
export function CleanupCard({
  change,
  cleanup,
  number,
  open,
  project,
  words,
}: {
  change: GardenChange;
  cleanup: GardenCleanup;
  number: number;
  // Absent while Ducky reads it.
  open?: OpenWork;
  project: DuckyProject;
  words: ReturnType<typeof useOwnWords>;
}) {
  const { data, show } = useDucky();
  const { act, busy, failed, look } = change;
  const gone = useGone();
  const { enforced, id, places, refused, rule, state, title } = cleanup;
  const noteId = useId();
  const own = words.of(id) ?? {};
  const what = own.what ?? cleanup.what;
  const text = own.rule ?? rule?.text;
  const blank = !what.trim() || (rule && !text!.trim());
  const changed =
    what.trim() !== cleanup.what || (rule && text!.trim() !== rule.text);
  const isOpen = state.kind === "proposed";
  const { label, tone } =
    state.kind === "proposed" || state.kind === "applied"
      ? states[state.kind]
      : { tone: "idle", label: refused ? "Refused" : "Left" };
  // The server takes a refusal back until a newer look starts.
  const canAccept = isOpen || (!!refused && look?.id === cleanup.look);
  const problem =
    isOpen && changed ? "Save your text first." : projectProblem(project, data);
  const accept = () => {
    const start = () =>
      show({
        ...{ kind: "launch", cleanup: true },
        lessons: asCleanupLesson({
          ...{ ...cleanup, refused: undefined },
          state: { kind: "proposed", at: new Date().toISOString() },
        }),
      });
    if (isOpen) return start();
    // It is open again first. A text that is not saved is then there to save.
    act({ type: "refuse", id, refused: false }, () => {
      if (!changed && !gone.current) start();
    });
  };
  const name = `cleanup ${number}`;
  return (
    <li className="lesson-part">
      <div className="lesson-head">
        <h3>
          {number}. {title}
        </h3>
        <Status tone={tone}>{label}</Status>
      </div>
      <p>
        <small>{cleanupNames[cleanup.kind]}</small>
      </p>
      <p>{cleanup.wrong}</p>
      {isOpen ? (
        <label className="cleanup-text">
          <small>What to do</small>
          <textarea
            aria-label={`What to do in ${name}`}
            aria-describedby={changed || blank ? noteId : undefined}
            maxLength={whatLimit}
            value={what}
            onChange={(e) => words.write(id, "what", e.target.value)}
          />
        </label>
      ) : (
        <p>
          <small>What to do</small> {cleanup.what}
        </p>
      )}
      {rule &&
        (isOpen ? (
          <label className="cleanup-text">
            <small>Its rule</small>
            <textarea
              aria-label={`Rule of ${name}`}
              aria-describedby={changed || blank ? noteId : undefined}
              maxLength={ruleTextLimit}
              value={text}
              onChange={(e) => words.write(id, "rule", e.target.value)}
            />
          </label>
        ) : (
          <p>
            <small>Its rule</small> {rule.text}
          </p>
        ))}
      {isOpen && (changed || blank) && (
        <div className="lesson-unsaved" id={noteId}>
          <small className="waiting">
            {blank ? "Write the text first." : "Your text is not saved yet."}
          </small>
          {!blank && (
            <button
              className="secondary"
              aria-disabled={busy}
              aria-label={"Save the text of " + name}
              onClick={() =>
                act({ type: "change", id, what, rule: rule && text }, () =>
                  words.drop(id),
                )
              }
            >
              <Save />
              Save the text
            </button>
          )}
          <button
            className="textbtn"
            aria-label={"Undo the text of " + name}
            onClick={() => words.drop(id)}
          >
            <Undo2 />
            Undo
          </button>
        </div>
      )}
      {rule && (
        <>
          <p>
            <small>Way</small> {howNames[rule.how]}
          </p>
          <p>
            <small>File</small> <code>{rule.file}</code>
          </p>
          <Reasons rule={rule} />
        </>
      )}
      {enforced && (
        <p>
          <small>{howNames[enforced.how]}</small> <code>{enforced.name}</code>{" "}
          enforces it already. When the Gardener broke the rule in a copy, it
          said: {enforced.proof}
        </p>
      )}
      <p>
        <small>What gets better</small> {cleanup.gain}
      </p>
      <p>
        <small>What can break</small> {cleanup.risk}
      </p>
      <Places {...{ number, places }} />
      {open && isOpen && (
        <SameFiles work={workOn(cleanup, open)} project={project} />
      )}
      {cleanup.again && (
        <p className="waiting">
          You refused it before, and it has twice as many places now.
        </p>
      )}
      {state.kind === "applied" ? (
        <div className="learning-last cleanup-done">
          <DoneCleanup {...{ change, cleanup }} />
        </div>
      ) : (
        (isOpen || refused) && (
          <>
            <div className="lesson-actions">
              {canAccept && (
                <button
                  className="primary"
                  disabled={!!problem}
                  aria-label={"Accept " + name}
                  // A disabled button would lose the focus.
                  aria-disabled={busy || !!problem}
                  onClick={() => !busy && accept()}
                >
                  <Check />
                  Accept
                </button>
              )}
              <button
                className="secondary"
                aria-label={"Refuse " + name}
                // A second click takes it back.
                aria-pressed={!isOpen}
                aria-disabled={busy}
                onClick={() => act({ type: "refuse", id, refused: isOpen })}
              >
                <X />
                Refuse
              </button>
              {isOpen && (
                <Discuss
                  {...{ name }}
                  about={{ kind: "cleanup", value: cleanup }}
                />
              )}
            </div>
            {canAccept && <Reason projectId={project.id}>{problem}</Reason>}
          </>
        )
      )}
      <GardenFailed
        failed={failed}
        of={(r) => (r.type === "change" || r.type === "refuse") && r.id === id}
      />
    </li>
  );
}

const few = 8;

function Places({
  number,
  places,
}: Pick<GardenCleanup, "places"> & { number: number }) {
  const [all, setAll] = useState(false);
  const more = places.length - few;
  return (
    <div className="lesson-comments cleanup-places">
      <p>It is in {counted(places.length, "place")}.</p>
      <ul aria-label={`Places of cleanup ${number}`}>
        {places.slice(0, all ? undefined : few).map(({ file, line }) => (
          <li key={`${file}:${line}`}>
            <code>
              {file}
              {line && ":" + line}
            </code>
          </li>
        ))}
        {more > 0 && !all && (
          <li>
            <button className="textbtn" onClick={() => setAll(true)}>
              Show {more} more
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

// Only a note, because an overlap stops nothing.
function SameFiles({
  project,
  work,
}: {
  project: DuckyProject;
  work: OpenWork["work"];
}) {
  if (!work.length) return null;
  return (
    <div className="cleanup-overlap">
      <span className="waiting">Open work changes the same files:</span>{" "}
      {work.map(({ branch, pull }) =>
        pull ? (
          <PullLink
            key={branch}
            url={pullAt(project.repository, pull)}
            number={pull}
          />
        ) : (
          <code key={branch}>{branch}</code>
        ),
      )}
    </div>
  );
}
