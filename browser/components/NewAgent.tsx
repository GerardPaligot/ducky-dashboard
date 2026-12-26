import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { Clock, Rocket } from "lucide-react";
import { useState } from "react";
import { AgentAccount, OrcaNote } from "./Accounts.tsx";
import { feedback, type Draft } from "./AgentActions.tsx";
import { AgentFields, useAgentChoice } from "./AgentFields.tsx";
import {
  BotSelect,
  BotSetup,
  MissingBot,
  plannedBot,
  useBotChoice,
} from "./BotChoice.tsx";
import { BotForm } from "./BotForm.tsx";
import { useCommenter } from "./Commenter.tsx";
import { FollowOption, useNextSteps } from "./NextSteps.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";
import { ConditionPicker, conditionItem } from "./Plans.tsx";
import { RunDefaults, startOfRun } from "./RunDefaults.tsx";
import { BlockedBy, RelatedOption } from "./TaskState.tsx";
import { TooLong } from "./TooLong.tsx";
import { demoMode, read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useTask } from "../lib/task.ts";
import {
  blockers,
  linkedTasks,
  projectFor,
  reusableAgents,
  type Entry,
} from "../lib/work.ts";
import {
  canFixFeedback,
  globalPrompt,
  lacksInstructions,
  launchPrompt,
} from "../../shared/launch.ts";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import { canPlan, planLimits } from "../../shared/plans.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { authorOffer } from "../../shared/schema/conflicts.ts";
import {
  instructionLimit,
  promptLimit,
  type ApprovedLaunch,
} from "../../shared/schema/launch.ts";
import { type Condition } from "../../shared/schema/plans.ts";
import {
  canPost,
  profileOf,
  profiles,
  type ProfileId,
} from "../../shared/schema/profiles.ts";
import { botsOf } from "../../shared/bots.ts";
import { chatJob } from "../../shared/chat.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Action } from "../../shared/schema/runs.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { worktreeOffer } from "../../shared/schema/worktrees.ts";
import {
  forkRefused,
  refusesFork,
  testsProduct,
} from "../../shared/testing.ts";

type AgentProps = {
  data: Snapshot;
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
      submit: (value: ApprovedLaunch, condition?: Condition) => void;
    }
  | {
      entry: Entry;
      // The project of the task, when there is one. Its bots do the work.
      home?: DuckyProject;
      submit: (value: Action) => void;
    }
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

export function NewAgent(props: AgentProps) {
  const { data, busy, cancel, tools } = props;
  const project = "project" in props ? props.project : undefined;
  const entry = "entry" in props ? props.entry : undefined;
  const draft = "draft" in props ? props.draft : undefined;
  const { data: overview } = useDucky();
  // Without it, the run has no bot and the form asks for a job.
  const home = "home" in props ? props.home : project;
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
  const [taskId, setTaskId] = useState(
    plan ? (plan.request.taskId ?? "") : (initialId ?? ""),
  );
  // Opened from a task, the form offers only the agents of the selected one.
  const scoped = !!draft?.reuse && !source;
  const agentsFor = (id: string) =>
    (fixing || draft?.reuse) && project
      ? reusableAgents(data, project.id, scoped ? id : undefined)
      : [];
  const agents = agentsFor(taskId);
  const [picked, setAgentId] = useState(() => {
    if (scoped) return agents.length === 1 ? agents[0].id : undefined;
    return source?.kind === "Agent" &&
      agents.some((a) => a.id === source.value.id)
      ? source.value.id
      : undefined;
  });
  const author = useQuery({
    enabled: fixing && !!project && !!sourcePR,
    queryKey: ["author", project?.id, sourcePR?.number, sourcePR?.headRefOid],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      read(
        `/api/projects/${project!.id}/author?pr=${sourcePR!.number}`,
        authorOffer,
        { signal },
      ),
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
  // The only job that this action accepts, if there is one.
  const wanted = draft?.profile;
  const place = project
    ? { project: project.sourceId }
    : { run: entry?.kind === "Task" ? entry.value.id : "" };
  // A job that needs a pull request is no use for a task without one.
  const able = (job: ProfileId, id: string, hasPR: boolean) =>
    wanted
      ? job === wanted
      : canDo(job, !!project) && (!profileOf(job).requiresPR || !id || hasPR);
  // The bot to choose for the owner, when there is no other.
  function onlyBot(id: string, hasPR: boolean) {
    const found = botsOf(overview.bots, home?.sourceId).filter((b) =>
      able(b.job, id, hasPR),
    );
    return found.length === 1 ? found[0] : undefined;
  }
  const chosen = useBotChoice({
    sourceId: home?.sourceId,
    place,
    tools,
    enabled: !!home && !reuse,
    initial: plan
      ? plannedBot(plan.request, overview.bots)
      : onlyBot(taskId, !!sourcePR || taskPRs(taskId, data).length > 0),
  });
  const [creating, setCreating] = useState(false);
  const [job, setJob] = useState<ProfileId>("auto");
  const [opening] = useState(() => firstOrchestrator(tools));
  const run = useAgentChoice({
    tools,
    place,
    enabled: !home,
    initial: () => startOfRun(job, opening),
  });
  const choice = home ? chosen.choice : run;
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
  const detail = useTask(project, taskId);
  const task = data.tasks.find((t) => t.id === taskId);
  const target = entry?.kind === "Task" ? entry.value : task;
  const prs = (
    sourcePR ? data.prs : (detail.data?.prs ?? taskPRs(taskId, data))
  ).filter((p) => repositoryOf(p.url) === project?.repository.toLowerCase());
  const usable = (job: ProfileId) => able(job, task?.id ?? "", prs.length > 0);
  const offered = chosen.bots.filter((b) => usable(b.job));
  // An agent that is reused has its own setup, so without a bot it needs only a job.
  const asksJob = !!reuse && !wanted && !offered.length && !chosen.picked;
  const profile = home && !asksJob ? (chosen.picked?.job ?? wanted) : job;
  const selected = profile && profileOf(profile);
  const pr = prs.find((p) => p.number === number);
  const unsafePR =
    pr &&
    (((profile === "review-fixer" || fixing) && !canFixFeedback(pr)) ||
      (sourcePR && sourcePR.headRefOid !== pr.headRefOid) ||
      (fixing && sourcePR?.baseRefName !== pr.baseRefName));
  const fork = pr && refusesFork(profile, pr);
  const [later, setLater] = useState(!!plan);
  const plannable = !!project && !reuse && (!profile || canPlan(profile));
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
    queryFn: ({ signal }) =>
      read(
        `/api/projects/${project!.id}/worktree?` +
          new URLSearchParams({ pr: String(pr!.number), orchestrator }),
        worktreeOffer,
        { signal },
      ),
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
  const posting = !!project && !!profile && canPost(profile) && chosen.posting;
  const commenting = useCommenter(project?.id, posting);
  const { comments } = commenting;
  const common = {
    requestId,
    ...(agent
      ? { provider: agent.provider, orchestrator: agent.orchestrator }
      : choice.value),
    profile: profile ?? "auto",
    bot: chosen.bot,
    instructions,
  };
  const global = {
    ...common,
    taskId: entry?.kind === "Task" ? entry.value.id : undefined,
  };
  const request = project &&
    profile &&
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
  const next = useNextSteps(project, request || undefined, plan?.request);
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
  const required =
    (!project && !global.taskId) ||
    lacksInstructions({ ...common, instructions: "" });
  const limit = project ? promptLimit.project : promptLimit.global;
  // A message to an agent needs only its job.
  const optional = reuse && (!!wanted || !offered.length);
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
      .filter(
        (a) => !a.chat && (a.status === "running" || a.status === "waiting"),
      )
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
    (home && (chosen.blocked || !profile || (!chosen.picked && !optional))) ||
    prompt.length > limit ||
    (project && !sourcePR && (!task || detail.isPending)) ||
    unsafePR ||
    fork ||
    author.isFetching ||
    offer.isFetching ||
    (posting && !comments) ||
    next.blocked ||
    (!pr && (!!selected?.requiresPR || !!number)) ||
    (required && !instructions.trim());
  function submit() {
    if ("project" in props) {
      if (request)
        props.submit(
          { ...request, prompt, workflow: next.steps },
          planning ? awaited : undefined,
        );
    } else
      props.submit({
        ...global,
        type: "start",
        sourceId: choice.accounts.query.data?.sourceId,
        prompt,
      });
  }
  function created(bot: Bot) {
    setCreating(false);
    chosen.pick(bot);
  }
  const content = (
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
              : testsProduct(profile)
                ? "Test "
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
        {demoMode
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
                const next = e.target.value;
                if (scoped && !agentsFor(next).some((a) => a.id === picked))
                  setAgentId(undefined);
                const only = onlyBot(next, taskPRs(next, data).length > 0);
                if (home && !reuse && !chosen.picked && only) chosen.pick(only);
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
        {home ? (
          <>
            {(offered.length > 0 || chosen.picked) && (
              <BotSelect
                choice={chosen}
                offered={offered}
                none={optional ? "No bot" : undefined}
              />
            )}
            {!offered.length && !optional && !chosen.kept && (
              <MissingBot job={wanted} create={() => setCreating(true)} />
            )}
            {asksJob && <JobSelect job={job} change={setJob} />}
            <BotSetup
              choice={chosen}
              setup={!reuse}
              commenting={project && commenting}
            />
          </>
        ) : (
          <>
            <AgentFields
              choice={choice}
              setTool={(tool) => run.fill(startOfRun(job, tool), true)}
            >
              <JobSelect
                job={job}
                change={(id) => {
                  setJob(id);
                  run.fill(startOfRun(id, orchestrator), true);
                }}
              />
            </AgentFields>
            <RunDefaults job={job} choice={run} />
          </>
        )}
        {project && !sourcePR && (
          <label>
            Pull request {selected?.requiresPR ? "(required)" : "(optional)"}
            <select
              value={number ?? ""}
              onChange={(e) => setNumber(Number(e.target.value) || undefined)}
            >
              <option value="">
                {selected?.requiresPR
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
        {detail.isPending && task && <small>Checking task references…</small>}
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
        {fork && <p role="alert">{forkRefused}</p>}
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
        {project && !reuse && selected && !plannable && (
          <small>
            “{selected.job}” can push, so it cannot be planned. It only starts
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
        <FollowOption next={next} />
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
                <AgentAccount agent={agent} />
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
        <TooLong length={prompt.length} limit={limit} />
        <details open={fixing}>
          <summary>
            Prompt preview <code>{prompt.length} characters</code>
          </summary>
          <pre>
            {prompt ||
              (reuse && !agent
                ? "Choose an agent to preview the prompt."
                : !profile
                  ? "Choose a bot to preview the prompt."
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

  // It stays on the page meanwhile, so it keeps what the owner wrote.
  return (
    <>
      {creating && home && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={home}
            job={wanted}
            jobs={profiles.map((p) => p.id).filter(usable)}
            saved={created}
            cancel={() => setCreating(false)}
          />
        </>
      )}
      <div hidden={creating}>{content}</div>
    </>
  );
}

// The jobs that need no pull request.
const JobSelect = ({
  job,
  change,
}: {
  job: ProfileId;
  change: (job: ProfileId) => void;
}) => (
  <label>
    Job
    <select
      value={job}
      onChange={(e) =>
        change(profiles.find((p) => p.id === e.target.value)!.id)
      }
    >
      {profiles
        .filter((p) => canDo(p.id, false))
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.job}
          </option>
        ))}
    </select>
  </label>
);

// Only "Fix conflicts", "Send to" and "Project chat" ask for their jobs, and a run has
// no pull request.
const canDo = (job: ProfileId, inProject: boolean) =>
  !["conflict-fixer", "findings-fixer", chatJob].includes(job) &&
  (inProject || !profileOf(job).requiresPR);
