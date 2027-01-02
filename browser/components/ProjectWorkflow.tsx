import { settingNames } from "../../shared/setting-names.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Workflow } from "../../shared/schema/workflows.ts";
import { type ExplanationId } from "../lib/explanations.ts";
import { nameOf, runsOnOf } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { cannotWork, setupOf, workflowLines } from "../lib/workflowLines.ts";
import {
  type WorkflowLine as LineState,
  type WorkflowLineId,
} from "../../shared/state/setup-line.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { BotPicture, BotTag } from "./BotTag.tsx";
import { CoveredParts } from "./CoveredParts.tsx";
import { Explain } from "./Explain.tsx";
import { standingOf, WorkflowStanding } from "./Following.tsx";
import { Line } from "./Line.tsx";
import { RunningLimit } from "./Limits.tsx";
import { RunsOn } from "./RunsOn.tsx";
import { WorkflowLine } from "./WorkflowLine.tsx";

const explained: Record<
  WorkflowLineId,
  { here: ExplanationId; inTeam?: ExplanationId; stays?: ExplanationId }
> = {
  design: { here: "design" },
  code: { here: "code", stays: "localCode" },
  pull: { here: "pull" },
  review: { here: "review" },
  fix: { here: "findings" },
  final: { here: "final", stays: "localFinal" },
  merge: { here: "merge", stays: "localMerge" },
  conflicts: { here: "conflicts" },
  blocked: { here: "blocked", inTeam: "teamBlocked" },
  lessons: { here: "lessons" },
  garden: { here: "garden" },
  compass: { here: "compass" },
};

// The button that solves what a line says.
const solutions = {
  review: "Choose a reviewer",
  final: "Choose the final check",
  team: "See the bots",
};

// Which bot continues when another one finishes: one line for each step, with its state.
export function ProjectWorkflow({
  project,
  showBots,
  seeAnswers,
}: {
  project: DuckyProject;
  // A team has its bots on the same page.
  showBots?: () => void;
  // The last answers of the final check are in the tab Results.
  seeAnswers?: () => void;
}) {
  const { data } = useDucky();
  const { sourceId } = project;
  const elsewhere = nameOf(data, runsOnOf(data, sourceId));
  const { act } = useWorkflowChange();
  const [opened, setOpened] = useState<WorkflowLineId[]>([]);
  const [read, setRead] = useState<WorkflowLineId[]>([]);
  // The line that asked for a change, or the switch.
  const formOf = (id = "") => `workflow ${sourceId} ${id}`;
  const area = useRef<HTMLElement>(null);
  const setup = setupOf(project, data);
  const { bots, inTeam, stays, workflow } = setup;
  const standing = inTeam ? undefined : standingOf(data, sourceId);
  const { anyTime, steps } = workflowLines(project, data, setup);
  const save = (next: Partial<Workflow>, from?: WorkflowLineId) => {
    act({ type: "save", workflow: { ...workflow, ...next } }, formOf(from));
  };
  function open(id: WorkflowLineId) {
    if (!opened.includes(id)) setOpened([...opened, id]);
    if (!read.includes(id)) setRead([...read, id]);
  }
  const focus = (id: WorkflowLineId) =>
    area.current
      ?.querySelector<HTMLElement>(`[data-line=${id}] > summary`)
      ?.focus();
  function solve(go: keyof typeof solutions) {
    if (go === "team") return showBots?.();
    open(go);
    focus(go);
  }
  function shown(line: LineState) {
    const { id, note, title } = line;
    const { here, inTeam: ofTeam = here, stays: local = here } = explained[id];
    const isOpen = opened.includes(id);
    const go = note?.go;
    return (
      <Line
        key={id}
        {...{ id, title }}
        mark={line.mark}
        result={<State {...line} />}
        tone={workflow.on && cannotWork(line) ? "waiting" : undefined}
        explain={
          <Explain of={inTeam ? ofTeam : stays ? local : here} on={elsewhere} />
        }
        open={isOpen}
        read={read.includes(id)}
        toggle={() =>
          isOpen ? setOpened(opened.filter((l) => l !== id)) : open(id)
        }
      >
        <div className="line-content">
          {note && (
            <p className="waiting">
              {note.text}{" "}
              {go && (go !== "team" || showBots) && (
                <button className="secondary" onClick={() => solve(go)}>
                  {solutions[go]}
                </button>
              )}
              {note.remove && (
                <button className="secondary" onClick={() => save({}, id)}>
                  Remove it here
                </button>
              )}
            </p>
          )}
          <WorkflowLine
            {...{ line, project, seeAnswers, setup }}
            save={(next) => save(next, id)}
          />
          <ClickNote form={formOf(id)} />
        </div>
      </Line>
    );
  }
  return (
    <section className="project-workflow" ref={area}>
      <div className="workflow-head">
        <span className="name-about">
          <h2>Workflow</h2>
          <Explain of={inTeam ? "teamWorkflow" : "workflow"} />
        </span>
        <label className="workflow-switch">
          <input
            type="checkbox"
            role="switch"
            className="switch"
            aria-label={settingNames.workflow}
            checked={workflow.on}
            // Without bots, one that is on can still be turned off.
            disabled={!bots.length && !workflow.on}
            onChange={(e) => save({ on: e.target.checked })}
          />
          <span>{workflow.on ? "On" : "Off"}</span>
        </label>
        {!inTeam && <RunsOn project={project} />}
        {!inTeam && <RunningLimit sourceId={sourceId} />}
      </div>
      {standing && <WorkflowStanding {...{ sourceId, standing }} />}
      <ClickNote form={formOf()} />
      {!bots.length && (
        <p className="missing-bot">
          This project has no bots yet. A workflow needs one that writes the
          code and one that reviews it.{" "}
          <button className="secondary" onClick={showBots}>
            <Plus />
            Create bots
          </button>
        </p>
      )}
      <CoveredParts
        {...{ bots, workflow }}
        take={(review) => {
          // The button goes away with the bots.
          focus("review");
          save({ review });
        }}
      />
      <div className="panel workflow-lines" role="group" aria-label="Steps">
        {steps.map(shown)}
      </div>
      <h3 id="any-time">At any time</h3>
      <div
        className="panel workflow-lines"
        role="group"
        aria-labelledby="any-time"
      >
        {anyTime.map(shown)}
      </div>
    </section>
  );
}

// Who does a step, or a few words.
const State = ({ only, ...line }: LineState) => (
  <>
    <Doer {...line} />
    {only && <small> {only}</small>}
  </>
);

function Doer({ bots = [], says }: LineState) {
  if (says || !bots.length) return says;
  if (bots.length < 3)
    return (
      <span className="line-bots">
        {bots.map((bot) => (
          <BotTag key={bot.id} bot={bot} />
        ))}
      </span>
    );
  const names = new Intl.ListFormat("en").format(bots.map((b) => b.name));
  return (
    <span className="line-bots many" role="img" aria-label={names}>
      {/* More have no room on a phone. */}
      {bots.slice(0, 6).map((bot) => (
        <BotPicture key={bot.id} picture={bot.picture} />
      ))}
      {bots.length} bots
    </span>
  );
}
