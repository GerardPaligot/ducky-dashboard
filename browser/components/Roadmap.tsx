import {
  Check,
  ExternalLink,
  FastForward,
  GitPullRequest,
  Pencil,
  RotateCcw,
  ScrollText,
  SkipForward,
  Square,
  X,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import {
  hasStarted,
  isOver,
  mergeOf,
  needsOwner,
  stepLabel,
} from "../../shared/roadmaps.ts";
import { conditionOf } from "../../shared/rules.ts";
import {
  type RoadmapMessage,
  type ShownRoadmap,
  type ShownStep,
} from "../../shared/schema/roadmaps.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { mergesItself } from "../../shared/workflows.ts";
import { advance } from "../demo/routes/roadmaps.ts";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";
import {
  agentOfStep,
  agentsAtWork,
  approvalProblem,
  leadName,
  mergeNote,
  namesOf,
  overNote,
  revisedBy,
  roadmapsOf,
  startsWhen,
  type Names,
} from "../lib/steps.ts";
import { age, agentEntry, prEntry, taskEntry } from "../lib/work.ts";
import { AgentLink } from "./AgentLink.tsx";
import { BotTag } from "./BotTag.tsx";
import { LimitLink } from "./Limits.tsx";
import { MergeButton } from "./Merge.tsx";
import { Reason, Status } from "./ui.tsx";

const titles: Record<ShownRoadmap["state"]["kind"], [string, tone: string]> = {
  proposed: ["Plan to approve", "waiting"],
  refused: ["Refused plan", "idle"],
  running: ["Plan at work", "running"],
  stopped: ["Stopped plan", "idle"],
  done: ["Finished plan", "passed"],
};

// The plans of the Chief of Staff for a project.
export function Roadmaps({ project }: { project: DuckyProject }) {
  const { data } = useDucky();
  const place = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  // An answer can remove the button that has the focus.
  useEffect(() => {
    if (focused.current && document.activeElement === document.body)
      place.current?.querySelector<HTMLElement>(".roadmap")?.focus();
  });
  const roadmaps = roadmapsOf(project.id, data);
  if (!roadmaps.length) return null;
  return (
    <div
      ref={place}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        focused.current = false;
      }}
    >
      {roadmaps.map((roadmap) => (
        <Roadmap key={roadmap.id} roadmap={roadmap} />
      ))}
    </div>
  );
}

function Roadmap({ roadmap }: { roadmap: ShownRoadmap }) {
  const { arrived, data, spot } = useDucky();
  const { id, message, state, steps } = roadmap;
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (spot !== id) return;
    card.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView();
    arrived();
  }, [spot]);
  const revised = revisedBy(roadmap, data);
  const names = namesOf(steps, revised?.steps);
  const home = data.projects?.find((p) => p.id === roadmap.projectId);
  const [title, usual] = titles[state.kind];
  const stuck =
    state.kind === "running" ? steps.filter((s) => needsOwner(s.state)) : [];
  const merges =
    (state.kind === "proposed" || state.kind === "running") &&
    mergeNote(steps, names, !!home && mergesItself(home.sourceId, data));
  const list = (over: boolean) => (
    <ol>
      {steps.map(
        (step, i) =>
          isOver(step.state) === over && (
            <Step
              key={step.key}
              roadmap={roadmap}
              step={step}
              number={i + 1}
              names={names}
            />
          ),
      )}
    </ol>
  );
  const over = steps.filter((s) => isOver(s.state));
  const name = revised ? "New version of the plan" : title;
  return (
    <section className="roadmap" aria-label={name} tabIndex={-1} ref={card}>
      <h2>
        {name}
        <code>{steps.length}</code>
        <Status tone={stuck.length ? "waiting" : usual}>
          <StateText roadmap={roadmap} />
          {stuck.length > 0 &&
            ` · ${stuck.length} ${stuck.length === 1 ? "needs" : "need"} you`}
        </Status>
      </h2>
      <div className="panel">
        <div className="roadmap-intro">
          <Intro roadmap={roadmap} revised={!!revised} />
          {merges && <p>{merges}</p>}
        </div>
        {over.length > 0 && (
          <details className="steps-over">
            <summary>{overNote(over)}</summary>
            {list(true)}
          </details>
        )}
        {over.length < steps.length && list(false)}
        {message && <Message message={message} asked={state.kind} />}
        <div className="roadmap-actions">
          {/* A second Enter must not reach the button that takes the same place. */}
          <Decisions key={state.kind} roadmap={roadmap} names={names} />
        </div>
      </div>
    </section>
  );
}

function StateText({ roadmap: { createdAt, state, steps } }: Shown) {
  switch (state.kind) {
    case "proposed":
      return `Proposed ${ago(createdAt)}`;
    case "refused":
      return `Refused ${ago(state.at)}`;
    case "running":
      return `${steps.filter((s) => s.state.kind === "done").length} of ${steps.length} done`;
    case "stopped":
      return `Stopped ${ago(state.at)}`;
    case "done":
      return `Finished ${ago(state.at)}`;
  }
}

const ago = (date: string) => {
  const text = age(date);
  return text === "now" ? "just now" : text + " ago";
};

type Shown = { roadmap: ShownRoadmap };

function Intro({ roadmap, revised }: Shown & { revised: boolean }) {
  const { data, go } = useDucky();
  const { projectId, state } = roadmap;
  const lead = leadName(projectId, data);
  const paused = data.plans?.paused && (
    <p className="waiting">
      Planned starts are paused, so no step starts.{" "}
      <button className="textbtn" onClick={() => go("Agents")}>
        Open Agents
      </button>
    </p>
  );
  switch (state.kind) {
    case "proposed":
      return (
        <>
          <p>
            {revised
              ? `${lead} proposes to change the steps that did not start. The plan goes on as it is until you approve.`
              : `${lead} proposes this plan. Nothing starts before you approve it. Then Ducky starts every step, and asks you nothing more.`}
          </p>
          {paused}
        </>
      );
    case "refused":
      return (
        <p>
          Nothing of it started.{" "}
          {state.reason
            ? `${lead} can read your reason: “${state.reason}”`
            : `You gave no reason.`}
        </p>
      );
    case "running":
      return (
        <>
          <p>You approved it {ago(state.at)}.</p>
          {paused}
        </>
      );
    case "stopped":
      return <AtWork roadmap={roadmap} />;
    case "done":
      return <p>Every step is done or left out.</p>;
  }
}

// The agents that go on after a stop.
function AtWork({ roadmap }: Shown) {
  const { data, open } = useDucky();
  const agents = agentsAtWork(roadmap, data);
  if (!agents.length)
    return <p>Nothing new starts, and none of its agents works.</p>;
  return (
    <>
      <p>
        Nothing new starts.{" "}
        {agents.length === 1
          ? "1 agent still works, and goes on unless you stop it."
          : `${agents.length} agents still work, and go on unless you stop them.`}
      </p>
      <ul className="roadmap-links" aria-label="Agents that still work">
        {agents.map((agent) => (
          <li key={agent.id}>
            <button className="textbtn" onClick={() => open(agentEntry(agent))}>
              {agent.title}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

// The text that the owner gave or that the lead wrote, with what it is.
const Said = ({ name, children }: { name: string; children: ReactNode }) => (
  <p className="said">
    <small>{name}</small> {children}
  </p>
);

function Step({
  roadmap,
  step,
  number,
  names,
}: Shown & { step: ShownStep; number: number; names: Names }) {
  const { data, open, pulls, shown } = useDucky();
  const { after, botId, changes, direction, problem, reason, rules, state } =
    step;
  const asked = roadmap.state.kind === "proposed";
  const bot = data.bots?.find((b) => b.id === botId);
  const task = [...shown.tasks, ...data.tasks].find(
    (t) => t.id === step.taskId,
  );
  const { tone, label } = stepLabel(step, pulls);
  const waits = !hasStarted(state) && !isOver(state);
  return (
    <li>
      <span className="step-number" aria-hidden>
        {number}
      </span>
      <div>
        <div className="step-head">
          <h3>
            <span className="sr-only">Step {number}. </span>
            {task ? (
              <button onClick={() => open(taskEntry(task))}>
                {step.title}
              </button>
            ) : step.url.startsWith("https://") ? (
              <a href={step.url} target="_blank" rel="noreferrer">
                {step.title} <ExternalLink />
              </a>
            ) : (
              step.title
            )}
          </h3>
          {!asked && roadmap.state.kind !== "refused" && (
            <Status tone={tone}>{label}</Status>
          )}
        </div>
        <p className="step-who">
          {bot ? (
            <BotTag bot={bot} use={step.use} />
          ) : (
            "A teammate that was deleted"
          )}
          {state.kind === "waiting" && <span>{startsWhen(after, names)}</span>}
        </p>
        {!isOver(state) && <Said name="Why">{reason}</Said>}
        {direction && waits && <Said name="Direction">{direction}</Said>}
        {waits &&
          rules?.map((rule) => (
            <p key={rule.botId}>
              {data.bots?.find((b) => b.id === rule.botId)?.name ??
                "A reviewer that was deleted"}{" "}
              reviews only when {conditionOf(rule)}.
            </p>
          ))}
        {asked && changes.length > 0 && (
          <div className="waiting">
            Changed since the proposal:
            <ul>
              {changes.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        )}
        {asked && problem && <p className="failed">{problem}</p>}
        {!asked && <Progress roadmap={roadmap} step={step} />}
      </div>
    </li>
  );
}

// Where the work of a step is, and what the owner can do about it.
function Progress({ roadmap, step }: Shown & { step: ShownStep }) {
  const { data, open, pulls, show } = useDucky();
  const change = useRoadmapChange({ notice: true });
  const { state, pull } = step;
  const agent = agentOfStep(step, data);
  const merge = mergeOf(step, pulls);
  const pr = merge?.pr;
  const detail =
    "reason" in state ? state.reason : "note" in state ? state.note : undefined;
  const stuck = roadmap.state.kind === "running" && needsOwner(state);
  const ask = (type: "retry" | "leave") =>
    show({
      kind: "roadmapChange",
      id: roadmap.id,
      change: { type, launchId: step.launchId },
    });
  return (
    <>
      {detail && (
        <p className={needsOwner(state) ? "waiting" : undefined}>{detail}</p>
      )}
      {state.kind === "ready" && merge?.refusal && (
        <p>Not ready to merge · {merge.refusal}</p>
      )}
      {state.kind === "waiting" && roadmap.state.kind === "running" && (
        <LimitLink
          className="textbtn"
          queue={state.queue}
          projectId={roadmap.projectId}
        />
      )}
      <div className="step-links">
        {agent && (
          <>
            <button
              className="textbtn"
              onClick={() => open(agentEntry(agent))}
              aria-label={"Agent of " + step.title}
            >
              Agent
            </button>
            <AgentLink agent={agent} />
          </>
        )}
        {pull &&
          (pr ? (
            <button className="textbtn" onClick={() => open(prEntry(pr))}>
              <GitPullRequest />#{pull.number}
            </button>
          ) : (
            <a
              className="textbtn"
              href={pull.url}
              target="_blank"
              rel="noreferrer"
            >
              <GitPullRequest />#{pull.number}
            </a>
          ))}
        {state.kind === "ready" && pr && <MergeButton pr={pr} />}
        {stuck && (
          <>
            <button
              className="secondary"
              aria-disabled={change.busy}
              aria-label={"Try again: " + step.title}
              onClick={() => ask("retry")}
            >
              <RotateCcw />
              Try again
            </button>
            <button
              className="secondary"
              aria-disabled={change.busy}
              aria-label={"Leave out: " + step.title}
              onClick={() => ask("leave")}
            >
              <SkipForward />
              Leave out
            </button>
          </>
        )}
      </div>
    </>
  );
}

const sending: Record<RoadmapMessage["state"]["kind"], [string, string]> = {
  waiting: ["idle", "Not sent"],
  unconfirmed: ["waiting", "Not confirmed"],
  sent: ["passed", "Sent"],
  failed: ["failed", "Not sent"],
};

function Message({
  message: { agentId, problem, reason, state, text, title },
  asked,
}: {
  message: RoadmapMessage;
  asked: ShownRoadmap["state"]["kind"];
}) {
  const { data, open } = useDucky();
  const agent = data.agents.find((a) => a.id === agentId);
  const [tone, label] = sending[state.kind];
  return (
    <div className="roadmap-message">
      <div className="step-head">
        <h3>
          Message to{" "}
          {agent ? (
            <button onClick={() => open(agentEntry(agent))}>{title}</button>
          ) : (
            title
          )}
        </h3>
        {asked !== "proposed" && <Status tone={tone}>{label}</Status>}
      </div>
      {asked === "proposed" && (
        <p>Ducky sends it when you approve, and never later.</p>
      )}
      <Said name="Why">{reason}</Said>
      <Said name="Text">{text}</Said>
      {asked === "proposed" && problem && <p className="failed">{problem}</p>}
      {state.kind === "failed" && <p className="failed">{state.reason}</p>}
      {state.kind === "unconfirmed" && (
        <p className="waiting">
          Ducky does not know if the agent got it, and does not send it again.
          Look at its conversation.
        </p>
      )}
    </div>
  );
}

function Decisions({ roadmap, names }: Shown & { names: Names }) {
  const { show } = useDucky();
  const { act, busy } = useRoadmapChange({ notice: true });
  const { id, state, version } = roadmap;
  const problem = state.kind === "proposed" && approvalProblem(roadmap, names);
  const prompts = (
    <button
      className="secondary"
      onClick={() => show({ kind: "roadmapPrompts", id })}
    >
      <ScrollText />
      Read the prompts
    </button>
  );
  if (state.kind === "proposed")
    return (
      <>
        <button
          className="primary"
          disabled={!!problem}
          // A disabled button would lose the focus.
          aria-disabled={busy || !!problem}
          onClick={() => act({ type: "approve", id, version })}
        >
          <Check />
          {busy ? "Sending…" : "Approve"}
        </button>
        <button
          className="secondary"
          aria-disabled={busy}
          onClick={() => show({ kind: "editRoadmap", id })}
        >
          <Pencil />
          Change
        </button>
        {prompts}
        <button
          className="secondary"
          aria-disabled={busy}
          onClick={() => show({ kind: "refuseRoadmap", id })}
        >
          <X />
          Refuse
        </button>
        <Reason>{problem || undefined}</Reason>
      </>
    );
  if (state.kind === "running")
    return (
      <>
        <button
          className="secondary"
          aria-disabled={busy}
          onClick={() =>
            show({ kind: "roadmapChange", id, change: { type: "stop" } })
          }
        >
          <Square />
          Stop the plan
        </button>
        {demoMode && (
          <button className="secondary" onClick={() => advance(id)}>
            <FastForward />
            Simulate: work goes on
          </button>
        )}
      </>
    );
  return (
    <button
      className="secondary"
      aria-disabled={busy}
      onClick={() => act({ type: "dismiss", id })}
    >
      <X />
      Dismiss
    </button>
  );
}
