import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Bot, ChevronRight, GitPullRequest } from "lucide-react";
import { Fragment } from "react";
import {
  AgentActions,
  ReviewButtons,
  type Context,
} from "../components/AgentActions.tsx";
import { AgentLink } from "../components/AgentLink.tsx";
import { Conflicts } from "../components/Conflicts.tsx";
import { Publish } from "../components/Publish.tsx";
import { TaskRelations, TaskState } from "../components/TaskState.tsx";
import { reviewLabel, unresolvedLabel } from "../lib/labels.ts";
import { type Overlay } from "../lib/navigation.ts";
import {
  age,
  agentEntry,
  assignedTaskIds,
  events,
  key,
  prEntry,
  taskEntry,
  taskIds,
  type Entry,
} from "../lib/work.ts";
import { taskPRs } from "../../shared/links.ts";
import {
  orchestratorNames,
  profiles,
  taskContext,
  type DuckyProject,
  type Task,
} from "../../shared/schema.ts";
import { trackerNames, trackerOf } from "../../shared/tasks.ts";

export function useTask(
  project: DuckyProject | undefined,
  taskId: string | undefined,
  demo: boolean,
) {
  return useQuery({
    queryKey: ["task", project?.id, taskId],
    enabled: !!project && !!taskId && !demo,
    retry: false,
    staleTime: 60000,
    refetchInterval: 60000,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        "/api/projects/" +
          encodeURIComponent(project!.id) +
          "/tasks/" +
          encodeURIComponent(taskId!),
        { signal },
      );
      if (!response.ok) throw new Error("Cannot load task details.");
      return taskContext.parse(await response.json());
    },
  });
}

export function TaskPanel({
  data,
  project,
  demo,
  task,
  open,
  show,
}: Context & {
  task: Task;
  open: (entry: Entry) => void;
  show: (o: Overlay) => void;
}) {
  const assignments =
    data.assignments?.filter((a) => a.taskId === task.id) ?? [];
  const agents = data.agents.filter((a) => taskIds(a, data).includes(task.id));
  const missing = assignments.filter(
    (x) => !agents.some((a) => a.id === x.agentId),
  );
  const prs = taskPRs(task.id, data);
  const recent = events({ ...data, agents, prs });
  const related = data.tasks.filter(
    (t) => t.parentId === task.id || t.id === task.parentId,
  );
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
        {!demo && task.url.startsWith("https://") && (
          <a href={task.url} target="_blank" rel="noreferrer">
            Open {trackerNames[trackerOf(task.id)]} <ArrowUpRight />
          </a>
        )}
      </div>
      <Conflicts
        prs={prs}
        data={data}
        project={project}
        from={taskEntry(task)}
        show={show}
      />
      <AgentActions data={data} project={project} show={show} />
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
        {agents.map((a) => {
          const assignment = assignments.find((x) => x.agentId === a.id);
          const profile = profiles.find(
            (p) => p.id === assignment?.profile,
          )?.label;
          return (
            <Fragment key={a.id}>
              <div className="session">
                <button className="row" onClick={() => open(agentEntry(a))}>
                  <Bot />
                  <b>
                    <span>{a.title}</span>
                    <small>
                      {a.provider} · {orchestratorNames[a.orchestrator]} ·{" "}
                      {profile === a.title
                        ? "Assigned"
                        : (profile ??
                          (assignedTaskIds(a, data).includes(task.id)
                            ? "Linked"
                            : "Same name"))}{" "}
                      {assignment?.prNumber && "· #" + assignment.prNumber}
                    </small>
                  </b>
                  <span className={"status " + a.status}>
                    <i />
                    {a.status}
                  </span>
                </button>
                <AgentLink agent={a} />
              </div>
              <Publish
                agent={a}
                data={data}
                ask={(agent) => show({ kind: "publish", agent })}
              />
            </Fragment>
          );
        })}
        {missing.map((x) => (
          <div key={x.requestId} className="line">
            <span>
              {profiles.find((p) => p.id === x.profile)?.label} · {x.provider}{" "}
              {x.prNumber && "· #" + x.prNumber}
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
        {!agents.length && !missing.length && <p>No agents assigned.</p>}
      </section>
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
              <ReviewButtons
                start={(profile) =>
                  show({ kind: "launch", profile, prNumber: pr.number })
                }
              />
              {pr.ci === "failed" && (
                <button
                  className="secondary"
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
