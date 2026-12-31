import { Plus, Sprout, X } from "lucide-react";
import { gardenerOf, noGardener } from "../../shared/garden.ts";
import { agentIdOf } from "../../shared/launches.ts";
import { startsAfter, type GardenLook } from "../../shared/schema/garden.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  gardenEntry,
  gardenHead,
  gardenHolds,
} from "../../shared/state/garden.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { agentEntry, ago, projectProblem } from "../../shared/state/work.ts";
import { BotTag } from "./BotTag.tsx";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";
import { DoneCleanup, GardenFailed } from "./GardenCleanup.tsx";
import { LimitLink } from "./Limits.tsx";
import { GoesOn } from "./Quotas.tsx";
import { Reason, Status } from "./ui.tsx";
import { useGarden, type GardenChange } from "./useGarden.ts";

const recently = (date: string) => ago(date).replace(/^now$/, "just now");

// How the Gardener looks at a project, and how far its last cleanups are.
export function Garden({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const change = useGarden(project.id);
  const { act, after, busy, cleanups, failed, look } = change;
  const { id: projectId } = project;
  const gardener = gardenerOf(data.bots, project.sourceId);
  const reason = gardener
    ? (gardenHolds(project, data) ?? projectProblem(project, data))
    : undefined;
  const accepted = cleanups.filter((c) => c.state.kind === "applied");
  const { least, most, usual } = startsAfter;
  const starts = (count: number | null) =>
    act({ type: "starts", projectId, after: count });
  return (
    <div className="learning">
      <div className="learning-start">
        <button
          className="primary"
          disabled={!gardener || !!reason}
          // A disabled button would lose the focus.
          aria-disabled={busy || !gardener || !!reason}
          onClick={() => act({ type: "look", projectId })}
        >
          <Sprout />
          Look for cleanups
        </button>
        {gardener && <BotTag bot={gardener} />}
      </div>
      <Reason>{reason}</Reason>
      {!gardener && (
        <p className="missing-bot">
          {noGardener}{" "}
          <button
            className="secondary"
            onClick={() =>
              show({ kind: "editBot", project, kinds: ["gardener"] })
            }
          >
            <Plus />
            Create a Gardener
          </button>
        </p>
      )}
      <GardenFailed failed={failed} of={(r) => r.type === "look"} />
      {look && (
        <div className="learning-last" role="group" aria-label="The last look">
          <Last {...{ change, look }} />
          <GardenFailed failed={failed} of={(r) => r.type === "close"} />
        </div>
      )}
      {accepted.map((cleanup) => (
        <div
          key={cleanup.id}
          className="learning-last"
          role="group"
          aria-label={cleanup.title}
        >
          <DoneCleanup {...{ change, cleanup }} />
        </div>
      ))}
      <Choose
        name="When does it look?"
        explain={<Explain of="gardenStarts" />}
        options={[
          { value: "ask", name: "When I ask" },
          // One that is on can always be turned off.
          {
            value: "merges",
            name: `After ${after ?? usual} merges`,
            disabled: !gardener && after === undefined,
          },
        ]}
        value={after === undefined ? "ask" : "merges"}
        choose={(value) => starts(value === "ask" ? null : usual)}
      />
      {after !== undefined && (
        <div className="line-setting">
          <label>
            After how many merges?
            <select
              value={after}
              onChange={(e) => starts(Number(e.target.value))}
            >
              {Array.from({ length: most - least + 1 }, (_, i) => (
                <option key={i}>{least + i}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <GardenFailed failed={failed} of={(r) => r.type === "starts"} />
    </div>
  );
}

// How far the last look is.
function Last({ change, look }: { change: GardenChange; look: GardenLook }) {
  const { data, open } = useDucky();
  const { act, busy, cleanups, toDecide } = change;
  const { id, projectId, state } = look;
  const launch = data.assignments?.find((a) => a.requestId === id);
  const agent = launch && data.agents.find((a) => a.id === agentIdOf(launch));
  // Its tool does not answer, so nobody can stop it.
  const unseen = !agent || !!data.errors[agent.orchestrator];
  const close = (
    <button
      className="secondary"
      aria-disabled={busy}
      onClick={() => act({ type: "close", id })}
    >
      <X />
      Close
    </button>
  );
  switch (state.kind) {
    case "waiting":
      return (
        <>
          <Status tone="waiting">Waits to start</Status>
          <p>
            {state.note} <GoesOn queue={state.queue} />
            <LimitLink queue={state.queue} projectId={projectId} />
          </p>
        </>
      );
    case "working":
      return (
        <>
          <Status tone="running">The Gardener reads the project</Status>
          {unseen && (
            <p>
              Ducky does not see this agent now. If you close it, its answer
              changes nothing.
            </p>
          )}
          <div className="run-actions">
            {agent && (
              <button
                className="secondary"
                onClick={() => open(agentEntry(agent))}
              >
                Open its agent
              </button>
            )}
            {unseen && close}
          </div>
        </>
      );
    case "stopped":
      return (
        <>
          <Status tone="waiting">Stopped {recently(state.at)}</Status>
          <p className="waiting">{state.reason}</p>
          <div className="run-actions">{close}</div>
        </>
      );
    case "empty":
      return (
        <>
          <Status tone="passed">Nothing to clean</Status>
          <p>It looked {recently(state.at)}.</p>
        </>
      );
    case "proposed":
      return (
        <>
          <Status tone={toDecide.length ? "waiting" : "passed"}>
            {toDecide.length
              ? `${counted(toDecide.length, "cleanup")} to decide`
              : "You decided about each cleanup"}
          </Status>
          <p>It looked {recently(state.at)}.</p>
          <div className="run-actions">
            <button
              className="secondary"
              onClick={() => open(gardenEntry(gardenHead(projectId, data)))}
            >
              See the {cleanups.length === 1 ? "cleanup" : "cleanups"}
            </button>
          </div>
        </>
      );
    default:
      return null;
  }
}
