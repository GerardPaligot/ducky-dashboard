import { hasCode, isWritten } from "../../shared/tasks.ts";
import { WorkFields } from "./WorkFields.tsx";
import { type NewWork } from "../lib/written.ts";
import { codeName, codeOf, crashesOf } from "../../services/index.ts";
import { Clock, Rocket, Send } from "lucide-react";
import { useId, useState } from "react";
import { type Draft } from "./AgentActions.tsx";
import { AgentFields, useAgentChoice } from "./AgentFields.tsx";
import { Failure } from "./BranchHealth.tsx";
import { plannedBot, useBotChoice } from "./BotChoice.tsx";
import { BotForm } from "./BotForm.tsx";
import { Cards, taskUses, workCards } from "./Cards.tsx";
import { CommenterNote, useCommenter } from "./Commenter.tsx";
import { designJob, DesignStep, useDesignStep } from "./DesignStep.tsx";
import { useExistingAgent } from "./ExistingAgent.tsx";
import { ChosenAccount, LaunchDetails, useWorktree } from "./LaunchDetails.tsx";
import { LaunchNotes } from "./LaunchNotes.tsx";
import { LaunchTitle } from "./LaunchTitle.tsx";
import { useNextSteps } from "./NextSteps.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";
import { useSchedule } from "./Plans.tsx";
import { LongPrompts, Prompts, promptsOf } from "./Prompts.tsx";
import { type UsedAccount } from "./Quotas.tsx";
import { RunDefaults, startOfRun } from "./RunDefaults.tsx";
import { AlreadyPlanned, AlreadyThere } from "./TaskPlans.tsx";
import { RelatedOption } from "./TaskState.tsx";
import { Team } from "./Team.tsx";
import { useDetour } from "./useDetour.ts";
import { Who } from "./Who.tsx";
import { useDucky } from "../lib/ducky.ts";
import { repairProblem } from "../lib/health.ts";
import { lessonProblem } from "../lib/lessons.ts";
import { type Awaited } from "../lib/plans.ts";
import { useTask } from "../lib/task.ts";
import { mostUseful, usesHere, withoutDesign } from "../lib/uses.ts";
import { blockers, linkedTasks, projectFor, type Entry } from "../lib/work.ts";
import { redOf, repairUses } from "../../shared/health.ts";
import {
  canFixFeedback,
  globalPrompt,
  lacksInstructions,
  launchPrompt,
  taskWriters,
  longestPrompt,
} from "../../shared/launch.ts";
import { applyUses } from "../../shared/lessons.ts";
import { reviewedHere } from "../../shared/local.ts";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import { canPlan } from "../../shared/plans.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  instructionLimit,
  promptLimit,
  type ApprovedLaunch,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import {
  hasUse,
  kindFor,
  kinds,
  type KindId,
} from "../../shared/schema/kinds.ts";
import {
  canPost,
  profileOf,
  type ProfileId,
} from "../../shared/schema/profiles.ts";
import { botsOf } from "../../shared/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Action } from "../../shared/schema/runs.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { refusesFork } from "../../shared/testing.ts";
import { twoTools } from "../../shared/workflows-bots.ts";
import { canFollow } from "../../shared/workflows-steps.ts";

// A launch, and the reviewers that review this task in any case.
export type Sent = { request: ApprovedLaunch; always?: string[] };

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
      // What the owner writes here, in place of a task of a list.
      work?: NewWork;
      // The last read of the project failed, so its lists are empty.
      unread: boolean;
      // The agents of every project.
      agents: Agent[];
      submit: (value: Sent, awaited?: Awaited) => void;
      // The same launch, once the owner approved what `designer` writes.
      submitDesign: (designer: ApprovedLaunch, value: Sent) => void;
    }
  | {
      entry: Entry;
      // The project of the task, when there is one. Its bots do the work.
      home?: DuckyProject;
      // The project of a crash, which has no task that says it.
      at?: DuckyProject;
      submit: (value: Action) => void;
    }
);

function initialInstructions(entry?: Entry) {
  if (entry?.kind === "Issue")
    return crashesOf(entry.value.app).prompt(entry.value.kind, entry.value.id);
  if (entry?.kind === "PR") {
    const { url, headRefOid } = entry.value;
    return `Review ${url}${headRefOid ? " at " + headRefOid : ""} using ${codeOf(repositoryOf(url)).command}.`;
  }
  return "";
}

const designerOf = (
  { design }: NonNullable<Draft["challenge"]>,
  data: Snapshot,
) =>
  data.bots?.find((b) => b.id === design.designer.botId)?.name ??
  "The designer";

export function NewAgent(props: AgentProps) {
  const { data, busy, cancel, tools } = props;
  const project = "project" in props ? props.project : undefined;
  const entry = "entry" in props ? props.entry : undefined;
  const draft = "draft" in props ? props.draft : undefined;
  const work = "work" in props ? props.work : undefined;
  const { data: overview, loading } = useDucky();
  // Without it, the run has no bot and the form asks for its work.
  const home = "home" in props ? props.home : project;
  const at = "at" in props ? props.at : undefined;
  const source = draft?.source;
  const plan = draft?.plan;
  const challenge = draft?.challenge;
  const { lessons: learned, repair: broken } = draft ?? {};
  const accepted = draft?.compass ? "principles and goals" : "rules";
  // What a repair or the rules of the project never ask for.
  const noTask = !!(broken || learned);
  const unread = "unread" in props && props.unread;
  // Kept, because the title needs it also when the project cannot be read.
  const [initialTask] = useState(
    "initialTask" in props ? props.initialTask : undefined,
  );
  const ofProject = (p: PR) =>
    repositoryOf(p.url) === project?.repository.toLowerCase();
  const sourcePR =
    source?.kind === "PR"
      ? source.value
      : plan && !plan.request.taskId
        ? data.prs.find(
            (p) => p.number === plan.request.prNumber && ofProject(p),
          )
        : undefined;
  const linked = source?.kind === "Agent" ? linkedTasks(source, data) : [];
  const [taskId, setTaskId] = useState(
    () =>
      (plan
        ? plan.request.taskId
        : source
          ? linked.length === 1
            ? linked[0].id
            : undefined
          : initialTask?.id) ?? "",
  );
  // Only what opens the form names a pull request.
  const [number, setNumber] = useState(
    plan?.request.prNumber ?? sourcePR?.number ?? draft?.prNumber,
  );
  const existing = useExistingAgent({
    ...{ project, data, draft, taskId },
    pr: sourcePR,
  });
  const { agent, fixing, reuse } = existing;
  // The author of a pull request fixes its conflicts as itself, without a bot.
  const alone = fixing && reuse;
  // What the button that opened the form asks for, if it says it.
  const wanted = draft?.profile;
  const place = project
    ? { project: project.sourceId }
    : at
      ? { run: "", of: at.id }
      : { run: entry?.kind === "Task" ? entry.value.id : "" };
  const detail = useTask(work ? undefined : project, taskId);
  const prs = (
    sourcePR ? data.prs : (detail.data?.prs ?? taskPRs(taskId, data))
  ).filter(ofProject);
  const pr = prs.find((p) => p.number === number);
  // From a task of a project, the switch starts a design, before the work chosen here.
  const switched = !!project && !number && !reuse;
  // What a bot of a kind can do here.
  function usesFor(kind: KindId): readonly ProfileId[] {
    if (broken) return repairUses.filter((use) => hasUse(kind, use));
    if (learned) return applyUses.filter((use) => hasUse(kind, use));
    if (wanted) return hasUse(kind, wanted) ? [wanted] : [];
    const uses = usesHere(kind, project && number ? "pull" : "task", pr);
    return switched ? withoutDesign(uses) : uses;
  }
  const offered = botsOf(overview.bots, home?.sourceId).filter(
    (b) => usesFor(b.kind).length,
  );
  const chosen = useBotChoice({
    sourceId: home?.sourceId,
    place,
    tools,
    enabled: !!home && !reuse && !existing.undecided,
    // The owner chooses between several, except for conflicts.
    initial: plan
      ? plannedBot(plan.request, overview.bots)
      : fixing || offered.length === 1
        ? offered[0]
        : undefined,
  });
  const { picked } = chosen;
  // What the owner chose, which another bot may not be able to do.
  const [chosenUse, setUse] = useState<ProfileId>();
  const uses: readonly ProfileId[] =
    wanted || !picked
      ? []
      : [
          ...new Set([
            // A plan keeps what it had, also when no bot can start it any more.
            ...(plan && picked.planned ? [plan.request.profile] : []),
            ...usesFor(picked.kind),
          ]),
        ];
  const planned = picked?.planned && plan?.request.profile;
  const use =
    wanted ??
    (chosenUse && uses.includes(chosenUse)
      ? chosenUse
      : planned || mostUseful(uses, pr));
  // Without a bot, a task has all of them.
  const plainUse = chosenUse ?? "auto";
  const [opening] = useState(() => firstOrchestrator(tools));
  const run = useAgentChoice({
    tools,
    place,
    enabled: !home,
    initial: () => startOfRun(plainUse, opening),
  });
  const choice = home ? chosen.choice : run;
  const { orchestrator } = choice.value;
  const [includeRelated, setIncludeRelated] = useState(
    plan?.request.includeRelated ?? false,
  );
  const [instructions, setInstructions] = useState(
    () => plan?.request.instructions ?? initialInstructions(entry),
  );
  const [requestId] = useState(() => crypto.randomUUID());
  const settled = broken
    ? repairProblem(broken, overview, requestId)
    : learned && lessonProblem(learned, overview, requestId);
  const task = data.tasks.find((t) => t.id === taskId);
  const target = entry?.kind === "Task" ? entry.value : task;
  // An agent that is reused has its own setup, so it can also work without a bot.
  const asksUse = reuse && !wanted && !offered.length && !picked;
  const profile = home && !asksUse ? use : plainUse;
  const selected = profile && profileOf(profile);
  const solving = profile === "conflict-fixer";
  const unsafePR =
    pr &&
    ((selected?.pushes && !canFixFeedback(pr)) ||
      (sourcePR && sourcePR.headRefOid !== pr.headRefOid) ||
      (solving && sourcePR && sourcePR.baseRefName !== pr.baseRefName));
  const fork = pr && refusesFork(profile, pr);
  const open = (target && blockers(target))?.open ?? [];
  const others = data.tasks.filter(
    (t) => !t.completed && t.id !== taskId && !open.some((o) => o.id === t.id),
  );
  const design = useDesignStep({
    ...{ project, tools, planned: plan?.request },
    offered: switched && !!profile && canFollow({ profile, taskId: task?.id }),
  });
  const plannable =
    !!project &&
    !reuse &&
    !challenge &&
    !noTask &&
    (!profile || canPlan(profile));
  const schedule = useSchedule({
    plan,
    plannable,
    agents: "agents" in props ? props.agents : [],
    prs: data.prs.filter(ofProject),
    tasks: [...open, ...others],
  });
  const worktree = useWorktree({
    ...{ project, pr, orchestrator },
    // A planned agent always gets a new worktree.
    offered: !!project && !reuse && !schedule.planning,
    ready: !existing.checking,
    separate: !!plan?.request.prNumber && !plan.request.worktreeId,
  });
  const reviewing = !!project && !!profile && canPost(profile);
  // The bots of its task review in Ducky, so this review goes there too.
  const inDucky = reviewing && !!pr && !!reviewedHere(pr.url, overview);
  const posting = reviewing && !inDucky && chosen.posting;
  const commenting = useCommenter(project?.id, posting);
  const { comments, poster } = commenting;
  const common = {
    requestId,
    ...(agent
      ? { provider: agent.provider, orchestrator: agent.orchestrator }
      : choice.value),
    profile: profile ?? "auto",
    bot: alone ? undefined : chosen.bot,
    instructions,
  };
  const global = {
    ...common,
    taskId: entry?.kind === "Task" ? entry.value.id : undefined,
  };
  const request = project &&
    profile &&
    (task || sourcePR || noTask) &&
    (!sourcePR || (pr && !unsafePR)) &&
    (!reuse || agent) && {
      ...common,
      // The design holds what the owner has to say.
      ...(design.on && {
        design: { kind: "follow" as const },
        instructions: "",
      }),
      ...(challenge && {
        design: { kind: "challenge" as const, version: challenge.version },
      }),
      projectId: project.id,
      taskId: task?.id,
      repair: broken?.commit,
      lessons: learned?.id,
      existingAgentId: agent?.id,
      worktreeId: worktree.id,
      includeRelated,
      prNumber: pr?.number,
      revision: pr?.headRefOid,
      comments,
    };
  const next = useNextSteps(
    ...([project, request || undefined, design.on, plan] as const),
    task && [task],
  );
  const bound =
    at ?? (entry?.kind === "Task" ? projectFor(entry, data) : undefined);
  const base = project
    ? hasCode(project)
      ? "origin/HEAD"
      : "the default branch of this folder"
    : bound
      ? hasCode(bound)
        ? `origin/HEAD of ${bound.repository} · ${bound.name}`
        : `the default branch of ${bound.name}`
      : entry?.kind === "Task" && data.projects?.length
        ? "origin/develop, or origin/HEAD of the project this task belongs to"
        : "origin/develop";
  const promptOf = (launch?: LaunchRequest | false) =>
    project && launch
      ? launchPrompt(launch, {
          ...data,
          ...{ projects: [project], prs, workflows: overview.workflows },
        })
      : "";
  const prompt = project ? promptOf(request) : globalPrompt(global);
  const designing = request ? design.requestFor(request) : undefined;
  const designPrompt = promptOf(designing);
  const prompts = promptsOf(
    prompt,
    project ? longestPrompt(target?.id) : promptLimit.global,
    next.steps,
    overview.bots,
    design.on ? designPrompt : undefined,
  );
  const required =
    (!project && !global.taskId) ||
    (!design.on && lacksInstructions({ ...common, instructions: "" }));
  // A message to an agent needs only what to do.
  const optional = reuse && (!!wanted || !offered.length);
  const lostPR = !pr && !!number;
  const pullProblem = sourcePR
    ? (lostPR || unsafePR) &&
      "This PR changed or is unavailable. " +
        (fixing
          ? "Refresh Ducky, then open this form again."
          : "Reopen it before continuing.")
    : unsafePR
      ? "This work needs a verified PR branch in this repository."
      : lostPR &&
        !loading &&
        !(taskId && detail.isPending) &&
        `Pull request #${number} is not available any more.`;
  // The task of a plan can be gone. Otherwise what opens the form has it.
  const asksTask =
    source?.kind === "Agent" ||
    (plan &&
      !sourcePR &&
      !loading &&
      !unread &&
      (plan.request.taskId
        ? !data.tasks.some((t) => t.id === plan.request.taskId)
        : !number));
  const clash = challenge
    ? picked &&
      twoTools(
        { name: designerOf(challenge, overview), ...challenge.design.designer },
        { name: chosen.name ?? "the bot", orchestrator },
      )
    : design.conflictWith(chosen.name ?? "the builder", choice);
  // Each reason why nothing can start, the first ones first.
  const reasons: [applies: unknown, reason?: string][] = [
    [unread, "Ducky could not read this project."],
    [settled, settled],
    [existing.checking, "Looking for its author…"],
    [reuse && !agent, "Choose an agent."],
    [
      // A plan for a pull request can have no task.
      project && !sourcePR && !task && (loading || asksTask || taskId),
      loading
        ? "Reading the tasks…"
        : asksTask
          ? "Choose a task."
          : "This task is not in the project any more.",
    ],
    [unsafePR || lostPR, "The pull request changed or is unavailable."],
    [work && !work.task.title, "Write a title."],
    [work && !work.task.text, "Write what the agent does."],
    [!alone && chosen.stale, "Check your teammate first."],
    [
      home && (!profile || (!picked && !optional)),
      reuse
        ? "Choose what it does."
        : offered.length
          ? "Choose a teammate."
          : "Create a bot first.",
    ],
    [!pr && selected?.requiresPR, "This work needs a pull request."],
    [fork, "This work cannot start for a fork."],
    [!reuse && choice.blocked, choice.blocked],
    ...design.reasons,
    [clash, "They need the same tool."],
    [schedule.problem, schedule.problem],
    [required && !instructions.trim(), "Write what it must do."],
    [prompts.some((p) => p.excess > 0), "A prompt is too long."],
    [
      project && !sourcePR && !noTask && !work && detail.isPending,
      "Checking the references of the task…",
    ],
    [worktree.checking, "Looking for its worktree…"],
    [
      posting && !comments,
      poster.isFetching
        ? "Checking who posts the review…"
        : "Ducky does not know who posts the review.",
    ],
    [
      next.missing,
      next.start.isError || next.commenting.poster.isError
        ? "The next steps are not ready."
        : "Preparing the next steps…",
    ],
  ];
  const reason = reasons.find(([applies]) => applies)?.[1];
  const reasonId = useId();
  // What waits for the owner in Details.
  const needs =
    (!reuse && choice.problem) ||
    (design.on && design.designer.choice.problem) ||
    clash ||
    (posting && poster.isError && "commenter") ||
    (schedule.planning && !loading && schedule.problem) ||
    undefined;
  const { away, form, leaveTo, back } = useDetour<
    "bot" | "designer" | "prompts"
  >();
  const [tab, setTab] = useState("start");
  function submit() {
    if ("project" in props) {
      if (!request) return;
      const launch = {
        request: {
          ...{ ...request, prompt, workflow: next.steps },
          undesigned: design.undesigned,
        },
        always: next.steps && next.always.length ? next.always : undefined,
      };
      const designer = designing && { ...designing, prompt: designPrompt };
      // A plan holds both starts. Now, the first one opens its design.
      if (designer && !schedule.awaited) props.submitDesign(designer, launch);
      else
        props.submit(
          { ...launch, request: { ...launch.request, designer } },
          schedule.awaited,
        );
    } else
      props.submit({
        ...global,
        type: "start",
        projectId: at?.id,
        sourceId: choice.accounts.query.data?.sourceId,
        prompt,
      });
  }
  // Who gets the work, if it has a name.
  const mate = design.on ? design.name : reuse ? existing.name : chosen.name;
  const later = schedule.planning || plan;
  // The accounts that the start uses. Ducky does not know the one of every agent.
  const accounts: UsedAccount[] = agent
    ? agent.account
      ? [
          {
            name: "The account of this agent",
            ref: { ...agent, account: agent.account },
          },
        ]
      : []
    : [...(design.on ? [design.designer.choice] : []), choice].flatMap(
        ({ accounts: { account, orchestrator, provider } }) =>
          account
            ? {
                name: account.name,
                ref: { orchestrator, provider, account: account.id },
              }
            : [],
      );
  const author = {
    name: chosen.name ?? "The agent",
    picture: (chosen.live ?? picked)?.picture,
  };
  const content = (
    <>
      <LaunchTitle
        project={(home ?? bound)?.name}
        number={number}
        pr={pr ?? sourcePR}
        task={target ?? (source || plan ? undefined : initialTask)}
        entry={entry}
        draft={draft}
        name={mate}
        use={!home || design.on ? undefined : profile}
      />
      {broken && (
        <div className="failure">
          <Failure red={redOf(broken)!} />
          <p>
            The agent finds the cause first. Then it opens one pull request with
            the smallest fix, or with a revert. It never pushes to{" "}
            <code>{broken.branch}</code>.
          </p>
        </div>
      )}
      {learned && (
        <p>
          The agent writes only the {accepted} that you accepted. It opens one
          pull request, and nothing changes in the project before you merge it.
        </p>
      )}
      <AlreadyPlanned task={target} view={data} except={plan} />
      {project && schedule.planning && (
        <AlreadyThere
          project={project}
          task={task}
          pr={pr}
          condition={schedule.awaited?.condition}
        />
      )}
      <fieldset disabled={busy}>
        {asksTask && (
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
                  {isWritten(t.id) ? t.title : `${t.title} · ${t.id}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {work && <WorkFields work={work} />}
        {home ? (
          <Who
            existing={existing}
            chosen={chosen}
            offered={offered}
            wanted={wanted}
            onPR={!!number}
            onDesign={!!challenge}
            repairs={broken?.branch}
            writes={learned && accepted}
            uses={asksUse ? taskUses : uses}
            use={asksUse ? plainUse : use}
            setUse={setUse}
            create={() => leaveTo("bot")}
          />
        ) : (
          <Cards
            legend="What does the agent do?"
            cards={workCards(taskUses, plainUse, (id) => {
              setUse(id);
              run.fill(startOfRun(id, orchestrator), true);
            })}
          />
        )}
        {design.offered && (
          <DesignStep
            step={design}
            builder={author}
            create={() => leaveTo("designer")}
          />
        )}
        {next.offered ? (
          <Team {...{ accepted, author, next }} />
        ) : (
          next.on &&
          !picked &&
          !number &&
          !reuse &&
          offered.some((b) =>
            taskWriters.some((p) => usesFor(b.kind).includes(p.id)),
          ) && (
            <p className="muted">
              Choose a teammate to see who continues the work.
            </p>
          )
        )}
        <LaunchNotes
          profile={profile}
          agent={agent}
          unchecked={detail.isError ? () => void detail.refetch() : undefined}
          problem={(!unread && pullProblem) || undefined}
          goOn={plan && !sourcePR ? () => setNumber(undefined) : undefined}
          fork={!!fork}
          shared={!!challenge || (!!worktree.id && !worktree.checking)}
          accounts={accounts}
          later={schedule.planning}
        />
        {clash && (
          <p role="alert" className="waiting">
            {clash}
            {challenge && " Change the tool in Details."}
          </p>
        )}
        {posting && <CommenterNote {...commenting} short />}
        {inDucky && (
          <p>
            The bots of this task review in Ducky. This review also writes
            there, and nothing on {codeName()}.
          </p>
        )}
        {(!work || design.on) && (
          <label className="notes">
            <span>
              {design.on
                ? `Which direction should ${design.name} take?`
                : `Something ${mate ?? "the agent"} should know?`}{" "}
              <small>{required ? "Required" : "Optional"}</small>
            </span>
            <textarea
              placeholder={
                design.on
                  ? "The approach you expect, or one to avoid…"
                  : "A constraint, a file or a link…"
              }
              value={design.on ? design.direction : instructions}
              maxLength={
                project ? instructionLimit.project : instructionLimit.global
              }
              onChange={(e) =>
                (design.on ? design.setDirection : setInstructions)(
                  e.target.value,
                )
              }
            />
          </label>
        )}
        <LaunchDetails
          bot={picked && chosen}
          designer={
            design.on && design.designer.picked ? design.designer : undefined
          }
          choice={(home ? picked && !reuse : true) ? choice : undefined}
          agent={agent}
          worktree={worktree}
          schedule={project && schedule}
          postable={reviewing && !!picked && !inDucky}
          place={
            challenge
              ? "It works in the worktree of the design."
              : reuse || worktree.id
                ? undefined
                : `New isolated worktree${sourcePR ? "" : " from " + base}${design.on ? ", for the design and then for the code" : ""}.`
          }
          first={open[0]?.id}
          needs={needs}
          fields={
            home ? undefined : (
              <>
                <AgentFields
                  choice={run}
                  setTool={(tool) => run.fill(startOfRun(plainUse, tool), true)}
                  use={<ChosenAccount choice={run} />}
                />
                <RunDefaults use={plainUse} choice={run} />
              </>
            )
          }
        >
          {challenge && (
            <small>A second opinion cannot be planned for later.</small>
          )}
          {broken && <small>A repair cannot be planned for later.</small>}
          {learned && <small>The rules cannot be planned for later.</small>}
          {project &&
            !reuse &&
            !challenge &&
            !noTask &&
            selected &&
            !plannable && (
              <small>
                “{selected.use}” can push, so it cannot be planned. It only
                starts when you start it.
              </small>
            )}
          {task && !challenge && (
            <RelatedOption
              task={task}
              tasks={data.tasks}
              checked={includeRelated}
              onChange={setIncludeRelated}
            />
          )}
        </LaunchDetails>
        <LongPrompts
          prompts={prompts}
          show={(id) => {
            setTab(id);
            leaveTo("prompts");
          }}
        />
        <div className="launch-actions">
          <button className="textbtn" onClick={() => leaveTo("prompts")}>
            See the full prompts
          </button>
          <small id={reasonId}>{!busy && reason}</small>
          <button className="secondary" onClick={cancel}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!!reason || busy}
            aria-describedby={reasonId}
            onClick={submit}
          >
            {reuse ? <Send /> : later ? <Clock /> : <Rocket />}
            {reuse
              ? `Send to ${mate ?? "agent"}`
              : !home
                ? "Start run"
                : `${later ? "Plan" : "Start"} ${mate ?? "agent"}`}
          </button>
        </div>
      </fieldset>
    </>
  );

  const creatable = kinds
    .map((k) => k.id)
    .filter((id) => usesFor(id).length > 0);
  // The form stays on the page meanwhile, so it keeps what the owner wrote.
  return (
    <>
      {away === "bot" && home && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={home}
            kinds={creatable}
            saved={(bot) => {
              // It is a new agent, also where one that exists was selected.
              existing.pick("");
              chosen.pick(bot);
              back(".cards input:checked:enabled");
            }}
            cancel={() => back()}
          />
        </>
      )}
      {away === "designer" && project && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={project}
            kinds={[kindFor(designJob)]}
            saved={(bot) => {
              design.designer.pick(bot);
              back(".design-step input:checked:enabled");
            }}
            cancel={() => back()}
          />
        </>
      )}
      {away === "prompts" && (
        <Prompts
          prompts={prompts}
          shown={tab}
          show={setTab}
          empty={reason}
          waiting={
            next.missing
              ? "The prompts of the next steps are not ready yet."
              : undefined
          }
          back={() => back()}
        />
      )}
      <div ref={form} tabIndex={-1} hidden={!!away}>
        {content}
      </div>
    </>
  );
}
