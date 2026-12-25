import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { Clock, Rocket } from "lucide-react";
import { useState } from "react";
import { AgentAccount, OrcaNote } from "../components/Accounts.tsx";
import {
  feedback,
  type Draft,
  type Launch,
} from "../components/AgentActions.tsx";
import { AgentFields, useAgentChoice } from "../components/AgentFields.tsx";
import { ConditionPicker, conditionItem } from "../components/Plans.tsx";
import { BlockedBy, RelatedOption } from "../components/TaskState.tsx";
import { demoAuthor, demoCommenter, demoWorktree } from "../lib/demo.ts";
import { blockers, linkedTasks, projectFor, type Entry } from "../lib/work.ts";
import {
  canFixFeedback,
  eligibleAgents,
  globalPrompt,
  launchPrompt,
  reviews,
  unreadCommenter,
} from "../../shared/launch.ts";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import { canPlan, planLimits } from "../../shared/plans.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { commenter, type Commenter } from "../../shared/schema/comments.ts";
import {
  authorOffer,
  type AuthorOffer,
} from "../../shared/schema/conflicts.ts";
import { instructionLimit } from "../../shared/schema/launch.ts";
import { type Condition } from "../../shared/schema/plans.ts";
import { profiles, type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Action } from "../../shared/schema/runs.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import {
  worktreeOffer,
  type WorktreeOffer,
} from "../../shared/schema/worktrees.ts";
import { useTask } from "./TaskPanel.tsx";

type AgentProps = {
  data: Snapshot;
  demo: boolean;
  busy: boolean;
  cancel: () => void;
  // The tools that know the project and are answering.
  tools: OrchestratorId[];
} & (
  | {
      project: DuckyProject;
      initialTask?: Task;
      draft: Draft;
      // The agents of every project, and how many are planned.
      agents: Agent[];
      planned: number;
      submit: (value: Launch, condition?: Condition) => void;
    }
  | { entry?: Entry; submit: (value: Action) => void }
);

function initialInstructions(entry?: Entry) {
  if (entry?.kind === "Issue")
    return `Investigate Play Console ${entry.value.kind} ${entry.value.id} using android-vitals.`;
  if (entry?.kind === "PR") {
    const { url, headRefOid } = entry.value;
    return `Review ${url}${headRefOid ? " at " + headRefOid : ""} using gh.`;
  }
  return "";
}

const readers: Record<Commenter["audience"], string> = {
  public: "Everyone can read them, because this repository is public.",
  internal:
    "Everyone in the enterprise that owns this repository can read them.",
  private: "Only people with access to this repository can read them.",
};

export function NewAgent(props: AgentProps) {
  const { data, demo, busy, cancel, tools } = props;
  const project = "project" in props ? props.project : undefined;
  const entry = "entry" in props ? props.entry : undefined;
  const draft = "draft" in props ? props.draft : undefined;
  const source = draft?.source;
  const plan = draft?.plan;
  const sourcePR =
    source?.kind === "PR"
      ? source.value
      : plan && !plan.request.taskId
        ? data.prs.find(
            (p) =>
              p.number === plan.request.prNumber &&
              repositoryOf(p.url) === project?.repository.toLowerCase(),
          )
        : undefined;
  const linked = source?.kind === "Agent" ? linkedTasks(source, data) : [];
  const initialId = source
    ? linked.length === 1
      ? linked[0].id
      : undefined
    : "initialTask" in props
      ? props.initialTask?.id
      : undefined;
  const fixing = draft?.profile === "conflict-fixer";
  const agents =
    (fixing || draft?.reuse) && project ? eligibleAgents(data, project.id) : [];
  const [picked, setAgentId] = useState(() =>
    source?.kind === "Agent" && agents.some((a) => a.id === source.value.id)
      ? source.value.id
      : undefined,
  );
  const author = useQuery({
    enabled: fixing && !!project && !!sourcePR,
    queryKey: ["author", project?.id, sourcePR?.number, sourcePR?.headRefOid],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<AuthorOffer> => {
      if (demo) return demoAuthor(data, project!.id, sourcePR!);
      const response = await fetch(
        `/api/projects/${project!.id}/author?pr=${sourcePR!.number}`,
        { signal },
      );
      if (!response.ok) throw new Error();
      return authorOffer.parse(await response.json());
    },
  });
  const authorId =
    !author.isError && author.data && "id" in author.data
      ? author.data.id
      : undefined;
  const unselected = author.isError
    ? "Ducky could not check it."
    : author.data && "reason" in author.data && author.data.reason;
  // The agent that wrote the pull request, until the owner chooses.
  const agentId = picked ?? authorId ?? "";
  const reuse = fixing ? !!agentId : draft?.reuse;
  const agent = agents.find((a) => a.id === agentId);
  const [taskId, setTaskId] = useState(
    plan ? (plan.request.taskId ?? "") : (initialId ?? ""),
  );
  const [profile, setProfile] = useState<ProfileId>(draft?.profile ?? "auto");
  const choice = useAgentChoice({
    demo,
    tools,
    profile,
    place: project
      ? { project: project.sourceId }
      : { run: entry?.kind === "Task" ? entry.value.id : "" },
    enabled: !reuse,
    initial: plan?.request,
  });
  const { orchestrator } = choice.value;
  const { account } = choice.accounts;
  const [number, setNumber] = useState(
    plan?.request.prNumber ?? sourcePR?.number ?? draft?.prNumber,
  );
  const [includeRelated, setIncludeRelated] = useState(
    plan?.request.includeRelated ?? false,
  );
  const [instructions, setInstructions] = useState(
    () => plan?.request.instructions ?? initialInstructions(entry),
  );
  const [requestId] = useState(() => crypto.randomUUID());
  const detail = useTask(project, taskId, demo);
  const task = data.tasks.find((t) => t.id === taskId);
  const target = entry?.kind === "Task" ? entry.value : task;
  const selected = profiles.find((p) => p.id === profile)!;
  const prs = (
    sourcePR ? data.prs : (detail.data?.prs ?? taskPRs(taskId, data))
  ).filter((p) => repositoryOf(p.url) === project?.repository.toLowerCase());
  const pr = prs.find((p) => p.number === number);
  const unsafePR =
    pr &&
    (((profile === "review-fixer" || fixing) && !canFixFeedback(pr)) ||
      (sourcePR && sourcePR.headRefOid !== pr.headRefOid) ||
      (fixing && sourcePR?.baseRefName !== pr.baseRefName));
  const [later, setLater] = useState(!!plan);
  const plannable = !!project && !reuse && canPlan(profile);
  // A planned agent always gets a new worktree.
  const planning = plannable && later;
  const offer = useQuery({
    enabled: !planning && !!project && !reuse && !!pr && !author.isFetching,
    queryKey: [
      "worktree",
      project?.id,
      pr?.number,
      pr?.headRefOid,
      orchestrator,
    ],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<WorktreeOffer> => {
      if (demo) return demoWorktree(data, pr!, orchestrator);
      const response = await fetch(
        `/api/projects/${project!.id}/worktree?` +
          new URLSearchParams({ pr: String(pr!.number), orchestrator }),
        { signal },
      );
      if (!response.ok) throw new Error();
      return worktreeOffer.parse(await response.json());
    },
  });
  const existing =
    !offer.isError && offer.data && "id" in offer.data
      ? offer.data.id
      : undefined;
  const reason = offer.isError
    ? "Ducky could not check the worktree of this pull request."
    : offer.data && "reason" in offer.data && offer.data.reason;
  const [separate, setSeparate] = useState(
    !!plan?.request.prNumber && !plan.request.worktreeId,
  );
  const worktreeId = separate || reuse || planning ? undefined : existing;
  const [posting, setPosting] = useState(!!plan?.request.comments);
  const poster = useQuery({
    enabled: posting,
    queryKey: ["commenter", project?.id],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (demo) return demoCommenter;
      const response = await fetch(`/api/projects/${project!.id}/commenter`, {
        signal,
      });
      if (!response.ok) throw new Error();
      return commenter.parse(await response.json());
    },
  });
  const comments =
    posting && !poster.isFetching && !poster.isError ? poster.data : undefined;
  const common = {
    requestId,
    ...(agent
      ? { provider: agent.provider, orchestrator: agent.orchestrator }
      : choice.value),
    profile,
    instructions,
  };
  const global = {
    ...common,
    taskId: entry?.kind === "Task" ? entry.value.id : undefined,
  };
  const request = project &&
    (task || sourcePR) &&
    (!sourcePR || (pr && !unsafePR)) &&
    (!reuse || agent) && {
      ...common,
      projectId: project.id,
      taskId: task?.id,
      existingAgentId: agent?.id,
      worktreeId,
      includeRelated,
      prNumber: pr?.number,
      revision: pr?.headRefOid,
      comments,
    };
  const bound = entry?.kind === "Task" ? projectFor(entry, data) : undefined;
  const base = project
    ? "origin/HEAD"
    : bound
      ? `origin/HEAD of ${bound.repository} · ${bound.name}`
      : entry?.kind === "Task" && data.projects?.length
        ? "origin/develop, or origin/HEAD of the project this task belongs to"
        : "origin/develop";
  const prompt = project
    ? request
      ? launchPrompt(request, { ...data, projects: [project], prs })
      : ""
    : globalPrompt(global);
  const required = profile === "custom" || (!project && !global.taskId);
  const [condition, setCondition] = useState({
    type: plan?.condition.type ?? ("agent" as const),
    item: plan ? conditionItem(plan.condition) : "",
  });
  const full =
    !plan && "planned" in props && props.planned >= planLimits.planned;
  const open = (target && blockers(target))?.open ?? [];
  const others = data.tasks.filter(
    (t) => !t.completed && t.id !== taskId && !open.some((o) => o.id === t.id),
  );
  const awaitable = {
    agent: ("agents" in props ? props.agents : [])
      .filter((a) => a.status === "running" || a.status === "waiting")
      .map((a) => ({
        name: `${a.title} · ${a.workspace?.name ?? a.provider}`,
        condition: { type: "agent" as const, id: a.id },
      })),
    pr: data.prs
      .filter((p) => repositoryOf(p.url) === project?.repository.toLowerCase())
      .map((p) => ({
        name: `#${p.number} · ${p.title}`,
        condition: { type: "pr" as const, number: p.number },
      })),
    task: [...open, ...others].map((t) => ({
      name: t.title,
      condition: { type: "task" as const, id: t.id },
    })),
  };
  const awaited = awaitable[condition.type].find(
    (o) => conditionItem(o.condition) === condition.item,
  )?.condition;
  const unplanned = plan
    ? !planning || !awaited
    : planning && (!awaited || full);
  const blocked =
    unplanned ||
    (reuse ? !agent : choice.blocked) ||
    (project && !sourcePR && (!task || (!demo && detail.isPending))) ||
    unsafePR ||
    author.isFetching ||
    offer.isFetching ||
    (posting && !comments) ||
    (!pr && (selected.requiresPR || !!number)) ||
    (required && !instructions.trim());
  function submit() {
    if ("project" in props) {
      if (request)
        props.submit({ ...request, prompt }, planning ? awaited : undefined);
    } else
      props.submit({
        ...global,
        type: "start",
        sourceId: choice.accounts.query.data?.sourceId,
        prompt,
      });
  }
  const profileField = (!sourcePR || reviews.includes(profile)) && (
    <label>
      Profile
      <select
        value={profile}
        onChange={(e) => {
          const id = profiles.find((p) => p.id === e.target.value)!.id;
          setProfile(id);
          setPosting(false);
          choice.load(id);
        }}
      >
        {profiles
          .filter((p) =>
            sourcePR
              ? reviews.includes(p.id)
              : p.id !== "conflict-fixer" && (project || !p.requiresPR),
          )
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
      </select>
    </label>
  );
  return (
    <>
      <Dialog.Title>
        {fixing
          ? "Fix conflicts"
          : plan
            ? "Change planned agent"
            : reuse
              ? "Reuse agent"
              : project
                ? "New agent"
                : "New run"}
      </Dialog.Title>
      {sourcePR && (
        <strong>
          {fixing
            ? ""
            : profile === "review-fixer"
              ? "Address feedback on "
              : "Review "}
          #{sourcePR.number} · {sourcePR.title}
        </strong>
      )}
      {fixing && (
        <p>
          Conflicts with <code>{sourcePR?.baseRefName}</code>
        </p>
      )}
      {entry && <strong>{entry.value.title}</strong>}
      <small>
        {project && `${project.name} · ${project.repository} · `}
        {demo
          ? "Simulation"
          : reuse
            ? "Continue the conversation with the agent’s current model."
            : worktreeId
              ? "Worktree of this pull request"
              : sourcePR
                ? "New isolated worktree"
                : "New isolated worktree from " + base}
      </small>
      <fieldset disabled={busy}>
        {(fixing || reuse) && (
          <label>
            {fixing ? "Agent" : "Existing agent"}
            <select
              value={agentId}
              disabled={author.isFetching}
              onChange={(e) => setAgentId(e.target.value)}
            >
              <option value="">
                {fixing ? "New agent" : "Choose an agent"}
              </option>
              {agentId && !agent && (
                <option value={agentId} disabled>
                  Agent no longer available
                </option>
              )}
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title} · {a.provider} · {orchestratorNames[a.orchestrator]}{" "}
                  · {a.branch ?? a.workspace?.name ?? a.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {reuse && agentId && !agent && (
          <p role="alert">
            This agent is busy or unavailable. Choose another agent.
          </p>
        )}
        {fixing &&
          (author.isFetching ? (
            <small role="status">
              Checking which agent wrote this pull request…
            </small>
          ) : unselected ? (
            <small>
              The agent that wrote this pull request is not selected.{" "}
              <span>{unselected}</span>
            </small>
          ) : (
            agentId === authorId && (
              <small>This agent wrote the pull request.</small>
            )
          ))}
        {project && !sourcePR && (
          <label>
            Task
            <select
              value={taskId}
              onChange={(e) => {
                setTaskId(e.target.value);
                setNumber(undefined);
                setIncludeRelated(false);
              }}
            >
              <option value="">Choose a task</option>
              {data.tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} · {t.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {target && <BlockedBy task={target} />}
        {task && (
          <RelatedOption
            task={task}
            tasks={data.tasks}
            checked={includeRelated}
            onChange={setIncludeRelated}
          />
        )}
        {reuse ? (
          <div className="grid grid-cols-2 gap-3">{profileField}</div>
        ) : (
          <AgentFields choice={choice} csrf={data.csrf}>
            {profileField}
          </AgentFields>
        )}
        {project && !sourcePR && (
          <label>
            Pull request {selected.requiresPR ? "(required)" : "(optional)"}
            <select
              value={number ?? ""}
              onChange={(e) => setNumber(Number(e.target.value) || undefined)}
            >
              <option value="">
                {selected.requiresPR
                  ? prs.length
                    ? "Choose a pull request"
                    : "No linked PR available"
                  : "None"}
              </option>
              {prs.map((p) => (
                <option key={p.number} value={p.number}>
                  #{p.number} · {p.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {!demo && detail.isPending && task && (
          <small>Checking task references…</small>
        )}
        {detail.isError && (
          <p role="alert">
            Cannot verify task references.{" "}
            <button onClick={() => detail.refetch()}>Retry</button>
          </p>
        )}
        {sourcePR && (!pr || unsafePR) && (
          <p role="alert">
            This PR changed or is unavailable.{" "}
            {fixing
              ? "Refresh Ducky, then open this form again."
              : "Reopen it before continuing."}
          </p>
        )}
        {!sourcePR && unsafePR && (
          <p role="alert">Choose a verified PR branch in this repository.</p>
        )}
        {task && number && !pr && (
          <p role="alert">This PR is unavailable. Select another PR.</p>
        )}
        {project && !reuse && pr && !planning && (
          <>
            <label>
              Worktree
              <select
                value={worktreeId ? "shared" : "new"}
                disabled={offer.isFetching}
                onChange={(e) => setSeparate(e.target.value === "new")}
              >
                <option value="shared" disabled={!existing}>
                  Worktree of this pull request
                </option>
                <option value="new">New worktree</option>
              </select>
            </label>
            {offer.isFetching ? (
              <small role="status">Checking the worktree…</small>
            ) : worktreeId ? (
              <p>
                Until this agent finishes, do not message the other agents of
                this worktree in Paseo or Orca. Ducky cannot prevent it.
              </p>
            ) : (
              reason && (
                <small>
                  The worktree of this pull request is not available.{" "}
                  <span>{reason}</span>
                </small>
              )
            )}
          </>
        )}
        {project && profile === "reviewer" && (
          <label className="related-option">
            <input
              type="checkbox"
              checked={posting}
              onChange={(e) => setPosting(e.target.checked)}
            />
            Post comments on the PR
          </label>
        )}
        {posting &&
          (comments ? (
            <p>
              {comments.account} will post the comments on GitHub.{" "}
              {readers[comments.audience]}
            </p>
          ) : poster.isFetching ? (
            <small role="status">Checking your GitHub account…</small>
          ) : (
            <p role="alert">
              {unreadCommenter}{" "}
              <button onClick={() => poster.refetch()}>Retry</button>
            </p>
          ))}
        <label>
          Instructions {required ? "(required)" : "(optional)"}
          <textarea
            placeholder="Add constraints, file paths or context links…"
            value={instructions}
            maxLength={
              project ? instructionLimit.project : instructionLimit.global
            }
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        {project && !reuse && !canPlan(profile) && (
          <small>
            {selected.label} can push, so it cannot be planned. It only starts
            when you start it.
          </small>
        )}
        {plannable && (
          <fieldset className="plan-choice">
            <legend className="sr-only">Start</legend>
            {!plan && (
              <div className="flex flex-wrap gap-4">
                {[false, true].map((value) => (
                  <label key={String(value)}>
                    <input
                      type="radio"
                      name="start"
                      checked={later === value}
                      onChange={() => {
                        setLater(value);
                        if (value && !condition.item && open.length)
                          setCondition({ type: "task", item: open[0].id });
                      }}
                    />
                    {value ? "Start later" : "Start now"}
                  </label>
                ))}
              </div>
            )}
            {later && (
              <ConditionPicker
                value={condition}
                change={setCondition}
                options={awaitable[condition.type]}
              />
            )}
            {later && full && (
              <small role="alert">
                {planLimits.planned} agents are already planned. Cancel one in
                Overview first.
              </small>
            )}
          </fieldset>
        )}
        {profile === "review-fixer" && <p>{feedback}</p>}
        {profile === "challenger" && (
          <p>
            This starts at least two more reviewers, by default one Codex and
            one Claude. It uses more of both subscriptions than Review PR.
          </p>
        )}
        {(account || agent) && (
          <small className="wrap-anywhere">
            {agent ? (
              <>
                <AgentAccount agent={agent} demo={demo} />
                {agent.orchestrator === "orca" &&
                  !agent.account &&
                  ". Orca may use its active account."}
              </>
            ) : (
              <>Account · {account?.name}</>
            )}
          </small>
        )}
        {agent?.orchestrator === "orca" && agent.account && (
          <OrcaNote provider={agent.provider} />
        )}
        <details open={fixing}>
          <summary>
            Prompt preview <code>{prompt.length} characters</code>
          </summary>
          <pre>
            {prompt ||
              (reuse && !agent
                ? "Choose an agent to preview the prompt."
                : sourcePR
                  ? "Reopen the PR to preview the prompt."
                  : "Select a task to preview the prompt.")}
          </pre>
        </details>
        <div className="flex justify-end gap-2">
          <button className="secondary" onClick={cancel}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={blocked || busy}
            onClick={submit}
          >
            {planning ? <Clock /> : <Rocket />}
            {plan
              ? "Save plan"
              : planning
                ? "Plan agent"
                : reuse
                  ? "Send to agent"
                  : project
                    ? "Launch agent"
                    : "Start run"}
          </button>
        </div>
      </fieldset>
    </>
  );
}
