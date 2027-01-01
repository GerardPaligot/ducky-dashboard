import { ClickNote } from "./ClickNotes.tsx";
import {
  limitsOf,
  reviewersName,
  runningName,
  runningOn,
} from "../../shared/limits.ts";
import { type ComputerId } from "../../shared/places.ts";
import { mostReviewers } from "../../shared/schema/launch.ts";
import {
  mostRunning,
  type Limits,
  type Queue,
} from "../../shared/schema/limits.ts";
import { nameOf, runsOnOf } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { limitForm, useLimitChange } from "../lib/limits.ts";
import { projectHash } from "../../shared/page-address.ts";
import { pageHash } from "../lib/navigation.ts";
import { Explain } from "./Explain.tsx";

const upTo = (most: number) => Array.from({ length: most }, (_, i) => i + 1);

// The names of the values that are not a number.
const noLimit = "No limit";

export const limitName = (running: Limits["running"]) =>
  running === "none" ? noLimit : String(running);

export function MacLimit() {
  const { act, limits } = useLimitChange();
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
      <ClickNote form={limitForm("mac")} />
    </>
  );
}

// The same for the agents of one other computer.
export function ComputerLimit({ id }: { id: ComputerId }) {
  const { act, limits } = useLimitChange();
  return (
    <>
      <label>
        {runningName}
        <select
          value={runningOn(limits, id)}
          onChange={({ target: { value } }) =>
            act({
              ...{ type: "computer", id },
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
      <ClickNote form={limitForm("computer", id)} />
    </>
  );
}

// How many agents Ducky starts by itself in a project, also when its workflow is off.
export function RunningLimit({ sourceId }: { sourceId: string }) {
  const { data } = useDucky();
  const { act, limits } = useLimitChange();
  const { running } = limitsOf(limits, sourceId);
  // The one of the computer where the project runs.
  const computer = runsOnOf(data, sourceId);
  const name = nameOf(data, computer) ?? "the Mac";
  const most = runningOn(limits, computer);
  const above = running && most !== "none" && running > most;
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
          <option value="same">Same as {name}</option>
          {upTo(mostRunning).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <Explain of="running" />
      {above && (
        <small className="waiting">
          The limit of {name} applies, because it is lower: {limitName(most)}.{" "}
          <a href={pageHash("Settings")}>Open Settings</a>
        </small>
      )}
      <ClickNote form={limitForm("project", sourceId)} />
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
  const { act, limits } = useLimitChange();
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
      <ClickNote form={limitForm("reviewers", sourceId)} />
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
