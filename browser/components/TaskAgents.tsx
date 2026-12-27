import { Tooltip } from "@base-ui/react/tooltip";
import { useRef, useState, type ReactNode } from "react";
import { botOf } from "../../shared/bots.ts";
import { progressLabel, progressTone } from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Picture } from "../../shared/schema/bots.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  botOfPlan,
  plansOf,
  planSummary,
  teammatesOf,
} from "../lib/planned.ts";
import { agentEntry, planStatus, taskEntry } from "../lib/work.ts";
import { Round } from "./BotTag.tsx";
import { ToolLogo } from "./ToolLogo.tsx";
import { Status } from "./ui.tsx";

// Who works on a task, or will, in a list.
export function TaskAgents({ task, agents }: { task: Task; agents: Agent[] }) {
  const { data, open, pulls } = useDucky();
  const plans = plansOf(task, agents, data, pulls);
  const { shown, more, finished } = teammatesOf(agents, plans);
  if (!shown.length) return <small>No agent</small>;
  const left = [
    ...(more ? [`+${more} more`] : []),
    ...(finished ? [`+${finished} finished`] : []),
  ];
  return (
    <ul className="teammates" aria-label={"Agents of " + task.title}>
      {shown.map((mate) => (
        <li
          key={mate.kind + (mate.kind === "agent" ? mate.agent : mate.plan).id}
        >
          {mate.kind === "agent" ? (
            <AgentLine agent={mate.agent} />
          ) : (
            <PlanLine plan={mate.plan} task={task} />
          )}
        </li>
      ))}
      {left.map((text) => (
        <li key={text}>
          <button className="others" onClick={() => open(taskEntry(task))}>
            {text}
          </button>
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
      name={bot?.name ?? (start ? profileOf(start.profile).job : agent.title)}
      open={() => open(agentEntry(agent))}
    >
      <Status tone={progressTone(agent)}>{progressLabel(agent)}</Status>
    </Line>
  );
}

function PlanLine({ plan, task }: { plan: Plan; task: Task }) {
  const { data, open } = useDucky();
  const { label, detail } = planSummary(plan, data);
  const waiting = plan.state.kind === "waiting";
  return (
    <Line
      planned
      picture={botOfPlan(plan, data)?.picture}
      tool={plan.request.orchestrator}
      name={label}
      detail={detail}
      tone={waiting ? undefined : planStatus(plan, false).tone}
      open={() => open(taskEntry(task))}
    >
      {waiting && data.plans?.paused && (
        <small className="waiting">Planned starts are paused</small>
      )}
    </Line>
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
  tool: OrchestratorId;
  planned?: boolean;
  name: string;
  detail?: string;
  tone?: string;
  open: () => void;
  children?: ReactNode;
}) {
  const text = useRef<HTMLElement>(null);
  const [whole, setWhole] = useState(false);
  const isCut = () =>
    !!text.current && text.current.scrollWidth > text.current.clientWidth;
  return (
    <Tooltip.Root
      open={whole}
      onOpenChange={(next) => setWhole(next && isCut())}
    >
      <Tooltip.Trigger className="teammate" onClick={open}>
        <Round picture={picture} planned={planned}>
          <ToolLogo tool={tool} />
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
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className="tip-place" sideOffset={4}>
          <Tooltip.Popup className="tip">{detail}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
