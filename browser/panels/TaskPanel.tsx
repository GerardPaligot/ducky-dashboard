import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  ChevronRight,
  GitPullRequest,
} from "lucide-react";
import { Fragment } from "react";
import { AgentActions, ReviewButtons } from "../components/AgentActions.tsx";
import { AgentLink } from "../components/AgentLink.tsx";
import { BotPicture, BotTag, useBotOf } from "../components/BotTag.tsx";
import { Conflicts } from "../components/Conflicts.tsx";
import { TaskDesign } from "../components/DesignReview.tsx";
import { Findings } from "../components/Findings.tsx";
import { MergeButton } from "../components/Merge.tsx";
import { Overlaps } from "../components/Overlaps.tsx";
import { Publish } from "../components/Publish.tsx";
import { Screenshots } from "../components/Screenshots.tsx";
import { Talk } from "../components/Talk.tsx";
import { TaskCosts } from "../components/TaskCosts.tsx";
import { TaskResults } from "../components/TaskResults.tsx";
import { TaskRelations, TaskState } from "../components/TaskState.tsx";
import { TaskCleanup } from "../components/TaskCleanup.tsx";
import {
  StartsAfter,
  nobodyYet,
  TaskPlans,
  usePlansOf,
} from "../components/TaskPlans.tsx";
import { TaskWorkflow } from "../components/TaskWorkflow.tsx";
import {
  FinishedAgents,
  Progress,
  ProgressNote,
} from "../components/Progress.tsx";
import { Reason } from "../components/ui.tsx";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { reviewLabel, unresolvedLabel } from "../lib/labels.ts";
import { type Popup } from "../lib/popup.ts";
import {
  age,
  agentEntry,
  byProgress,
  events,
  key,
  prEntry,
  projectProblem,
  pullUrls,
  taskEntry,
} from "../lib/work.ts";
import { assignedTaskIds, taskIds, taskPRs } from "../../shared/links.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { botUse } from "../../shared/schema/kinds.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { talkJob } from "../../shared/talks.ts";
import { trackerNames, trackerOf } from "../../shared/tasks.ts";

// The task that the address names.
function TaskOnScreen() {
  const { close, loading, missing, project, task } = useDucky();
  if (project && task) return <TaskPanel project={project} task={task} />;
  if (loading) return <Dialog.Title>Loading task…</Dialog.Title>;
  return (
    <>
      <Dialog.Title>{missing.title}</Dialog.Title>
      {missing.reason && <p role="alert">{missing.reason}</p>}
      <button className="secondary" onClick={close}>
        <ArrowLeft />
        Back to the project
      </button>
    </>
  );
}

function TaskPanel({ project, task }: { project: DuckyProject; task: Task }) {
  // Only the overview has the bots.
  const { data: live, open, show, shown: data } = useDucky();
  const problem = projectProblem(project, live);
  const botOf = useBotOf();
  const plans = usePlansOf(task, data);
  const assignments =
    data.assignments?.filter((a) => a.taskId === task.id) ?? [];
  const agents = data.agents.filter((a) => taskIds(a, data).includes(task.id));
  // The final checks are messages in the conversation, which has a place of its own.
  const talks = new Set(
    assignments.flatMap((a) =>
      a.profile === talkJob ? [a.requestId, a.agentId] : [],
    ),
  );
  const missing = assignments.filter(
    (x) =>
      !talks.has(x.requestId) &&
      !(x.agentId && talks.has(x.agentId)) &&
      !agents.some((a) => a.id === x.agentId) &&
      // Its card says more about a start that is not confirmed.
      !plans.some((p) => p.id === x.requestId),
  );
  const prs = taskPRs(task.id, data);
  const recent = events({ ...data, agents, prs });
  const related = data.tasks.filter(
    (t) => t.parentId === task.id || t.id === task.parentId,
  );
  const { left, finished } = byProgress(agents);
  const nameOf = ({ botId, profile }: Assignment) => {
    const bot = live.bots?.find((b) => b.id === botId);
    return bot ? <BotTag bot={bot} use={profile} /> : profileOf(profile).label;
  };
  const row = (a: Agent) => {
    const assignment = assignments.find((x) => x.agentId === a.id);
    const bot = botOf(a);
    const label = assignment && profileOf(assignment.profile).label;
    return (
      <Fragment key={a.id}>
        <div className="session">
          <button className="row" onClick={() => open(agentEntry(a))}>
            {bot ? <BotPicture picture={bot.picture} /> : <Bot />}
            <b>
              <span>{a.title}</span>
              <small>
                {a.provider} · {orchestratorNames[a.orchestrator]} ·{" "}
                {bot
                  ? assignment
                    ? botUse(bot, assignment.profile)
                    : bot.name
                  : label === a.title
                    ? "Assigned"
                    : (label ??
                      (assignedTaskIds(a, data).includes(task.id)
                        ? "Linked"
                        : "Same name"))}{" "}
                {assignment?.prNumber && "· #" + assignment.prNumber}
              </small>
            </b>
            <Progress agent={a} />
          </button>
          <AgentLink agent={a} />
        </div>
        <ProgressNote agent={a} />
        <Publish
          agent={a}
          data={data}
          ask={(agent) => show({ kind: "publish", agent })}
        />
      </Fragment>
    );
  };
  return (
    <>
      <p className="label">
        {project.name} · Task {task.id}
      </p>
      <Dialog.Title>{task.title}</Dialog.Title>
      <div className="line flex-wrap">
        <span className={task.completed ? "done" : "muted"}>
          {task.completed ? "Completed" : "Open"}
          {task.due && " · Due " + task.due}
          {task.author && " · Opened by " + task.author}
          <TaskState task={task} data={data} />
        </span>
        {!demoMode && task.url.startsWith("https://") && (
          <a href={task.url} target="_blank" rel="noreferrer">
            Open {trackerNames[trackerOf(task.id)]} <ArrowUpRight />
          </a>
        )}
      </div>
      <TaskCleanup task={task} />
      <TaskDesign taskId={task.id} />
      <TaskPlans task={task} view={data} />
      <StartsAfter entry={taskEntry(task)} />
      <TaskWorkflow taskId={task.id} />
      <Talk task={task} />
      <Conflicts
        prs={prs}
        data={data}
        project={project}
        from={taskEntry(task)}
      />
      <Overlaps entry={taskEntry(task)} data={data} />
      <Findings
        prs={prs}
        data={data}
        project={project}
        from={taskEntry(task)}
      />
      <Screenshots urls={pullUrls(task.id, data, live)} />
      <AgentActions data={data} project={project} task={task} />
      <TaskRelations task={task} data={data} open={open} />
      {related.length > 0 && (
        <section>
          <h3>Related tasks</h3>
          {related.map((t) => (
            <button
              key={t.id}
              className="row"
              onClick={() => open(taskEntry(t))}
            >
              <code>{task.parentId === t.id ? "Parent" : "Subtask"}</code>
              <b>{t.title}</b>
              <span>{t.completed ? "Completed" : "Open"}</span>
            </button>
          ))}
        </section>
      )}
      <section>
        <h3>
          Agents <code>{agents.length + missing.length}</code>
        </h3>
        {left.map(row)}
        {missing.map((x) => (
          <div key={x.requestId} className="line">
            <span>
              {nameOf(x)} · {x.provider} {x.prNumber && "· #" + x.prNumber}
            </span>
            <span className={x.status === "failed" ? "failed" : "waiting"}>
              {x.status === "uncertain"
                ? `Unconfirmed. Check ${orchestratorNames[x.orchestrator]} before retrying.`
                : x.status === "started"
                  ? "Started · Agent unavailable"
                  : x.status}
            </span>
          </div>
        ))}
        <FinishedAgents agents={finished} row={row} />
        {!agents.length && !missing.length && (
          <p>{plans.length ? nobodyYet(plans) : "No agents assigned."}</p>
        )}
      </section>
      <TaskCosts project={project} task={task} />
      <TaskResults project={project} task={task} prs={prs} />
      <section>
        <h3>
          Pull requests <code>{prs.length}</code>
        </h3>
        {prs.map((pr) => (
          <div className="task-pr" key={pr.number}>
            <button className="row" onClick={() => open(prEntry(pr))}>
              <GitPullRequest />
              <b>
                <span>#{pr.number}</span> {pr.title}
                <small>
                  {pr.branch} · {pr.draft ? "Draft" : reviewLabel[pr.review]}
                </small>
                {unresolvedLabel(pr) && <small>{unresolvedLabel(pr)}</small>}
              </b>
              {pr.ci && <span className={pr.ci}>CI {pr.ci}</span>}
            </button>
            <div className="flex flex-wrap gap-2">
              <MergeButton pr={pr} />
              <ReviewButtons
                project={project}
                pr={pr}
                disabled={!!problem}
                start={(profile) =>
                  show({ kind: "launch", profile, prNumber: pr.number })
                }
              />
              {pr.ci === "failed" && (
                <button
                  className="secondary"
                  disabled={!!problem}
                  onClick={() =>
                    show({
                      kind: "launch",
                      profile: "ci-fixer",
                      prNumber: pr.number,
                    })
                  }
                >
                  Fix CI
                </button>
              )}
              {(pr.review === "changes" || !!pr.unresolved) && (
                <button
                  className="secondary"
                  disabled={!!problem}
                  onClick={() =>
                    show({
                      kind: "launch",
                      profile: "review-fixer",
                      prNumber: pr.number,
                    })
                  }
                >
                  Address feedback
                </button>
              )}
            </div>
            <Reason>{problem}</Reason>
          </div>
        ))}
        {data.errors.github ? (
          <p role="alert">{data.errors.github}</p>
        ) : (
          !prs.length && <p>No linked open pull requests.</p>
        )}
      </section>
      <section>
        <h3>Recent activity</h3>
        {recent.map(({ entry, label, at }) => (
          <button key={key(entry)} className="row" onClick={() => open(entry)}>
            <code>{age(at)}</code>
            <b>
              {label} · {entry.value.title}
            </b>
            <ChevronRight />
          </button>
        ))}
        {!recent.length && <p>No recent activity.</p>}
      </section>
    </>
  );
}

export const task: Popup<{}> = {
  className: "drawer task-panel",
  Content: TaskOnScreen,
};
