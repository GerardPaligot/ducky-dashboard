import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { botOf } from "../../shared/bots.ts";
import { progressLabel, progressTone } from "../../shared/progress.ts";
import { computerOf } from "../../shared/places.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Picture } from "../../shared/schema/pictures.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { placeText } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { type LineId } from "../../shared/state/stage-line.ts";
import {
  botOfPlan,
  plansOf,
  planSummary,
  stepsOf,
  teammatesOf,
  toolOfPlan,
  type Planned,
} from "../../shared/state/planned.ts";
import { type NextMate } from "../../shared/state/step-row.ts";
import {
  type ChiefAtWork,
  chiefAtWork,
  chiefName,
} from "../../shared/state/talks.ts";
import { agentEntry, planStatus } from "../../shared/state/work.ts";
import { Round } from "./BotTag.tsx";
import { startsIn } from "./ClickNotes.tsx";
import { ToolLogo } from "./ToolLogo.tsx";
import { Status } from "./ui.tsx";

type See = (line?: LineId) => void;

// Who works on a task, or will, in a row. `see` opens the task, and is absent when nothing
// has it.
export function TaskAgents({
  task,
  agents,
  see,
  step,
}: {
  task: Pick<Task, "id" | "prUrls" | "title">;
  agents: Agent[];
  see?: See;
  // Its step in the plan of the row, and who comes later there.
  step?: { projectId: string; next: NextMate[] };
}) {
  const ducky = useDucky();
  const { data, pulls } = ducky;
  const plans = [
    ...plansOf(task, agents, data, pulls),
    // The plans of the project of the row already say it.
    ...stepsOf(task, agents, data).filter(
      (s) => s.roadmap.projectId !== step?.projectId,
    ),
  ];
  const { shown, more, finished } = teammatesOf(agents, plans, {
    chief: chiefAtWork(task.id, data),
    next: step?.next,
  });
  const starts = startsIn(ducky.shown, { taskId: task.id });
  if (!shown.length && !starts.length) return <small>No agent</small>;
  const left = [
    ...(more ? [`+${more} more`] : []),
    ...(finished ? [`+${finished} finished`] : []),
  ];
  return (
    <ul className="teammates" aria-label={"Agents of " + task.title}>
      {starts.map(({ id, label, start, tone }) => {
        const bot = data.bots?.find((b) => b.id === start.botId);
        return (
          <li key={id}>
            <Line
              picture={bot?.picture}
              tool={start.orchestrator}
              name={bot?.name ?? "New agent"}
              open={see && (() => see("agents"))}
            >
              <Status tone={tone}>{label}</Status>
            </Line>
          </li>
        );
      })}
      {shown.map((mate) => {
        switch (mate.kind) {
          case "agent":
            return (
              <li key={"agent" + mate.agent.id}>
                <AgentLine agent={mate.agent} />
              </li>
            );
          case "plan":
            return (
              <li key={"plan" + mate.plan.id}>
                <PlanLine plan={mate.plan} see={see} />
              </li>
            );
          case "chief":
            return (
              <li key={"chief" + mate.chief.id}>
                <ChiefLine chief={mate.chief} see={see} />
              </li>
            );
          case "next":
            return (
              <li key={"next" + mate.next.id}>
                <NextLine mate={mate.next} see={see} />
              </li>
            );
        }
      })}
      {left.map((text) => (
        <li key={text}>
          {see ? (
            <button className="others" onClick={() => see("agents")}>
              {text}
            </button>
          ) : (
            <span className="others">{text}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function AgentLine({ agent }: { agent: Agent }) {
  const { data, open } = useDucky();
  const bot = botOf(agent.id, data.assignments, data.bots);
  const start = data.assignments?.find(
    (a) => a.agentId === agent.id && !a.existingAgentId,
  );
  return (
    <Line
      picture={bot?.picture}
      tool={agent.orchestrator}
      name={bot?.name ?? (start ? profileOf(start.profile).use : agent.title)}
      detail={placeText(data, computerOf(agent.id))}
      open={() => open(agentEntry(agent))}
    >
      <Status tone={progressTone(agent)}>{progressLabel(agent)}</Status>
    </Line>
  );
}

// The conversation of the task with the Chief of Staff.
function ChiefLine({ chief, see }: { chief: ChiefAtWork; see?: See }) {
  const { open } = useDucky();
  const { agent, bot, tool, words } = chief;
  return (
    <Line
      picture={bot?.picture}
      tool={tool}
      name={bot?.name ?? chiefName}
      open={
        agent ? () => open(agentEntry(agent)) : see && (() => see("agents"))
      }
    >
      <Status tone={words.tone ?? ""}>{words.label}</Status>
    </Line>
  );
}

function NextLine({ mate, see }: { mate: NextMate; see?: See }) {
  const { bot, label, planned, tone } = mate;
  return (
    <Line
      planned={planned}
      picture={bot?.picture}
      tool={bot?.settings.orchestrator}
      name={bot?.name ?? "A teammate that was deleted"}
      open={see}
    >
      <Status tone={tone ?? ""}>{label}</Status>
    </Line>
  );
}

function PlanLine({ plan, see }: { plan: Planned; see?: See }) {
  const { data } = useDucky();
  const { label, detail } = planSummary(plan, data);
  const waiting = plan.state.kind === "waiting";
  return (
    <Line
      planned
      picture={botOfPlan(plan, data)?.picture}
      tool={toolOfPlan(plan, data)}
      name={label}
      detail={detail}
      tone={waiting ? undefined : planStatus(plan, false).tone}
      open={see}
    >
      {waiting && data.plans?.paused && (
        <small className="waiting">Planned starts are paused</small>
      )}
    </Line>
  );
}

// The whole text of a line that is cut. Escape closes it. It is only for the eyes,
// because a screen reader already reads the line.
function Whole({ line, text }: { line: HTMLElement; text: string }) {
  const tip = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = tip.current!;
    function follow() {
      const gap = 4;
      const { left, top, bottom } = line.getBoundingClientRect();
      const end = innerWidth - el.offsetWidth - gap;
      const above = bottom + gap + el.offsetHeight > innerHeight;
      el.style.left = Math.max(gap, Math.min(left, end)) + "px";
      el.style.top =
        (above ? top - gap - el.offsetHeight : bottom + gap) + "px";
    }
    el.showPopover();
    follow();
    addEventListener("scroll", follow, true);
    return () => removeEventListener("scroll", follow, true);
  }, [line, text]);
  return (
    <span ref={tip} className="tip" popover="auto" aria-hidden>
      {text}
    </span>
  );
}

// One agent. A long detail is cut, and then the mouse and the keyboard show it whole.
function Line({
  picture,
  tool,
  planned,
  name,
  detail,
  tone,
  open,
  children,
}: {
  picture?: Picture;
  // Unknown for a step whose teammate was deleted.
  tool?: OrchestratorId;
  planned?: boolean;
  name: string;
  detail?: string;
  tone?: string;
  // Absent when there is nothing to open.
  open?: () => void;
  children?: ReactNode;
}) {
  const text = useRef<HTMLElement>(null);
  // The line, while its whole text shows.
  const [cut, setCut] = useState<HTMLElement>();
  const hide = () => setCut(undefined);
  function show() {
    const line = text.current;
    if (line && line.scrollWidth > line.clientWidth) setCut(line);
  }
  const face = (
    <>
      <Round picture={picture} planned={planned}>
        {tool && <ToolLogo tool={tool} />}
      </Round>
      <span>
        <b>{name}</b>
        {detail && (
          <small ref={text} className={"cut " + (tone ?? "")}>
            {detail}
          </small>
        )}
        {children}
      </span>
      {cut && detail && <Whole line={cut} text={detail} />}
    </>
  );
  if (!open) return <div className="teammate">{face}</div>;
  return (
    <button
      className="teammate"
      onClick={() => {
        hide();
        open();
      }}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && show()}
      onBlur={hide}
    >
      {face}
    </button>
  );
}
