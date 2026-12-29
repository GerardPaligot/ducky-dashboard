import { limitsOf, reviewersName, runningName } from "../../shared/limits.ts";
import { mostReviewers } from "../../shared/schema/launch.ts";
import {
  mostRunning,
  type Limits,
  type Queue,
} from "../../shared/schema/limits.ts";
import { useDucky } from "../lib/ducky.ts";
import { useLimitChange } from "../lib/limits.ts";
import { pageHash, projectHash } from "../lib/navigation.ts";
import { Explain } from "./Explain.tsx";

const upTo = (most: number) => Array.from({ length: most }, (_, i) => i + 1);

// The names of the values that are not a number.
const noLimit = "No limit";
const sameAsMac = "Same as the Mac";

export const limitName = (running: Limits["running"]) =>
  running === "none" ? noLimit : String(running);

type Change = ReturnType<typeof useLimitChange>;

const Refused = ({ error }: Pick<Change, "error">) =>
  error && (
    <p role="alert" className="failed">
      {error.message}
    </p>
  );

export function MacLimit({ change }: { change: Change }) {
  const { act, error, limits } = change;
  return (
    <>
      <div className="panel setting">
        <label>
          {runningName}
          <select
            value={limits.running}
            onChange={({ target: { value } }) =>
              act({
                type: "mac",
                running: value === "none" ? value : Number(value),
              })
            }
          >
            {upTo(mostRunning).map((n) => (
              <option key={n}>{n}</option>
            ))}
            <option value="none">{noLimit}</option>
          </select>
        </label>
        <small>Several agents at the same time can make the Mac slow.</small>
        <small>
          It is for the agents that Ducky starts by itself in all the projects:
          the workflows and the planned agents. An agent that you start does not
          count. A project can have a lower limit in its Workflow tab.
        </small>
      </div>
      <Refused error={error} />
    </>
  );
}

// How many agents Ducky starts by itself in a project, also when its workflow is off.
export function RunningLimit({ sourceId }: { sourceId: string }) {
  const { act, error, limits } = useLimitChange();
  const { running } = limitsOf(limits, sourceId);
  const above =
    running && limits.running !== "none" && running > limits.running;
  return (
    <div className="line-setting">
      <label>
        {runningName}
        <select
          value={running ?? "same"}
          onChange={({ target: { value } }) =>
            act({
              ...{ type: "project", sourceId },
              running: value === "same" ? value : Number(value),
            })
          }
        >
          <option value="same">{sameAsMac}</option>
          {upTo(mostRunning).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <Explain of="running" />
      {above && (
        <small className="waiting">
          The limit of the Mac applies, because it is lower:{" "}
          {limitName(limits.running)}.{" "}
          <a href={pageHash("Settings")}>Open Settings</a>
        </small>
      )}
      <Refused error={error} />
    </div>
  );
}

// How many bots can review one task.
export function ReviewerLimit({
  sourceId,
  reviewing,
}: {
  sourceId: string;
  // How many review now.
  reviewing: number;
}) {
  const { act, error, limits } = useLimitChange();
  const { reviewers } = limitsOf(limits, sourceId);
  return (
    <div className="line-setting">
      <label>
        {reviewersName}
        <select
          value={reviewers}
          onChange={(e) =>
            act({
              ...{ type: "reviewers", sourceId },
              reviewers: Number(e.target.value),
            })
          }
        >
          {upTo(mostReviewers).map((n) => (
            <option key={n} value={n} disabled={n < reviewing}>
              {n < reviewing ? `${n} · Remove ${reviewing - n} first` : n}
            </option>
          ))}
        </select>
      </label>
      <Explain of="reviewers" />
      <Refused error={error} />
    </div>
  );
}

// Where the owner changes the limit that a start waits for. Nothing when it waits for
// something else, or when its project is gone.
export function LimitLink({
  queue,
  projectId,
  className,
}: {
  queue?: Queue;
  projectId: string;
  className?: string;
}) {
  const { data, show } = useDucky();
  const known = data.projects?.some((p) => p.id === projectId);
  const hash =
    queue?.by === "mac" || queue?.account
      ? pageHash("Settings")
      : queue?.by === "project" && known
        ? projectHash(projectId, { tab: "workflow" })
        : undefined;
  return (
    hash && (
      // The page under the dialog can already have this address.
      <a className={className} href={hash} onClick={() => show()}>
        Change this limit
      </a>
    )
  );
}
